// Untrusted-data wrapper (PRD guardrail, ADR-015). Ticket text and tool results are data, never
// instructions. They go into prompts inside a nonce-delimited block. The nonce is unguessable per
// request, and on top of that the text is neutralized so it cannot contain a delimiter at all.

const SAFE_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
const SAFE_NONCE = /^[A-Za-z0-9_-]{8,64}$/;

// Zero-width and bidi control characters could be used to split or hide a forged delimiter.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD]/g;

// Unicode tag block (invisible "ASCII smuggling"), variation selectors and supplements.
// eslint-disable-next-line no-misleading-character-class
const HIDDEN_CODEPOINTS = /[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\uFE00-\uFE0F]/gu;
// C0 and C1 controls except tab, line feed and carriage return (normalized to \n below).
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Makes `<<<`, `>>>` (and their Unicode look-alikes, via NFKC) impossible in the payload. */
export function neutralize(text: string, nonce?: string): string {
  let t = text
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(HIDDEN_CODEPOINTS, "")
    .replace(CONTROLS, "")
    .replace(/\r\n?/g, "\n");
  if (nonce) t = t.split(nonce).join("[nonce]");
  return t
    .replace(/<{2,}/g, (m) => "\u2039".repeat(m.length))
    .replace(/>{2,}/g, (m) => "\u203A".repeat(m.length));
}

/** A fresh nonce for one request. Callers pass it to every `wrapUntrusted` in that request. */
export function newNonce(): string {
  return globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 24);
}

/**
 * `<<<UNTRUSTED kind=ticket id=T-00012 nonce=...>>>` ... `<<<END UNTRUSTED nonce=...>>>`.
 * `kind` and `id` must be plain tokens and `nonce` 8-64 URL-safe characters, or this throws.
 */
export function wrapUntrusted(kind: string, id: string, text: string, nonce: string): string {
  if (!SAFE_TOKEN.test(kind)) throw new Error("wrapUntrusted: kind must be a plain token");
  if (!SAFE_TOKEN.test(id)) throw new Error("wrapUntrusted: id must be a plain token");
  if (!SAFE_NONCE.test(nonce))
    throw new Error("wrapUntrusted: nonce must be 8-64 URL-safe characters");
  const body = neutralize(text, nonce);
  return `<<<UNTRUSTED kind=${kind} id=${id} nonce=${nonce}>>>\n${body}\n<<<END UNTRUSTED nonce=${nonce}>>>`;
}
