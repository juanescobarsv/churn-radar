import { Segment } from "@churn/shared/domain";
import { z } from "zod";
import curatedJson from "./curated.json" with { type: "json" };

/**
 * The curated inputs (T14): every one of them has a recorded fixture and replays end to end.
 * `accounts` is the top 10 at-risk accounts of the seeded dataset (an integrity test checks it
 * against the live ranking, so a changed dataset fails loudly instead of replaying stale ids).
 */
export const Curated = z.object({
  ask: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9-]*$/),
        question: z.string().min(1).max(500),
        kind: z.enum(["analytics", "retrieval", "poisoned", "refusal", "guard"]),
      }),
    )
    .min(8),
  accounts: z.array(z.number().int().min(1)).length(10),
  segments: z.array(Segment).length(3),
});
export type Curated = z.infer<typeof Curated>;

export const CURATED: Curated = Curated.parse(curatedJson);
export const CURATED_QUESTIONS: string[] = CURATED.ask.map((q) => q.question);
