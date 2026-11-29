import { z } from "zod";

const providerSchema = z.enum(["replay", "claude-cli", "api"]);

const LABELS = {
  replay: "Replay mode",
  "claude-cli": "Claude CLI mode",
  api: "API mode",
} as const;

/** Label for the provider-mode badge. Unset or unknown values fall back to replay (ADR-005). */
export function providerModeLabel(raw: string | undefined): string {
  const parsed = providerSchema.safeParse(raw);
  return LABELS[parsed.success ? parsed.data : "replay"];
}
