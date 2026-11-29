import type { TicketTheme } from "@churn/shared/domain";

// Keyword and error-code patterns, checked in order. Never reads ticket_truth.
const RULES: [Exclude<TicketTheme, "neutral">, RegExp][] = [
  [
    "export_bug",
    /\b(?:EXP|ERR|E)-\d{3,5}\b|\b(?:csv|xlsx|report|data)\s+export|\bexport(?:s|ing)?\b.{0,40}\b(?:fail|error|broken|bug|timeout|stuck|empty)/i,
  ],
  [
    "competitor_mention",
    /\bcompetitors?\b|\bswitch(?:ing)?\s+to\b|\balternatives?\b|\bevaluating\b|\brfp\b|\bmigrat(?:e|ing)\s+to\b/i,
  ],
  [
    "pricing_objection",
    /\bpric(?:e|es|ing)\b|\bexpensive\b|\bdiscount\b|\bbudget\b|\btoo\s+costly\b|\bcost\s+(?:cut|reduction)\b|\brenewal\s+quote\b/i,
  ],
  [
    "champion_departure",
    /\bleft\s+the\s+company\b|\bno\s+longer\s+(?:with|at)\b|\blast\s+day\b|\bnew\s+admin\b|\bour\s+(?:admin|champion)\b.{0,30}\b(?:left|leaving)\b|\bhandover\b|\bleaving\s+the\s+company\b/i,
  ],
];

export function tagTicket(subject: string, body: string): TicketTheme {
  const text = `${subject}\n${body}`;
  for (const [theme, re] of RULES) if (re.test(text)) return theme;
  return "neutral";
}
