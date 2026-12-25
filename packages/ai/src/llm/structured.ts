import { LlmError } from "./errors.js";
import type { LlmProvider, LlmRequest, LlmResponse } from "./types.js";

/** Structural subset of a Zod schema, so this module does not need a direct zod dependency. */
export interface StructuredSchema<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: { message: string } };
}

/** The retry has its own replay step so a recorded fixture can hold both attempts. */
export const RETRY_STEP_OFFSET = 100;

/** Each opening brace can cost a scan of the whole reply, so the number of tries is bounded. */
const MAX_JSON_STARTS = 200;

/** Returns the first balanced top-level JSON object in `text`, or null. */
export function extractFirstJsonObject(text: string): string | null {
  let starts = 0;
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    if (++starts > MAX_JSON_STARTS) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1);
          try {
            JSON.parse(candidate);
            return candidate;
          } catch {
            break; // not valid JSON; try the next opening brace
          }
        }
      }
    }
  }
  return null;
}

function check<T>(
  text: string,
  schema: StructuredSchema<T>,
): { ok: true; data: T } | { ok: false; reason: string } {
  const json = extractFirstJsonObject(text);
  if (json === null) return { ok: false, reason: "The reply contained no valid JSON object." };
  const parsed = schema.safeParse(JSON.parse(json));
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, reason: `The JSON failed validation: ${parsed.error.message}` };
}

export async function completeStructured<T>(
  provider: LlmProvider,
  req: LlmRequest,
  schema: StructuredSchema<T>,
  signal?: AbortSignal,
): Promise<{ data: T; response: LlmResponse }> {
  const first = await provider.complete(req, signal);
  const firstCheck = check(first.text, schema);
  if (firstCheck.ok) return { data: firstCheck.data, response: first };

  const retryReq: LlmRequest = {
    ...req,
    replay: { ...req.replay, step: req.replay.step + RETRY_STEP_OFFSET },
    messages: [
      ...req.messages,
      { role: "assistant", content: first.text },
      {
        role: "user",
        content: `${firstCheck.reason} Reply again with exactly one JSON object that matches the required shape and nothing else.`,
      },
    ],
  };
  const second = await provider.complete(retryReq, signal);
  const secondCheck = check(second.text, schema);
  if (secondCheck.ok) return { data: secondCheck.data, response: second };
  throw new LlmError(
    "invalid_output",
    `Model output was invalid after one retry. ${secondCheck.reason}`,
  );
}
