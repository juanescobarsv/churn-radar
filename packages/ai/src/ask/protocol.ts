import { z } from "zod";
import { wrapUntrusted } from "../guard/untrusted.js";

// Step protocol of the tool loop (ADR-015, architecture 6.3).

export const ToolCallsTurn = z.object({
  type: z.literal("tool_calls"),
  calls: z
    .array(z.object({ tool: z.string().min(1).max(100), args: z.unknown().optional() }))
    .min(1)
    .max(20),
});

export const FinalTurn = z.object({
  type: z.literal("final"),
  answer: z.string().min(1).max(6000),
  refusal: z.boolean().default(false),
});

export const AskTurn = z.discriminatedUnion("type", [ToolCallsTurn, FinalTurn]);
export type AskTurn = z.infer<typeof AskTurn>;

export const MAX_RESULT_ROWS = 20;
export const MAX_TICKET_CHARS = 400;

// A ticket block as produced by `wrapUntrusted`: header line, body, footer line.
const TICKET_BLOCK = /^(<<<UNTRUSTED kind=[^\n]*>>>\n)([\s\S]*?)(\n<<<END UNTRUSTED [^\n]*>>>)$/;
export interface Capped {
  data: unknown;
  truncated: boolean;
}

/** Caps arrays at 20 elements and ticket bodies at 400 characters, anywhere in a tool result. */
export function capToolData(data: unknown): Capped {
  let truncated = false;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const m = TICKET_BLOCK.exec(v);
      if (m && (m[2] as string).length > MAX_TICKET_CHARS) {
        truncated = true;
        return `${m[1]}${(m[2] as string).slice(0, MAX_TICKET_CHARS)}...${m[3]}`;
      }
      return v;
    }
    if (Array.isArray(v)) {
      if (v.length > MAX_RESULT_ROWS) truncated = true;
      return v.slice(0, MAX_RESULT_ROWS).map(walk);
    }
    if (v !== null && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  const out = walk(data);
  return { data: out, truncated };
}

/**
 * Ticket ids a tool result may be cited by: only the structured `ticketId` fields of successful
 * `search_tickets` and `account_detail` results. Text inside any result (a `run_select` cell, a
 * ticket body) can imitate a block header, so it is never parsed for ids.
 */
export function citableTicketIds(tool: string, data: unknown): string[] {
  const d = data as {
    results?: { ticketId?: unknown }[];
    recentTickets?: { ticketId?: unknown }[];
  } | null;
  const list =
    tool === "search_tickets"
      ? d?.results
      : tool === "account_detail"
        ? d?.recentTickets
        : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((t) =>
    typeof t?.ticketId === "string" && /^T-\d+$/.test(t.ticketId) ? [t.ticketId] : [],
  );
}

/**
 * One tool result as the model sees it: capped JSON inside an untrusted block. `index` is the call
 * number, or a label for a call that was not run; it must be unique within a request.
 */
export function renderToolResult(
  index: number | string,
  tool: string,
  payload: unknown,
  nonce: string,
): { text: string; truncated: boolean } {
  const capped = capToolData(payload);
  const json = JSON.stringify(capped.data);
  const wrapped = wrapUntrusted("tool_result", `call-${index}`, json, nonce);
  const note = capped.truncated
    ? `\n(result truncated to ${MAX_RESULT_ROWS} rows and ${MAX_TICKET_CHARS} characters per ticket)`
    : "";
  return {
    text: `Result of call ${index} (${tool.slice(0, 40).replace(/[^\w.-]/g, "_")}):\n${wrapped}${note}`,
    truncated: capped.truncated,
  };
}
