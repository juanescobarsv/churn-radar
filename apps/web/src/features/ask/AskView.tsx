import { ToolCallWaterfall } from "@/components/ai";
import { Badge, Panel, Tag } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { toTraces, type AskCall, type NoticeCode } from "./state";

export type QueryLogRow = {
  id: number;
  tool: string;
  verdict: string;
  reason: string | null;
  rowCount: number | null;
  durationMs: number | null;
  sql: string | null;
};

const NOTICE_LABEL: Record<Exclude<NoticeCode, "replay">, string> = {
  fts_only: "Full text only (no query vector)",
  rerank_skipped: "Rerank skipped",
};

const VERDICT: Record<string, { tone: Tone; label: string }> = {
  allowed: { tone: "good", label: "Allowed" },
  refused: { tone: "warning", label: "Refused" },
  rejected: { tone: "critical", label: "Rejected" },
  error: { tone: "serious", label: "Error" },
  timeout: { tone: "serious", label: "Timeout" },
};

function verdictBadge(verdict: string) {
  const v = VERDICT[verdict] ?? { tone: "neutral" as const, label: verdict };
  return <Badge tone={v.tone}>{v.label}</Badge>;
}

function argsText(args: unknown): string {
  try {
    return JSON.stringify(args ?? {});
  } catch {
    return "{}";
  }
}

/** Tool-call waterfall plus one detail row per call: arguments, rows, verdict, SQL, labels. */
export function AskTranscript({ calls }: { calls: readonly AskCall[] }) {
  const traces = toTraces(calls);
  return (
    <Panel title="Tool calls" meta={`${calls.length} call${calls.length === 1 ? "" : "s"}`}>
      <div className="flex flex-col gap-3">
        {traces.length > 0 ? <ToolCallWaterfall calls={traces} /> : null}
        <ol className="flex flex-col gap-3" aria-label="Tool call details">
          {calls.map((c) => (
            <li
              key={c.index}
              data-testid={`tool-call-${c.tool}`}
              className="flex flex-col gap-1 rounded-tag border border-border bg-raised p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-text">{c.tool}</span>
                {c.result ? (
                  <>
                    {verdictBadge(c.result.verdict)}
                    <span className="font-mono text-label text-text-2">
                      {c.result.rowCount} rows, {Math.round(c.result.ms)} ms
                    </span>
                  </>
                ) : (
                  <span className="text-label text-text-2">Running</span>
                )}
                {c.labels.map((l) =>
                  l === "replay" ? null : <Tag key={l}>{NOTICE_LABEL[l]}</Tag>,
                )}
              </div>
              <code className="break-all font-mono text-label text-text-2">{argsText(c.args)}</code>
              {c.result?.message ? (
                <p className="text-label text-text-2">{c.result.message}</p>
              ) : null}
              {c.result?.sql ? (
                <pre
                  data-testid="executed-sql"
                  className="overflow-x-auto rounded-tag border border-border bg-surface p-2 font-mono text-label text-text"
                >
                  {c.result.sql}
                </pre>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </Panel>
  );
}

/** The `query_log` rows of the current request. Refused and rejected rows carry icon and label. */
export function QueryLogPanel({ rows }: { rows: readonly QueryLogRow[] }) {
  return (
    <Panel title="Query log" meta={`${rows.length} row${rows.length === 1 ? "" : "s"}`}>
      {rows.length === 0 ? (
        <p className="text-text-2">No queries were logged for this request.</p>
      ) : (
        <ul data-testid="query-log" className="flex flex-col">
          {rows.map((r) => (
            <li
              key={r.id}
              data-verdict={r.verdict}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2 last:border-b-0"
            >
              <span className="w-28 font-mono text-text">{r.tool}</span>
              {verdictBadge(r.verdict)}
              <span className="font-mono text-label text-text-2">
                {r.rowCount ?? 0} rows, {r.durationMs ?? 0} ms
              </span>
              {r.reason ? <span className="text-label text-text-2">{r.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
