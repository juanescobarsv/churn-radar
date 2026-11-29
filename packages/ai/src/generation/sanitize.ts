// Model text is untrusted output. Run this AFTER validateCitations: that function NFKC-folds the
// text, so filtering before it could be bypassed by look-alike characters.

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

/** ADR-025: every currency amount must trace to the seed, so model-written ones are redacted. */
export function redactAmounts(s: string): string {
  return s.replace(/[$€£]\s?\d[\d,]*(?:\.\d+)?\s?[kKmMbB]?/g, "[amount]");
}
