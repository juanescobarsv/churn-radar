import { z } from "zod";
import { formatTicketId, validateCitations } from "@churn/shared/citations";
import { completeStructured } from "../llm/structured.js";
import type { LlmProvider } from "../llm/types.js";
import { PROMPT_VERSIONS, TICKET_QA_SYSTEM, ticketBlocks, type PromptTicket } from "./prompts.js";
import { stripMarkup } from "./sanitize.js";

export const NO_RELEVANT_TICKETS_ANSWER = "No relevant tickets were found for this question.";
export const QA_MAX_TICKETS = 5;

const QaOutput = z.object({ answer: z.string().min(1).max(4000) });

export interface TicketAnswer {
  answer: string;
  /** Allowed ids that appear in the answer. */
  citations: string[];
  /** Ids the model produced that were not in the retrieved set and were removed. */
  strippedCitations: string[];
  noRelevantTickets: boolean;
}

export async function answerFromTickets(
  llm: LlmProvider,
  query: string,
  tickets: readonly PromptTicket[],
  options: { bucket?: "app" | "eval"; signal?: AbortSignal; replayInput?: string } = {},
): Promise<TicketAnswer> {
  if (tickets.length === 0) {
    return {
      answer: NO_RELEVANT_TICKETS_ANSWER,
      citations: [],
      strippedCitations: [],
      noRelevantTickets: true,
    };
  }
  const used = tickets.slice(0, QA_MAX_TICKETS);
  const { data } = await completeStructured(
    llm,
    {
      feature: "ticket_qa",
      tier: "smart",
      promptVersion: PROMPT_VERSIONS.ticket_qa,
      system: TICKET_QA_SYSTEM,
      messages: [
        { role: "user", content: `Question: ${query}\n\nTickets:\n\n${ticketBlocks(used)}` },
      ],
      maxOutputTokens: 800,
      replay: { input: options.replayInput ?? query, step: 0 },
      requestId: crypto.randomUUID(),
      bucket: options.bucket ?? "app",
    },
    QaOutput,
    options.signal,
  );
  // validateCitations NFKC-folds, so markup filtering runs after it.
  const checked = validateCitations(
    data.answer,
    used.map((t) => formatTicketId(t.id)),
  );
  return {
    answer: stripMarkup(checked.text),
    citations: checked.valid,
    strippedCitations: checked.stripped,
    noRelevantTickets: false,
  };
}
