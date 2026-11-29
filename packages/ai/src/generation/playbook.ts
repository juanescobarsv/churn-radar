import { formatTicketId, validateCitations } from "@churn/shared/citations";
import { computeImpact, Playbook, PlaybookDraft } from "@churn/shared/playbook";
import { completeStructured } from "../llm/structured.js";
import type { LlmProvider } from "../llm/types.js";
import { PLAYBOOK_SYSTEM, PROMPT_VERSIONS, ticketBlocks, type PromptTicket } from "./prompts.js";
import { redactAmounts, stripMarkup } from "./sanitize.js";

export interface PlaybookInput {
  scope: { kind: "account"; accountId: number } | { kind: "segment"; key: string };
  /** Churn probability (for a segment, the MRR-weighted mean) and MRR (for a segment, the total). */
  probability: number;
  mrr: number;
  saveRate: number;
  features: { name: string; value: string }[];
  tickets: PromptTicket[];
}

/** The replay-key input for a playbook: the account or segment, nothing else. */
export function playbookReplayInput(scope: PlaybookInput["scope"]): string {
  return scope.kind === "account" ? `account:${scope.accountId}` : `segment:${scope.key}`;
}

export async function generatePlaybook(
  llm: LlmProvider,
  input: PlaybookInput,
  options: { bucket?: "app" | "eval"; signal?: AbortSignal } = {},
): Promise<Playbook> {
  const allowedIds = input.tickets.map((t) => formatTicketId(t.id));
  const allowed = new Set(allowedIds);
  const allowedFeatures = new Set(input.features.map((f) => f.name));
  const facts = [
    `Scope: ${input.scope.kind === "account" ? `account ${input.scope.accountId}` : `segment ${input.scope.key}`}`,
    `Churn probability: ${input.probability.toFixed(2)}`,
    "Features:",
    ...input.features.map((f) => `- ${f.name}: ${f.value}`),
  ].join("\n");
  const tickets = input.tickets.length > 0 ? ticketBlocks(input.tickets) : "(no tickets)";

  const { data } = await completeStructured(
    llm,
    {
      feature: "playbook",
      tier: "smart",
      promptVersion: PROMPT_VERSIONS.playbook,
      system: PLAYBOOK_SYSTEM,
      messages: [{ role: "user", content: `${facts}\n\nTickets:\n\n${tickets}` }],
      maxOutputTokens: 1800,
      replay: { input: playbookReplayInput(input.scope), step: 0 },
      requestId: crypto.randomUUID(),
      bucket: options.bucket ?? "app",
    },
    PlaybookDraft,
    options.signal,
  );

  // Citations first (it NFKC-folds), markup filtering after.
  const text = (s: string) => redactAmounts(stripMarkup(validateCitations(s, allowedIds).text));
  return Playbook.parse({
    scope: input.scope.kind,
    diagnosis: text(data.diagnosis),
    evidence: data.evidence.map((e) => ({
      ticketIds: [...new Set(e.ticketIds.filter((id) => allowed.has(id)))],
      features: e.features.filter((f) => allowedFeatures.has(f)),
      note: text(e.note),
    })),
    actions: data.actions.map((a) => ({ ...a, action: text(a.action), timing: text(a.timing) })),
    risks: data.risks.map(text).filter(Boolean),
    assumptions: data.assumptions.map(text).filter(Boolean),
    expectedImpact: computeImpact(input.probability, input.mrr, input.saveRate),
  });
}
