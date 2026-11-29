// Citation helpers. Ticket ids are shown as `T-01234`; the validator is the deterministic last
// step before any model text reaches the UI (PRD guardrail 5).

/** `formatTicketId(1234)` is `T-01234`. */
export function formatTicketId(id: number): string {
  if (!Number.isInteger(id) || id < 0)
    throw new RangeError("ticket id must be a non-negative integer");
  return `T-${String(id).padStart(5, "0")}`;
}

export interface CitationValidation {
  /** The text with every ticket id outside the allowed set removed. */
  text: string;
  /** Allowed ids that appear in the output, in order of first appearance. */
  valid: string[];
  /** Ids that were removed, in order of first appearance (including any assembled by a removal). */
  stripped: string[];
}

// Case-insensitive on purpose: `t-99999` must not slip past. Matching is exact, so only the
// canonical upper-case form can be allowed.
const ID_PATTERN = /(?<![A-Za-z0-9])T-\d+/gi;

function removeDisallowed(text: string, allowed: ReadonlySet<string>, stripped: string[]): string {
  const removed = text.replace(ID_PATTERN, (m) => {
    if (allowed.has(m)) return m;
    stripped.push(m);
    return "";
  });
  // Tidy what a removal leaves behind: empty or dangling-separator brackets and double spaces.
  return removed
    .replace(/\[[\s,;]*\]/g, "")
    .replace(/(?<=\[)[\s,;]+/g, "")
    .replace(/[\s,;]+(?=\])/g, "")
    .replace(/,\s*,/g, ",")
    .replace(/ {2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1");
}

const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u180E]/g;
/* eslint-disable no-control-regex */
const VARIATION_AND_TAGS =
  /[\uFE00-\uFE0F]|\uDB40[\uDC00-\uDDEF]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
/* eslint-enable no-control-regex */
// Dash look-alikes (NFKC leaves U+2010 to U+2015 and U+2212 alone) and Latin T look-alikes.
const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D\u058A\u05BE]/g;
const T_LOOKALIKES = /[\u0422\u03A4\u13A2\uFF34]/g;

/** Folds look-alike characters so a spoofed id cannot slip past the matcher. */
export function foldCitationText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(VARIATION_AND_TAGS, "")
    .replace(DASHES, "-")
    .replace(T_LOOKALIKES, "T");
}

/**
 * Removes every ticket id that is not in `allowedIds`. The text is folded first (look-alike
 * dashes, letters, digits and invisible characters), then stripped to a fixed point: every pass
 * only shortens the text, so the loop always ends, and it runs until nothing changes because a
 * removal can assemble a new id from what is left (for example `T-` + `T-1` chains).
 */
export function validateCitations(text: string, allowedIds: Iterable<string>): CitationValidation {
  const allowed = new Set(allowedIds);
  const stripped: string[] = [];
  let current = foldCitationText(text);
  for (;;) {
    const next = removeDisallowed(current, allowed, stripped);
    if (next === current) break;
    current = next;
  }
  const valid: string[] = [];
  for (const m of current.matchAll(ID_PATTERN)) {
    if (allowed.has(m[0]) && !valid.includes(m[0])) valid.push(m[0]);
  }
  return { text: current, valid, stripped: [...new Set(stripped)] };
}
