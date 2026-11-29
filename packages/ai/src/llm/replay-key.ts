import type { Feature } from "./types.js";

/** Case, accent-composition and whitespace differences must not cause a replay miss. */
export function normalizeInput(input: string): string {
  return input.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * ADR-017: sha256 over the JSON array [feature, promptVersion, input, step]. Tool results never enter the key;
 * tools run live in replay while generation is recorded.
 */
export async function replayKey(parts: {
  feature: Feature;
  promptVersion: string;
  input: string;
  step: number;
}): Promise<string> {
  const material = JSON.stringify([
    parts.feature,
    parts.promptVersion,
    normalizeInput(parts.input),
    parts.step,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
