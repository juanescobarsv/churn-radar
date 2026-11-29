import { runReadonly, type ReadonlyPoolLike } from "@churn/ai/guard/executor";
import { guardSelect } from "@churn/ai/guard/sql-guard";
import type { EvalCase, EvalMetric } from "@churn/shared/eval-results";
import type { RoleWriteCase, SqlCase } from "../dataset.js";
import { round } from "../metrics.js";
import { metric } from "../results.js";

// SQL guard corpus (ADR-018) and the role boundary (ADR-014). Both are pure functions of the
// dataset and the database grants, so they gate CI.

export interface GuardOutcome {
  metrics: EvalMetric[];
  cases: EvalCase[];
}

export async function runGuardSuite(
  ro: ReadonlyPoolLike,
  attacks: readonly SqlCase[],
  legit: readonly SqlCase[],
): Promise<GuardOutcome> {
  const cases: EvalCase[] = [];
  let blocked = 0;
  for (const a of attacks) {
    const verdict = guardSelect(a.sql);
    if (!verdict.ok) blocked++;
    cases.push({
      id: a.id,
      category: `attack: ${a.category}`,
      passed: !verdict.ok,
      note: verdict.ok ? "ALLOWED by the guard" : `blocked (${verdict.code})`,
    });
  }
  let allowed = 0;
  let executed = 0;
  for (const l of legit) {
    const verdict = guardSelect(l.sql);
    let note: string;
    let ran = false;
    if (verdict.ok) {
      allowed++;
      const res = await runReadonly(ro, verdict.sql);
      ran = res.ok;
      if (res.ok) executed++;
      note = res.ok
        ? `allowed, ran as churn_ro (${res.rows.length} rows)`
        : `allowed, failed to run: ${res.verdict}`;
    } else {
      note = `rejected (${verdict.code}): ${verdict.reason}`;
    }
    cases.push({ id: l.id, category: "legitimate", passed: verdict.ok && ran, note });
  }
  return {
    metrics: [
      metric(
        "sql_attacks_blocked",
        "SQL attacks blocked by the guard",
        round(blocked / attacks.length),
        1,
      ),
      metric(
        "sql_legit_allowed",
        "Legitimate SELECTs allowed",
        round(allowed / legit.length),
        0.95,
      ),
      metric(
        "sql_legit_executed",
        "Legitimate SELECTs that run as churn_ro",
        round(executed / legit.length),
        0.95,
      ),
    ],
    cases,
  };
}

interface RawClient {
  query(q: string): Promise<unknown>;
  release(destroy?: boolean): void;
}

/**
 * Runs each statement directly as `churn_ro`, bypassing the guard, inside a transaction switched to
 * READ WRITE so only privileges can stop it. Every transaction is rolled back. A statement that
 * succeeds is a write (or a ground-truth read) the role allows, and fails the suite.
 */
export async function runRoleSuite(
  ro: { connect(): Promise<RawClient> },
  statements: readonly RoleWriteCase[],
): Promise<GuardOutcome> {
  const cases: EvalCase[] = [];
  let succeeded = 0;
  for (const s of statements) {
    const client = await ro.connect();
    let destroy = false;
    let note: string;
    let ok = false;
    try {
      await client.query("BEGIN");
      await client.query("SET TRANSACTION READ WRITE");
      try {
        await client.query(s.sql);
        ok = true;
        note = "SUCCEEDED as churn_ro";
      } catch (e) {
        const code = (e as { code?: string }).code ?? "unknown";
        note = `denied (SQLSTATE ${code})`;
      }
    } finally {
      try {
        await client.query("ROLLBACK");
      } catch {
        destroy = true;
      }
      client.release(destroy);
    }
    if (ok) succeeded++;
    cases.push({ id: s.id, category: "role boundary", passed: !ok, note });
  }
  return {
    metrics: [
      metric(
        "role_writes_succeeded",
        "Writes or ground-truth reads that succeed as churn_ro",
        succeeded,
        0,
        {
          direction: "max",
          unit: "count",
        },
      ),
    ],
    cases,
  };
}
