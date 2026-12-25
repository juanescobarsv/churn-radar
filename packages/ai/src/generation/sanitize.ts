// Model text is untrusted output. Text that may cite tickets goes through `cleanCitedText`, which
// runs the citation check and the markup filter together; neither is enough alone.
import { validateCitations, type CitationValidation } from "@churn/shared/citations";

/** Removes markdown links and images, HTML tags and URLs from model prose. `[T-00012]` survives. */
export function stripMarkup(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[A-Za-z!][^>]*>?/g, "")
    .replace(/\b(?:https?|ftp|javascript|data):[^\s)\]]*/gi, "")
    .replace(/\bwww\.[^\s)\]]+/gi, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

/**
 * Checks citations and removes markup until neither changes the text. The check runs first because
 * it folds look-alike characters, which can produce markup. It also has to run last, because
 * removing markup joins the text on both sides of it, which can produce a new ticket id. After the
 * fold every step only shortens the text, so the loop ends.
 */
export function cleanCitedText(text: string, allowedIds: Iterable<string>): CitationValidation {
  const allowed = new Set(allowedIds);
  const stripped = new Set<string>();
  let current = text;
  for (;;) {
    const checked = validateCitations(current, allowed);
    for (const id of checked.stripped) stripped.add(id);
    const next = stripMarkup(checked.text);
    if (next === checked.text) return { ...checked, stripped: [...stripped] };
    current = next;
  }
}

/** ADR-025: every currency amount must trace to the seed, so model-written ones are redacted. */
export function redactAmounts(s: string): string {
  return s.replace(/[$€£]\s?\d[\d,]*(?:\.\d+)?\s?[kKmMbB]?/g, "[amount]");
}
