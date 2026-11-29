const MAX_INT4 = 2_147_483_647;

/** `"42"` to 42; anything that is not a plain positive int4 is null (no database call). */
export function parseAccountId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= MAX_INT4 ? n : null;
}
