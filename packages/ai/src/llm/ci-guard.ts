import { LlmError } from "./errors.js";

/** Live providers refuse to run when the CI env var is set (ADR-016). */
export function assertLiveAllowed(provider: string, ci?: boolean): void {
  const inCi =
    ci ??
    Boolean(
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CI,
    );
  if (inCi) throw new LlmError("live_disabled_in_ci", `Provider ${provider} is disabled in CI.`);
}
