import { z } from "zod";

export const K_MIN = 1;
export const K_MAX = 50;
export const K_DEFAULT = 25;
export const SAVE_MIN = 0;
export const SAVE_MAX = 100;
export const SAVE_DEFAULT = 20;

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/** Number from a query value; anything unparseable falls back, anything out of range is clamped. */
function clamped(min: number, max: number, fallback: number, integer: boolean) {
  return z.preprocess((raw) => {
    const v = first(raw);
    if (typeof v !== "string" || v.trim() === "") return fallback;
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const bounded = Math.min(max, Math.max(min, n));
    return integer ? Math.round(bounded) : Math.round(bounded * 10) / 10;
  }, z.number().min(min).max(max));
}

export const DashboardParams = z.object({
  /** Outreach capacity: how many top at-risk accounts the team contacts. */
  k: clamped(K_MIN, K_MAX, K_DEFAULT, true),
  /** Save rate in percent: share of contacted accounts that are retained. */
  save: clamped(SAVE_MIN, SAVE_MAX, SAVE_DEFAULT, false),
});
export type DashboardParams = z.output<typeof DashboardParams>;

export function parseDashboardParams(searchParams: Record<string, unknown>): DashboardParams {
  return DashboardParams.parse({ k: searchParams.k, save: searchParams.save });
}
