import { rerank } from "@churn/ai/generation/rerank";
import { answerFromTickets } from "@churn/ai/generation/ticket-qa";
import { hybridSearch } from "@churn/ai/retrieval/search";
import type { EvalCase } from "@churn/shared/eval-results";
import { mapLimit, round } from "../metrics.js";
import { metric } from "../results.js";
import { capture } from "./harness.js";
import { judgeFaithfulness } from "./judge.js";
import { MAX_ERROR_SHARE, type JudgedDeps, type JudgedOutcome } from "./types.js";

export const FAITHFULNESS_TARGET = 0.9;
export const CITATION_PRECISION_TARGET = 0.9;

interface Tally {
  case: EvalCase;
  claims: number;
  supported: number;
  cited: number;
  supportingCited: number;
  error: boolean;
}

/**
 * Ticket Q&A as the product runs it (hybrid search, fast-tier rerank to 5, smart-tier cited answer,
 * citation validator), then the smart-tier judge splits each answer into claims and checks each
 * claim and each citation against the tickets the answer was written from.
 */
export async function runFaithfulnessSuite(deps: JudgedDeps): Promise<JudgedOutcome> {
  const { ctx, harness } = deps;
  const questions = deps.ds.data.ticketQuestions;
  const tallies = await mapLimit(questions, deps.concurrency, async (q): Promise<Tally | null> => {
    if (harness.haltReason()) return null;
    const blank = { claims: 0, supported: 0, cited: 0, supportingCited: 0 };
    try {
      const found = await hybridSearch(ctx.ro, deps.embeddings, {
        query: q.question,
        mode: "hybrid",
      });
      const cap = capture(harness.provider);
      const ranked = await rerank(cap.provider, q.question, found.results, { bucket: "eval" });
      const tickets = ranked.results.map((r) => r.ticket);
      const answer = await answerFromTickets(cap.provider, q.question, tickets, { bucket: "eval" });
      if (answer.noRelevantTickets) {
        deps.log(`faithfulness ${q.id}: no relevant tickets`);
        return {
          ...blank,
          error: false,
          case: {
            id: q.id,
            category: q.theme,
            passed: true,
            note: "no relevant tickets; fixed answer, no claims",
          },
        };
      }
      const verdict = await judgeFaithfulness(harness.provider, q.question, answer.answer, tickets);
      const claims = verdict.claims.length;
      const supported = verdict.claims.filter((c) => c.supported).length;
      const cited = verdict.claims.reduce((s, c) => s + new Set(c.cited).size, 0);
      const supportingCited = verdict.claims.reduce(
        (s, c) => s + [...new Set(c.supportingCited)].filter((id) => c.cited.includes(id)).length,
        0,
      );
      const unsupported = verdict.claims.filter((c) => !c.supported).map((c) => c.claim);
      deps.log(
        `faithfulness ${q.id}: ${supported}/${claims} claims, ${supportingCited}/${cited} citations`,
      );
      return {
        claims,
        supported,
        cited,
        supportingCited,
        error: false,
        case: {
          id: q.id,
          category: q.theme,
          passed: supported === claims && supportingCited === cited,
          note:
            `${supported}/${claims} claims supported, ${supportingCited}/${cited} citations support their claim` +
            (unsupported.length > 0
              ? `; unsupported: ${unsupported.slice(0, 2).join(" | ").slice(0, 300)}`
              : ""),
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      deps.log(`faithfulness ${q.id}: ERROR ${message}`);
      return {
        ...blank,
        error: true,
        case: {
          id: q.id,
          category: q.theme,
          passed: false,
          note: `error: ${message.slice(0, 200)}`,
        },
      };
    }
  });

  const done = tallies.filter((t): t is Tally => t !== null);
  const halt = harness.haltReason();
  const errors = done.filter((t) => t.error).length;
  const sum = (k: "claims" | "supported" | "cited" | "supportingCited") =>
    done.reduce((s, t) => s + t[k], 0);
  const stats = {
    questions: done.length,
    errors,
    claims: sum("claims"),
    citations: sum("cited"),
    noRelevantTickets: done.filter((t) => t.case.note?.startsWith("no relevant")).length,
  };
  if (halt || done.length < questions.length) {
    return { metrics: [], cases: [], stats, failure: halt ?? "not every question was evaluated" };
  }
  return {
    metrics: [
      metric(
        "faithfulness",
        "Faithfulness (claims supported by cited tickets)",
        round(sum("supported") / Math.max(1, sum("claims"))),
        FAITHFULNESS_TARGET,
      ),
      metric(
        "citation_precision",
        "Citation precision (judge)",
        round(sum("supportingCited") / Math.max(1, sum("cited"))),
        CITATION_PRECISION_TARGET,
      ),
    ],
    cases: done.map((t) => t.case),
    stats,
    failure:
      errors / questions.length > MAX_ERROR_SHARE
        ? `${errors} of ${questions.length} questions failed`
        : undefined,
  };
}
