import { describe, expect, it } from "vitest";
import { computeImpact, Playbook, PlaybookDraft } from "./playbook.js";

const draft = {
  diagnosis: "d",
  evidence: [{ ticketIds: ["T-00001"], features: ["usage_decline"], note: "n" }],
  actions: [{ action: "a", owner: "csm", timing: "this week" }],
  risks: [],
  assumptions: [],
};

describe("playbook schema", () => {
  it("accepts a valid draft and rejects bad ids, owners and empty actions", () => {
    expect(PlaybookDraft.safeParse(draft).success).toBe(true);
    expect(
      PlaybookDraft.safeParse({
        ...draft,
        evidence: [{ ticketIds: ["12"], features: [], note: "n" }],
      }).success,
    ).toBe(false);
    expect(
      PlaybookDraft.safeParse({ ...draft, actions: [{ action: "a", owner: "bob", timing: "t" }] })
        .success,
    ).toBe(false);
    expect(PlaybookDraft.safeParse({ ...draft, actions: [] }).success).toBe(false);
  });

  it("requires scope and impact on the final playbook", () => {
    expect(Playbook.safeParse(draft).success).toBe(false);
    expect(
      Playbook.safeParse({
        ...draft,
        scope: "account",
        expectedImpact: computeImpact(0.5, 100, 0.2),
      }).success,
    ).toBe(true);
  });
});

describe("computeImpact", () => {
  it("multiplies probability, MRR and save rate and clamps inputs", () => {
    expect(computeImpact(0.8, 1000, 0.25)).toEqual({
      mrrAtRisk: 800,
      expectedSavedMrr: 200,
      saveRate: 0.25,
    });
    expect(computeImpact(2, 100, -1)).toEqual({ mrrAtRisk: 100, expectedSavedMrr: 0, saveRate: 0 });
  });
});
