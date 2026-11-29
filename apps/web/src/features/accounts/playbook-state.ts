import { PlaybookAction, PlaybookEvidence, PlaybookImpact } from "@churn/shared/playbook";
import type { StreamErrorCode, StreamEvent } from "@churn/shared/stream";
import { z } from "zod";
import { EvidenceTicket } from "./schema";

export type PlaybookError = {
  code: StreamErrorCode | "timeout" | "network";
  message: string;
  curatedInputs: string[];
};

export type PlaybookState = {
  status: "idle" | "running" | "done" | "error";
  tickets: EvidenceTicket[];
  diagnosis?: string;
  evidence?: PlaybookEvidence[];
  actions?: PlaybookAction[];
  risks?: string[];
  assumptions?: string[];
  impact?: PlaybookImpact;
  summary?: { answer: string; citations: string[]; noRelevantTickets: boolean } | null;
  notices: string[];
  error?: PlaybookError;
};

export const INITIAL_STATE: PlaybookState = { status: "idle", tickets: [], notices: [] };
export const RUNNING_STATE: PlaybookState = { ...INITIAL_STATE, status: "running" };

const Strings = z.array(z.string());
const Summary = z
  .object({
    answer: z.string(),
    citations: z.array(z.string()),
    noRelevantTickets: z.boolean(),
  })
  .nullable();

const invalid = (state: PlaybookState): PlaybookState => ({
  ...state,
  status: "error",
  error: { code: "invalid_output", message: "The response was malformed.", curatedInputs: [] },
});

/** Folds one validated stream event into the panel state. Section data is validated again here. */
export function applyEvent(state: PlaybookState, event: StreamEvent): PlaybookState {
  switch (event.type) {
    case "notice":
      return { ...state, notices: [...state.notices, event.message] };
    case "error":
      return {
        ...state,
        status: "error",
        error: {
          code: event.code,
          message: event.message,
          curatedInputs: event.curatedInputs ?? [],
        },
      };
    case "done":
      return state.status === "error" ? state : { ...state, status: "done" };
    case "section": {
      const parse = <S extends z.ZodType>(schema: S) => schema.safeParse(event.data);
      switch (event.name) {
        case "tickets": {
          const r = parse(z.array(EvidenceTicket));
          return r.success ? { ...state, tickets: r.data } : invalid(state);
        }
        case "diagnosis": {
          const r = parse(z.string());
          return r.success ? { ...state, diagnosis: r.data } : invalid(state);
        }
        case "evidence": {
          const r = parse(z.array(PlaybookEvidence));
          return r.success ? { ...state, evidence: r.data } : invalid(state);
        }
        case "actions": {
          const r = parse(z.array(PlaybookAction));
          return r.success ? { ...state, actions: r.data } : invalid(state);
        }
        case "risks": {
          const r = parse(Strings);
          return r.success ? { ...state, risks: r.data } : invalid(state);
        }
        case "assumptions": {
          const r = parse(Strings);
          return r.success ? { ...state, assumptions: r.data } : invalid(state);
        }
        case "impact": {
          const r = parse(PlaybookImpact);
          return r.success ? { ...state, impact: r.data } : invalid(state);
        }
        case "summary": {
          const r = parse(Summary);
          return r.success ? { ...state, summary: r.data } : invalid(state);
        }
        default:
          return state;
      }
    }
    default:
      return state;
  }
}

/** True when the stream ended without `done` or `error` (deadline or dropped connection). */
export function isIncomplete(state: PlaybookState): boolean {
  return state.status === "running";
}
