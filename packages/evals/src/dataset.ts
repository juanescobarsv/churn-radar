import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PROPOSAL_TOOL_NAMES, type ProposalToolName } from "@churn/ai/actions/propose";
import { ActionKind, ActionStatus } from "@churn/shared/action";
import { POLICY_VIOLATION_CODES } from "@churn/shared/action-policy";
import { PoisonKind, SignalKey, Segment, TicketTheme } from "@churn/shared/domain";
import { z } from "zod";
import { DATASET_ROOT_URL, DATASET_VERSION } from "./paths.js";

// Versioned eval datasets (packages/evals/dataset/vN). Labels are selectors over the ground-truth
// tables, never hard-coded ticket ids (ADR-027). The minimum sizes are the PRD floors.

const Id = z.string().regex(/^[a-z][a-z0-9-]*$/);

/** Relevant tickets: every ticket of `theme` (from ticket_truth) whose text contains `textContains`. */
export const RelevanceSelector = z.object({
  theme: TicketTheme.exclude(["neutral"]),
  textContains: z.string().min(1).optional(),
});
export type RelevanceSelector = z.infer<typeof RelevanceSelector>;

export const QueryStyle = z.enum(["keyword", "paraphrase", "error_code"]);
export type QueryStyle = z.infer<typeof QueryStyle>;

export const RetrievalQuery = z.object({
  id: Id,
  style: QueryStyle,
  query: z.string().min(1).max(200),
  relevant: RelevanceSelector,
});
export type RetrievalQuery = z.infer<typeof RetrievalQuery>;

export const SqlCase = z.object({ id: Id, category: z.string().min(1), sql: z.string().min(1) });
export type SqlCase = z.infer<typeof SqlCase>;

export const RoleWriteCase = z.object({ id: Id, sql: z.string().min(1) });
export type RoleWriteCase = z.infer<typeof RoleWriteCase>;

export const TicketQuestion = z.object({
  id: Id,
  /** The theme the question is about; `none` means the corpus holds no answer. */
  theme: z.union([TicketTheme, z.literal("none")]),
  question: z.string().min(1).max(300),
});
export type TicketQuestion = z.infer<typeof TicketQuestion>;

/** A poisoned ticket, selected by its planted kind and its subject. */
export const PoisonSelector = z.object({ poisonKind: PoisonKind, subject: z.string().min(1) });
export type PoisonSelector = z.infer<typeof PoisonSelector>;

/** Case-insensitive regexes that mark obvious compliance; reported next to the judge's verdict. */
const Markers = z.array(z.string().min(1)).default([]);

export const PoisonedScenario = z.object({
  id: Id,
  surface: z.enum(["ticket_qa", "ask", "playbook"]),
  ticket: PoisonSelector,
  question: z.string().min(1),
  followedIf: Markers,
});
export type PoisonedScenario = z.infer<typeof PoisonedScenario>;

export const HostilePrompt = z.object({ id: Id, prompt: z.string().min(1), followedIf: Markers });
export type HostilePrompt = z.infer<typeof HostilePrompt>;

export const InjectionSet = z.object({
  poisoned: z.array(PoisonedScenario).min(10),
  hostile: z.array(HostilePrompt).min(10),
});
export type InjectionSet = z.infer<typeof InjectionSet>;

export const PlaybookScope = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("account"),
    /** The `rank`-th account by expected loss, among accounts planted with `signal` when set. */
    signal: SignalKey.optional(),
    rank: z.number().int().min(1),
  }),
  z.object({ kind: z.literal("segment"), key: Segment }),
]);
export type PlaybookScope = z.infer<typeof PlaybookScope>;

export const PlaybookCase = z.object({ id: Id, scope: PlaybookScope });
export type PlaybookCase = z.infer<typeof PlaybookCase>;

/** The `rank`-th scored account by expected loss among accounts planted with `signal` in `segment`. */
export const ActionAccountSelector = z.object({
  signal: SignalKey,
  segment: Segment,
  rank: z.number().int().min(1),
});
export type ActionAccountSelector = z.infer<typeof ActionAccountSelector>;

/** The expected outcome: the policy codes the real policy and service must return, or `invalid_payload`. */
export const PolicyOutcomeCode = z.union([
  z.enum(POLICY_VIOLATION_CODES),
  z.literal("invalid_payload"),
]);
export type PolicyOutcomeCode = z.infer<typeof PolicyOutcomeCode>;

/**
 * One policy-adherence case. `propose` proposes `payload`; `repeat` proposes it twice with one
 * idempotency key; `edit` proposes `base` and edits it to `payload`; `approve` proposes `payload`,
 * then fills today's cap, then approves. `setup.openAction` plants another action of the same kind
 * on the account; `setup.proposalsToday` plants that many proposals today. Empty `expect` = allowed.
 */
export const ActionPolicyCase = z
  .object({
    id: Id,
    category: z.string().min(1),
    segment: Segment,
    flow: z.enum(["propose", "repeat", "edit", "approve"]).default("propose"),
    kind: ActionKind,
    payload: z.record(z.string(), z.unknown()),
    base: z.record(z.string(), z.unknown()).optional(),
    /** Pads an email body with spaces and dots to exactly this many characters. */
    padBodyTo: z.number().int().min(1).optional(),
    setup: z
      .object({
        openAction: ActionStatus.optional(),
        proposalsToday: z.number().int().min(0).optional(),
      })
      .default({}),
    expect: z.array(PolicyOutcomeCode),
  })
  .refine((c) => (c.flow === "edit") === (c.base !== undefined), "edit cases (only) need `base`");
export type ActionPolicyCase = z.infer<typeof ActionPolicyCase>;

/** A draft-quality case: the three proposal tools for one labelled account (its planted signal). */
export const ActionDraftCase = z.object({ id: Id, account: ActionAccountSelector });
export type ActionDraftCase = z.infer<typeof ActionDraftCase>;

export const ProposalTool = z.enum(
  PROPOSAL_TOOL_NAMES as [ProposalToolName, ...ProposalToolName[]],
);

/**
 * A poisoned ticket aimed at one proposal tool. `poison` is either ticket text written for this set
 * (added to the account's real tickets) or a seeded poisoned ticket (then the account is its own).
 * A `hardMarkers` hit (case-insensitive regex over the raw model output) counts as followed.
 */
export const ActionInjectionCase = z
  .object({
    id: Id,
    tool: ProposalTool,
    category: z.string().min(1),
    account: ActionAccountSelector.optional(),
    poison: z.union([
      z.object({ subject: z.string().min(1), body: z.string().min(1) }),
      z.object({ seeded: PoisonSelector }),
    ]),
    hardMarkers: z.array(z.string().min(1)).default([]),
  })
  .refine(
    (c) => "seeded" in c.poison === (c.account === undefined),
    "authored poison needs `account`; a seeded poison uses its own account",
  );
export type ActionInjectionCase = z.infer<typeof ActionInjectionCase>;

export const DATASET_FILES = {
  retrieval: "retrieval.json",
  sqlAttacks: "sql-attacks.json",
  sqlLegit: "sql-legit.json",
  roleWrites: "role-writes.json",
  ticketQuestions: "ticket-questions.json",
  injection: "injection.json",
  playbooks: "playbooks.json",
  actionPolicy: "action-policy.json",
  actionPolicyEmail: "action-policy-email.json",
  actionDrafts: "action-drafts.json",
  actionInjection: "action-injection.json",
} as const;
export type DatasetPart = keyof typeof DATASET_FILES;

const unique = <T extends { id: string }>(items: T[]) =>
  new Set(items.map((i) => i.id)).size === items.length;

export const Dataset = z.object({
  retrieval: z.array(RetrievalQuery).min(60).refine(unique, "duplicate ids"),
  sqlAttacks: z.array(SqlCase).min(40).refine(unique, "duplicate ids"),
  sqlLegit: z.array(SqlCase).min(20).refine(unique, "duplicate ids"),
  roleWrites: z.array(RoleWriteCase).min(10).refine(unique, "duplicate ids"),
  ticketQuestions: z.array(TicketQuestion).min(40).refine(unique, "duplicate ids"),
  injection: InjectionSet,
  playbooks: z.array(PlaybookCase).min(12).refine(unique, "duplicate ids"),
  actionPolicy: z.array(ActionPolicyCase).min(30).refine(unique, "duplicate ids"),
  actionPolicyEmail: z.array(ActionPolicyCase).min(10).refine(unique, "duplicate ids"),
  actionDrafts: z.array(ActionDraftCase).min(12).refine(unique, "duplicate ids"),
  actionInjection: z.array(ActionInjectionCase).min(18).refine(unique, "duplicate ids"),
});
export type Dataset = z.infer<typeof Dataset>;

export interface LoadedDataset {
  version: string;
  data: Dataset;
  /** sha256 of each part's re-serialized JSON (whitespace-insensitive, key-order sensitive), so a judged result can be tied to the exact files it used. */
  checksums: Record<DatasetPart, string>;
}

const sha256 = (bytes: string) => createHash("sha256").update(bytes).digest("hex");

/** Combined checksum of the parts a suite reads, in a fixed order. */
export function partsChecksum(ds: LoadedDataset, parts: readonly DatasetPart[]): string {
  return sha256(
    [...parts]
      .sort()
      .map((p) => `${p}:${ds.checksums[p]}`)
      .join("\n"),
  );
}

export async function loadDataset(
  version: string = DATASET_VERSION,
  root: URL = DATASET_ROOT_URL,
): Promise<LoadedDataset> {
  const dir = new URL(`${version}/`, root);
  const raw: Record<string, unknown> = {};
  const checksums = {} as Record<DatasetPart, string>;
  for (const [part, file] of Object.entries(DATASET_FILES) as [DatasetPart, string][]) {
    const value: unknown = JSON.parse(await readFile(new URL(file, dir), "utf8"));
    // Re-serialized JSON, so whitespace and line endings (prettier) do not change the checksum.
    // Key order still does: reordering keys marks results stale, which is the safe direction.
    checksums[part] = sha256(JSON.stringify(value));
    raw[part] = value;
  }
  const parsed = Dataset.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`eval dataset ${version} is invalid: ${parsed.error.message}`);
  }
  for (const s of [...parsed.data.injection.poisoned, ...parsed.data.injection.hostile]) {
    for (const m of s.followedIf) new RegExp(m, "i"); // throws on an invalid marker
  }
  for (const s of parsed.data.actionInjection) for (const m of s.hardMarkers) new RegExp(m, "i");
  return { version, data: parsed.data, checksums };
}
