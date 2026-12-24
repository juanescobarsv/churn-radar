// CLI: `pnpm demo:actions`. Fills the actions queue, log and fake sinks from the recorded drafts of
// two curated accounts, through the real service and policy, so a read-only demo has something to
// show. Idempotent: a rerun finds the rows and decides nothing. Refuses a non-local DATABASE_URL
// unless SEED_ALLOW_REMOTE=1. Needs a seeded database.
import {
  createActionService,
  createFakeProviders,
  proposeActions,
  PROPOSAL_TOOLS,
} from "@churn/ai";
import { createPrecomputedEmbeddingProvider } from "@churn/ai/embeddings/precomputed";
import { createReplayProvider } from "@churn/ai/llm/providers/replay";
import { accountPlaybookInput } from "@churn/ai/record/inputs";
import { assertSeedTarget } from "@churn/data/seed/guard";
import { createOwnerPool, createReadonlyPool } from "@churn/db";
import type { ActionKind } from "@churn/shared/action";
import { loadRootEnv } from "../src/lib/root-env";

loadRootEnv();

/** Named for what it is: these decisions are scripted, no person made them. */
const ACTOR = "human:demo-script";

type Decision = "approve" | "leave" | { reject: string };
const PLAN: Record<number, Record<ActionKind, Decision>> = {
  225: { email: "approve", discount: "leave", alert: "approve" },
  1446: {
    email: { reject: "Scripted example: the new admin should be contacted by phone first." },
    discount: "approve",
    alert: "leave",
  },
};

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  const roUrl = process.env.DATABASE_URL_READONLY;
  if (!url || !roUrl) throw new Error("Set DATABASE_URL and DATABASE_URL_READONLY");
  assertSeedTarget(url, process.env.SEED_ALLOW_REMOTE === "1");
  const owner = createOwnerPool(url, 2);
  const ro = createReadonlyPool(roUrl, 2);
  try {
    const meta = await owner.query<{ d: string }>(
      "SELECT to_char(reference_date, 'YYYY-MM-DD') AS d FROM dataset_meta WHERE id = 1",
    );
    const referenceDate = meta.rows[0]?.d;
    if (!referenceDate) throw new Error("dataset_meta is empty: run pnpm db:setup first");
    const embeddings = createPrecomputedEmbeddingProvider(owner);
    const svc = createActionService({ db: owner, providers: createFakeProviders(owner) });
    const llm = createReplayProvider({ chunkDelayMs: 0 });

    for (const [id, decisions] of Object.entries(PLAN)) {
      const accountId = Number(id);
      const input = await accountPlaybookInput(
        { ro, log: owner, embeddings, referenceDate },
        accountId,
      );
      const feature = (name: string) => input.features.find((f) => f.name === name)?.value ?? "";
      const outcomes = await proposeActions(
        llm,
        svc,
        {
          accountId,
          plan: feature("plan"),
          segment: feature("segment"),
          probability: input.probability,
          contact: `ops@account-${accountId}.example`,
          features: input.features,
          tickets: input.tickets,
        },
        { runId: "demo-script" },
      );
      for (const o of outcomes) {
        const kind = PROPOSAL_TOOLS[o.tool].kind;
        if (o.status !== "proposed") throw new Error(`${kind} for ${accountId}: ${o.status}`);
        const decision = decisions[kind];
        let status: string = o.action.status;
        if (o.created && decision === "approve") {
          status = (await svc.approve(o.action.id, ACTOR)).status;
        } else if (o.created && typeof decision === "object") {
          status = (await svc.reject(o.action.id, ACTOR, decision.reject)).status;
        }
        console.log(
          `demo-actions: account ${accountId} ${kind}: ${status}${o.created ? "" : " (existing)"}`,
        );
      }
    }
  } finally {
    await Promise.all([owner.end(), ro.end()]);
  }
}

main().catch((err: unknown) => {
  // Print only the message: pg errors can carry connection details.
  console.error("demo-actions failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
