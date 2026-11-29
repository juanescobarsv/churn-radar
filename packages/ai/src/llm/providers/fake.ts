import { LlmError } from "../errors.js";
import type { LlmProvider, LlmRequest, LlmResponse } from "../types.js";

export type FakeScriptItem =
  | string
  | Partial<LlmResponse>
  | LlmError
  | ((req: LlmRequest) => string | Partial<LlmResponse> | LlmError);

export interface FakeProvider extends LlmProvider {
  readonly name: "fake";
  /** Every request received, in order, for assertions. */
  readonly requests: LlmRequest[];
  /** Scripted items not yet played. */
  remaining(): number;
}

/** Plays scripted responses in order. An exhausted script throws, so tests fail loudly. */
export function createFakeProvider(script: FakeScriptItem[] = []): FakeProvider {
  const queue = [...script];
  const requests: LlmRequest[] = [];
  return {
    name: "fake",
    requests,
    remaining: () => queue.length,
    async complete(req) {
      requests.push(req);
      const next = queue.shift();
      if (next === undefined) {
        throw new Error(`Fake provider script exhausted at request ${requests.length}.`);
      }
      const item = typeof next === "function" ? next(req) : next;
      if (item instanceof LlmError) throw item;
      const partial = typeof item === "string" ? { text: item } : item;
      return {
        text: "",
        usage: { inputTokens: 0, outputTokens: 0 },
        model: "fake-model",
        latencyMs: 0,
        ...partial,
        provider: "fake",
      };
    },
  };
}
