import "server-only";
import { randomUUID } from "node:crypto";
import { getAccountEvidence, type AccountEvidence } from "@churn/ai/generation/evidence";
import { createPrecomputedEmbeddingProvider } from "@churn/ai/embeddings/precomputed";
import type { EmbeddingProvider } from "@churn/ai/embeddings/types";
import { generatePlaybook } from "@churn/ai/generation/playbook";
import { LlmError } from "@churn/ai/llm/errors";
import type { LlmProvider } from "@churn/ai/llm/types";
import { CURATED } from "@churn/ai/record/curated";
import { accountPlaybookInput, segmentPlaybookInput } from "@churn/ai/record/inputs";
import type { ToolContext } from "@churn/ai/tools/context";
import { accountDetail, churnBySegment, topAtRisk } from "@churn/ai/tools/dispatch";
import { formatTicketId } from "@churn/shared/citations";
import type { Segment } from "@churn/shared/domain";
import type { StreamErrorCode, StreamEvent } from "@churn/shared/stream";
import type { ToolOutput } from "@churn/shared/tools";
import { z } from "zod";
import { getEmbeddings, getLlm } from "@/server/ai";
import { getEnv } from "@/server/env";
import { getOwnerPool, getReadonlyPool } from "@/server/db";
import type { EvidenceTicket, PlaybookRequest } from "./schema";

// All server wiring for the account and segment pages lives here: providers, pools, mapping of
// errors to stream events. The route handler only validates the body and sets the deadline.

/** Accounts and segments with a recorded playbook and evidence summary. */
export const RECORDED_ACCOUNTS: readonly number[] = CURATED.accounts;
export const RECORDED_SEGMENTS: readonly string[] = CURATED.segments;

type BaseCtx = Omit<ToolContext, "requestId" | "nonce">;

/** Page loads must never call a model; handing retrieval this provider enforces it. */
const NO_MODEL: LlmProvider = {
  name: "fake",
  complete() {
    return Promise.reject(new Error("page loads never call a model"));
  },
};

/**
 * `query_embeddings` is a base table that `churn_ro` cannot read, so the precomputed provider
 * needs the owner pool (server/ai.ts hands it the read-only one, which fails with 42501).
 */
function embeddings(): EmbeddingProvider {
  return getEnv().EMBEDDING_PROVIDER === "precomputed"
    ? createPrecomputedEmbeddingProvider(getOwnerPool())
    : getEmbeddings();
}

async function baseCtx(): Promise<BaseCtx | null> {
  // churn_ro has no grant on dataset_meta, so the owner pool reads the reference date.
  const res = await getOwnerPool().query<{ d: string }>(
    "select to_char(reference_date, 'YYYY-MM-DD') as d from dataset_meta where id = 1",
  );
  const referenceDate = res.rows[0]?.d;
  if (!referenceDate) return null;
  return {
    ro: getReadonlyPool(),
    log: getOwnerPool(),
    embeddings: embeddings(),
    referenceDate,
  };
}

const withRequest = (b: BaseCtx): ToolContext => ({ ...b, requestId: randomUUID() });

export function toEvidenceTickets(ev: AccountEvidence): EvidenceTicket[] {
  return ev.tickets.map((t) => ({
    id: formatTicketId(t.id),
    subject: t.subject,
    vector: t.vectorRank !== null,
    fts: t.ftsRank !== null,
  }));
}

const StoredContributions = z.array(
  z.object({ feature: z.string(), value: z.number(), contribution: z.number() }),
);

/** `account_detail` keeps three contributions; the page shows five, so it reads the stored list. */
async function withAllContributions(
  base: BaseCtx,
  detail: ToolOutput<"account_detail">,
): Promise<ToolOutput<"account_detail">> {
  if (!detail.score) return detail;
  const res = await base.ro.query<{ contributions: unknown }>(
    "SELECT contributions FROM analytics.account_scores WHERE account_id = $1",
    [detail.account.id],
  );
  const parsed = StoredContributions.safeParse(res.rows[0]?.contributions);
  return parsed.success
    ? { ...detail, score: { ...detail.score, contributions: parsed.data } }
    : detail;
}

export type AccountPageData = {
  detail: ToolOutput<"account_detail">;
  evidence: EvidenceTicket[];
  belowFloor: boolean;
};

/** Account detail plus retrieval-only evidence. Makes no model call. Null means 404. */
export async function loadAccountPage(id: number): Promise<AccountPageData | null> {
  const base = await baseCtx();
  if (!base) return null;
  const res = await accountDetail(withRequest(base), { account_id: id });
  if (!res.ok) {
    if (res.code === "not_found") return null;
    throw new Error(`account_detail: ${res.code}`);
  }
  const ev = await getAccountEvidence(
    { pool: base.ro, embeddings: base.embeddings, llm: NO_MODEL },
    id,
  );
  const detail = await withAllContributions(base, res.data);
  return { detail, evidence: toEvidenceTickets(ev), belowFloor: ev.belowFloor };
}

export type SegmentPageData = {
  key: Segment;
  summary: ToolOutput<"churn_by_segment">["rows"][number] | null;
  top: ToolOutput<"top_at_risk">["rows"];
};

export async function loadSegmentPage(key: Segment): Promise<SegmentPageData | null> {
  const base = await baseCtx();
  if (!base) return null;
  const [seg, top] = await Promise.all([
    churnBySegment(withRequest(base), { dimension: "segment", window_days: 90 }),
    topAtRisk(withRequest(base), { limit: 10, segment: key }),
  ]);
  if (!seg.ok || !top.ok) throw new Error("segment tools failed");
  return {
    key,
    summary: seg.data.rows.find((r) => r.key === key) ?? null,
    top: top.data.rows,
  };
}

const LLM_CODES = new Set<string>([
  "cli_missing",
  "cli_timeout",
  "cli_exit",
  "api_error",
  "replay_miss",
  "invalid_output",
  "budget_exhausted",
  "live_disabled_in_ci",
]);

export function toErrorEvent(err: unknown, signal: AbortSignal): StreamEvent {
  if (err instanceof LlmError) {
    return {
      type: "error",
      code: (LLM_CODES.has(err.code) ? err.code : "internal_error") as StreamErrorCode,
      message: err.message,
      ...(err.curatedInputs.length > 0 ? { curatedInputs: err.curatedInputs } : {}),
    };
  }
  if (signal.aborted) {
    return { type: "error", code: "aborted", message: "The request was cancelled." };
  }
  console.error("playbook stream failed", err);
  return { type: "error", code: "internal_error", message: "The request failed." };
}

const done = (requestId: string, modelCalls: number): StreamEvent => ({
  type: "done",
  requestId,
  refusal: false,
  usage: { inputTokens: 0, outputTokens: 0, modelCalls, toolCalls: 0 },
});

/**
 * The events of one `/api/playbook` request: the evidence tickets first, then one section per
 * playbook part, then `done`. Errors become a typed `error` event; the generator never throws.
 */
export async function* playbookEvents(
  req: PlaybookRequest,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const requestId = randomUUID();
  try {
    const base = await baseCtx();
    if (!base) {
      yield { type: "error", code: "internal_error", message: "The dataset is not seeded." };
      return;
    }
    const llm = getLlm({ forceReplay: req.useRecorded });

    if (req.kind === "evidence_summary") {
      const ev = await getAccountEvidence(
        { pool: base.ro, embeddings: base.embeddings, llm },
        req.accountId,
        { summarize: true },
      );
      if (ev.rerankSkipped) {
        yield { type: "notice", code: "rerank_skipped", message: "Reranking was skipped." };
      }
      yield { type: "section", name: "tickets", data: toEvidenceTickets(ev) };
      yield { type: "section", name: "summary", data: ev.summary ?? null };
      yield done(requestId, 2);
      return;
    }

    const input =
      req.scope.type === "account"
        ? await accountPlaybookInput(base, req.scope.id)
        : await segmentPlaybookInput(base, req.scope.key);
    input.saveRate = req.saveRate;

    // Per-ticket retriever badges exist for an account (one search); a segment mixes searches.
    const ranks = new Map<string, EvidenceTicket>();
    if (req.scope.type === "account") {
      const ev = await getAccountEvidence(
        { pool: base.ro, embeddings: base.embeddings, llm: NO_MODEL },
        req.scope.id,
      );
      for (const t of toEvidenceTickets(ev)) ranks.set(t.id, t);
    }
    const tickets: EvidenceTicket[] = input.tickets.map((t) => {
      const id = formatTicketId(t.id);
      return ranks.get(id) ?? { id, subject: t.subject };
    });
    yield { type: "section", name: "tickets", data: tickets };
    if (signal.aborted) return;

    const pb = await generatePlaybook(llm, input, { signal });
    yield { type: "section", name: "diagnosis", data: pb.diagnosis };
    yield { type: "section", name: "evidence", data: pb.evidence };
    yield { type: "section", name: "actions", data: pb.actions };
    yield { type: "section", name: "risks", data: pb.risks };
    yield { type: "section", name: "assumptions", data: pb.assumptions };
    yield { type: "section", name: "impact", data: pb.expectedImpact };
    yield done(requestId, 1);
  } catch (err) {
    yield toErrorEvent(err, signal);
  }
}
