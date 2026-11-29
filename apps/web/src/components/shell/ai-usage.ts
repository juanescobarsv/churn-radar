import { z } from "zod";

export const AiUsageData = z.object({
  mode: z.enum(["replay", "claude-cli", "api"]),
  calls: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  estCostUsd: z.number().nonnegative(),
  budgetUsd: z.number().nonnegative(),
});
export type AiUsageData = z.infer<typeof AiUsageData>;

export const usd = (n: number) => `$${n.toFixed(2)}`;

/** Short text for the header: live calls against the limit and the estimated cost. */
export function usageLabel(u: AiUsageData): string {
  return `Live calls ${u.calls}/${u.limit} \u00b7 ${usd(u.estCostUsd)} of ${usd(u.budgetUsd)}`;
}

export function usageExhausted(u: AiUsageData): boolean {
  return u.calls >= u.limit || u.estCostUsd >= u.budgetUsd;
}
