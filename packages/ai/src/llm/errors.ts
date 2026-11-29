export const LLM_ERROR_CODES = [
  "cli_missing",
  "cli_timeout",
  "cli_exit",
  "api_error",
  "replay_miss",
  "invalid_output",
  "budget_exhausted",
  "live_disabled_in_ci",
] as const;

export type LlmErrorCode = (typeof LLM_ERROR_CODES)[number];

export interface LlmErrorOptions {
  cause?: unknown;
  /** For replay_miss: the curated inputs that do replay for the requested feature. */
  curatedInputs?: string[];
}

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly curatedInputs: string[];

  constructor(code: LlmErrorCode, message: string, options: LlmErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "LlmError";
    this.code = code;
    this.curatedInputs = options.curatedInputs ?? [];
  }
}

export function isLlmError(err: unknown): err is LlmError {
  return err instanceof LlmError;
}
