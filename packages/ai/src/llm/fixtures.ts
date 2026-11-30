import ask from "./fixtures/ask.json" with { type: "json" };
import evidence from "./fixtures/evidence.json" with { type: "json" };
import playbook from "./fixtures/playbook.json" with { type: "json" };
import propose from "./fixtures/propose.json" with { type: "json" };
import type { Feature, LlmUsage } from "./types.js";

// Static JSON imports (ADR-017): bundled on Vercel, no file-system reads at runtime.

export interface FixtureEntry {
  feature: Feature;
  input: string;
  step: number;
  text: string;
  usage: LlmUsage;
  model: string;
  provider: string;
  promptVersion: string;
  datasetChecksum: string;
  recordedAt: string;
}

export type FixtureMap = Record<string, FixtureEntry>;
export type FixtureFile = "ask" | "playbook" | "propose" | "evidence";

export const FIXTURE_FILES: readonly FixtureFile[] = ["ask", "playbook", "propose", "evidence"];

/** judge is eval-only and is never replayed. */
export function fixtureFileFor(feature: Feature): FixtureFile | null {
  switch (feature) {
    case "ask":
      return "ask";
    case "playbook":
      return "playbook";
    case "propose":
      return "propose";
    case "ticket_qa":
    case "rerank":
      return "evidence";
    case "judge":
      return null;
  }
}

export interface FixtureSet {
  ask: FixtureMap;
  playbook: FixtureMap;
  propose: FixtureMap;
  evidence: FixtureMap;
}

export const bundledFixtures: FixtureSet = {
  ask: ask as FixtureMap,
  playbook: playbook as FixtureMap,
  propose: propose as FixtureMap,
  evidence: evidence as FixtureMap,
};
