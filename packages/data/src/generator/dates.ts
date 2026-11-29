/** Date math on integer epoch days (UTC), so nothing here depends on the wall clock or timezone. */
const MS_PER_DAY = 86_400_000;

export function toDay(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

export function fromDay(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** First day of the month containing `day`, offset by `months` months. */
export function monthStartDay(day: number, months = 0): number {
  const d = new Date(day * MS_PER_DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1) / MS_PER_DAY;
}

/** Monday on or after `day`. 1970-01-01 (day 0) was a Thursday. */
export function mondayOnOrAfter(day: number): number {
  const weekday = (((day + 3) % 7) + 7) % 7; // 0 = Monday
  return weekday === 0 ? day : day + (7 - weekday);
}
