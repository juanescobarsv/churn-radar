/** One `query_log` row as the log panel shows it. Shared by the server reader and the UI. */
export type QueryLogRow = {
  id: number;
  tool: string;
  verdict: string;
  reason: string | null;
  rowCount: number | null;
  durationMs: number | null;
  sql: string | null;
};
