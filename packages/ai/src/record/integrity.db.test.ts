// Runs against the fully seeded main database (CI: `pnpm db:setup` first; locally SEEDED_DB=1).
// Everything replays: AI_PROVIDER=replay and EMBEDDING_PROVIDER=precomputed semantics, tools live.
import { createOwnerPool, createReadonlyPool } from "@churn/db";
import { PlaybookDraft } from "@churn/shared/playbook";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectAsk } from "../ask/run.js";
import { createPrecomputedEmbeddingProvider } from "../embeddings/precomputed.js";
import { getAccountEvidence } from "../generation/evidence.js";
import { generatePlaybook, playbookReplayInput } from "../generation/playbook.js";
import { PROMPT_VERSIONS } from "../generation/prompts.js";
import { bundledFixtures } from "../llm/fixtures.js";
import { createReplayProvider } from "../llm/providers/replay.js";
import { replayKey } from "../llm/replay-key.js";
import { extractFirstJsonObject, RETRY_STEP_OFFSET } from "../llm/structured.js";
import { formatTicketId } from "@churn/shared/citations";
import type { ToolContext } from "../tools/context.js";
import { CURATED } from "./curated.js";
import { accountPlaybookInput, segmentPlaybookInput, topAccountIds } from "./inputs.js";

const seeded = process.env.SEEDED_DB === "1";
type Pool = ReturnType<typeof createOwnerPool>;
let owner: Pool;
let ro: Pool;
let base: Omit<ToolContext, "requestId" | "nonce">;
const replay = () => createReplayProvider({ chunkDelayMs: 0 });

beforeAll(async () => {
  if (!seeded) return;
  const url = process.env.DATABASE_URL;
  const roUrl = process.env.DATABASE_URL_READONLY;
  if (!url || !roUrl) throw new Error("SEEDED_DB=1 needs DATABASE_URL and DATABASE_URL_READONLY");
  owner = createOwnerPool(url, 2);
  ro = createReadonlyPool(roUrl, 4);
  const meta = await owner.query<{ reference_date: Date | string }>(
    "SELECT reference_date FROM dataset_meta WHERE id = 1",
  );
  const raw = meta.rows[0]?.reference_date;
  if (raw === undefined) throw new Error("dataset_meta is empty: run pnpm db:setup");
  base = {
    ro,
    log: owner,
    embeddings: createPrecomputedEmbeddingProvider(owner),
    referenceDate: raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw).slice(0, 10),
  };
}, 60_000);

afterAll(async () => {
  if (!seeded) return;
  await Promise.all([owner.end(), ro.end()]);
});

describe.skipIf(!seeded)("curated inputs replay on the seeded database", () => {
  it("the curated accounts are the live top 10 at-risk accounts", async () => {
    expect(await topAccountIds(base, 10)).toEqual(CURATED.accounts);
  }, 60_000);

  it.each(CURATED.ask.map((q) => [q.id, q.question] as const))(
    "ask %s replays to completion with every citation valid",
    async (_id, question) => {
      const events = await collectAsk({ llm: replay(), tools: base }, question);
      const last = events.at(-1);
      expect(last, JSON.stringify(last)).toMatchObject({ type: "done" });
      expect(events.filter((e) => e.type === "error")).toEqual([]);
      const citations = events.find((e) => e.type === "citations");
      expect(citations).toMatchObject({ stripped: [] });
      // A search that ran without a recorded vector would be labelled; none may be.
      expect(events.filter((e) => e.type === "notice" && e.code === "fts_only")).toEqual([]);
    },
    60_000,
  );

  it.each(CURATED.accounts)(
    "evidence account:%i replays (rerank and cited summary)",
    async (id) => {
      const ev = await getAccountEvidence(
        { pool: ro, embeddings: base.embeddings, llm: replay() },
        id,
        { summarize: true },
      );
      expect(ev.rerankSkipped).toBe(false);
      expect(ev.summary).toBeDefined();
      expect(ev.summary?.strippedCitations).toEqual([]);
    },
    60_000,
  );

  const scopes = [
    ...CURATED.accounts.map((id) => ({ kind: "account" as const, id })),
    ...CURATED.segments.map((key) => ({ kind: "segment" as const, key })),
  ];
  it.each(
    scopes.map((s) => [s.kind === "account" ? `account:${s.id}` : `segment:${s.key}`, s] as const),
  )(
    "playbook %s replays and its recorded evidence ids come from live retrieval",
    async (_label, scope) => {
      const input =
        scope.kind === "account"
          ? await accountPlaybookInput(base, scope.id)
          : await segmentPlaybookInput(base, scope.key);
      const pb = await generatePlaybook(replay(), input);
      expect(pb.actions.length).toBeGreaterThan(0);

      // The answer that was used: step 0, or its repair retry when step 0 was invalid.
      let recorded: PlaybookDraft | undefined;
      for (const step of [0, RETRY_STEP_OFFSET]) {
        const key = await replayKey({
          feature: "playbook",
          promptVersion: PROMPT_VERSIONS.playbook,
          input: playbookReplayInput(input.scope),
          step,
        });
        const json = extractFirstJsonObject(bundledFixtures.playbook[key]?.text ?? "");
        const parsed = PlaybookDraft.safeParse(JSON.parse(json ?? "{}"));
        if (parsed.success) {
          recorded = parsed.data;
          break;
        }
      }
      expect(recorded).toBeDefined();
      const allowed = new Set(input.tickets.map((t) => formatTicketId(t.id)));
      for (const e of recorded?.evidence ?? []) {
        for (const id of e.ticketIds) expect(allowed.has(id), `${id} not retrieved`).toBe(true);
      }
    },
    60_000,
  );
});
