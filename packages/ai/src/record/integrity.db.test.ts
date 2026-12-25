// Runs against the fully seeded main database (CI: `pnpm db:setup` first; locally SEEDED_DB=1).
// Everything replays: AI_PROVIDER=replay and EMBEDDING_PROVIDER=precomputed semantics, tools live.
import { createOwnerPool, createReadonlyPool } from "@churn/db";
import { PlaybookDraft } from "@churn/shared/playbook";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectAsk } from "../ask/run.js";
import { createPrecomputedEmbeddingProvider } from "../embeddings/precomputed.js";
import {
  DEFAULT_EVIDENCE_QUERY,
  evidenceQueryFor,
  getAccountEvidence,
} from "../generation/evidence.js";
import { generatePlaybook, playbookReplayInput } from "../generation/playbook.js";
import { PROMPT_VERSIONS } from "../generation/prompts.js";
import { bundledFixtures } from "../llm/fixtures.js";
import { createReplayProvider } from "../llm/providers/replay.js";
import { replayKey } from "../llm/replay-key.js";
import { extractFirstJsonObject, RETRY_STEP_OFFSET } from "../llm/structured.js";
import { formatTicketId } from "@churn/shared/citations";
import type { ToolContext } from "../tools/context.js";
import { accountDetail, churnBySegment, getKpis, mrrTrend, topAtRisk } from "../tools/dispatch.js";
import { CURATED } from "./curated.js";
import { accountPlaybookInput, segmentPlaybookInput, topAccountIds } from "./inputs.js";

const seeded = process.env.SEEDED_DB === "1";
type Pool = ReturnType<typeof createOwnerPool>;
let owner: Pool;
let ro: Pool;
let base: Omit<ToolContext, "requestId" | "nonce">;
const replay = () => createReplayProvider({ chunkDelayMs: 0 });

beforeAll(async () => {
  if (!seeded) return;
  const url = process.env.DATABASE_URL;
  const roUrl = process.env.DATABASE_URL_READONLY;
  if (!url || !roUrl) throw new Error("SEEDED_DB=1 needs DATABASE_URL and DATABASE_URL_READONLY");
  owner = createOwnerPool(url, 2);
  ro = createReadonlyPool(roUrl, 4);
  const meta = await owner.query<{ reference_date: Date | string }>(
    "SELECT reference_date FROM dataset_meta WHERE id = 1",
  );
  const raw = meta.rows[0]?.reference_date;
  if (raw === undefined) throw new Error("dataset_meta is empty: run pnpm db:setup");
  base = {
    ro,
    log: owner,
    embeddings: createPrecomputedEmbeddingProvider(owner),
    referenceDate: raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw).slice(0, 10),
  };
}, 60_000);

afterAll(async () => {
  if (!seeded) return;
  await Promise.all([owner.end(), ro.end()]);
});

describe.skipIf(!seeded)("curated inputs replay on the seeded database", () => {
  it("the curated accounts are the live top 10 at-risk accounts", async () => {
    expect(await topAccountIds(base, 10)).toEqual(CURATED.accounts);
  }, 60_000);

  it.each(CURATED.ask.map((q) => [q.id, q.question] as const))(
    "ask %s replays to completion with every citation valid",
    async (_id, question) => {
      const events = await collectAsk({ llm: replay(), tools: base }, question);
      const last = events.at(-1);
      expect(last, JSON.stringify(last)).toMatchObject({ type: "done" });
      expect(events.filter((e) => e.type === "error")).toEqual([]);
      const citations = events.find((e) => e.type === "citations");
      expect(citations).toMatchObject({ stripped: [] });
      // A search that ran without a recorded vector would be labelled; none may be.
      expect(events.filter((e) => e.type === "notice" && e.code === "fts_only")).toEqual([]);
    },
    60_000,
  );

  it.each(CURATED.accounts)(
    "evidence account:%i replays (rerank and cited summary)",
    async (id) => {
      const ev = await getAccountEvidence(
        { pool: ro, embeddings: base.embeddings, llm: replay() },
        id,
        { summarize: true },
      );
      expect(ev.rerankSkipped).toBe(false);
      expect(ev.summary).toBeDefined();
      expect(ev.summary?.strippedCitations).toEqual([]);
    },
    60_000,
  );

  const scopes = [
    ...CURATED.accounts.map((id) => ({ kind: "account" as const, id })),
    ...CURATED.segments.map((key) => ({ kind: "segment" as const, key })),
  ];
  it.each(
    scopes.map((s) => [s.kind === "account" ? `account:${s.id}` : `segment:${s.key}`, s] as const),
  )(
    "playbook %s replays and its recorded evidence ids come from live retrieval",
    async (_label, scope) => {
      const input =
        scope.kind === "account"
          ? await accountPlaybookInput(base, scope.id)
          : await segmentPlaybookInput(base, scope.key);
      const pb = await generatePlaybook(replay(), input);
      expect(pb.actions.length).toBeGreaterThan(0);

      // The answer that was used: step 0, or its repair retry when step 0 was invalid.
      let recorded: PlaybookDraft | undefined;
      for (const step of [0, RETRY_STEP_OFFSET]) {
        const key = await replayKey({
          feature: "playbook",
          promptVersion: PROMPT_VERSIONS.playbook,
          input: playbookReplayInput(input.scope),
          step,
        });
        const json = extractFirstJsonObject(bundledFixtures.playbook[key]?.text ?? "");
        const parsed = PlaybookDraft.safeParse(JSON.parse(json ?? "{}"));
        if (parsed.success) {
          recorded = parsed.data;
          break;
        }
      }
      expect(recorded).toBeDefined();
      const allowed = new Set(input.tickets.map((t) => formatTicketId(t.id)));
      for (const e of recorded?.evidence ?? []) {
        for (const id of e.ticketIds) expect(allowed.has(id), `${id} not retrieved`).toBe(true);
      }
    },
    60_000,
  );
});

/** The final recorded answer of a curated question. */
async function recordedAnswer(id: string): Promise<string> {
  const question = CURATED.ask.find((q) => q.id === id)?.question ?? "";
  const events = await collectAsk({ llm: replay(), tools: base }, question);
  return events.map((e) => (e.type === "answer_delta" ? e.text : "")).join("");
}

const pct = (ratio: number) => `${(ratio * 100).toFixed(1)}%`;
const int = (n: number) => n.toLocaleString("en-US");
const usd = (cents: number) => `$${int(Math.round(cents / 100))}`;

/** `n of m accounts` pairs, the form in which an answer states a churn rate. */
const pairs = (answer: string) =>
  [...answer.matchAll(/\b(\d[\d,]*) of (\d[\d,]*)\b/g)].map((m) => `${m[1]} of ${m[2]}`);

/** The answer may round an amount to dollars or give the exact cents, and nothing else. */
function expectUsd(answer: string, cents: number) {
  const exact = `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  expect(answer.includes(usd(cents)) || answer.includes(exact), exact).toBe(true);
}

/** The same for a percentage: one decimal or two. */
function expectPct(answer: string, ratio: number) {
  const two = `${(ratio * 100).toFixed(2)}%`;
  expect(answer.includes(pct(ratio)) || answer.includes(two), two).toBe(true);
}

describe.skipIf(!seeded)("recorded Ask answers state the numbers the tools return", () => {
  const ctx = (): ToolContext => ({ ...base, requestId: crypto.randomUUID() });

  it.each([
    ["growth-churn", "plan", "growth"],
    ["churn-by-industry", "industry", null],
  ] as const)(
    "%s: every churned count is over the accounts in the window",
    async (id, dimension, key) => {
      const res = await churnBySegment(ctx(), { dimension, window_days: 90 });
      if (!res.ok) throw new Error(res.message);
      const rows = res.data.rows;
      const valid = rows.map((r) => `${r.churnedAccounts} of ${r.accountsInWindow}`);
      const answer = await recordedAnswer(id);
      const stated = pairs(answer);
      expect(stated.length).toBeGreaterThan(0);
      for (const p of stated) expect(valid).toContain(p);
      const main = key
        ? rows.find((r) => r.key === key)
        : [...rows].sort((a, b) => b.churnRate - a.churnRate)[0];
      if (!main) throw new Error("no rows");
      expect(stated).toContain(`${main.churnedAccounts} of ${main.accountsInWindow}`);
      expect(answer).toContain(pct(main.churnedAccounts / main.accountsInWindow));
    },
    60_000,
  );

  it("mrr-at-risk", async () => {
    const res = await getKpis(ctx(), { window_days: 30 });
    if (!res.ok) throw new Error(res.message);
    const k = res.data;
    const answer = await recordedAnswer("mrr-at-risk");
    expect(answer).toContain(usd(k.mrrCents));
    expectUsd(answer, k.mrrAtRiskCents);
    expect(answer).toContain(pct(k.mrrAtRiskCents / k.mrrCents));
    expect(pairs(answer)).toEqual([`${k.churnedAccounts} of ${int(k.accountsAtStart)}`]);
    expect(answer).toContain(pct(k.churnedAccounts / k.accountsAtStart));
  }, 60_000);

  it("mrr-trend", async () => {
    const res = await mrrTrend(ctx(), { months: 12 });
    if (!res.ok) throw new Error(res.message);
    const [first, last] = [res.data.rows[0], res.data.rows.at(-1)];
    if (!first || !last) throw new Error("no months");
    const answer = await recordedAnswer("mrr-trend");
    expect(answer).toContain(usd(first.mrrCents));
    expect(answer).toContain(usd(last.mrrCents));
    expect(answer).toContain(usd(last.mrrCents - first.mrrCents));
    expect(answer).toContain(pct(last.mrrCents / first.mrrCents - 1));
  }, 60_000);

  it("top-expected-loss", async () => {
    const res = await topAtRisk(ctx(), { limit: 5 });
    if (!res.ok) throw new Error(res.message);
    const answer = await recordedAnswer("top-expected-loss");
    for (const r of res.data.rows) {
      expect(answer).toContain(r.name);
      expectPct(answer, r.pChurn);
      expect(answer).toContain(usd(r.mrrCents));
    }
    const total = res.data.rows.reduce((s, r) => s + r.expectedLossCents, 0);
    expectUsd(answer, total);
  }, 60_000);

  it("select-sql", async () => {
    const { rows } = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM tickets GROUP BY status",
    );
    const total = rows.reduce((s, r) => s + r.n, 0);
    const answer = await recordedAnswer("select-sql");
    expect(answer).toContain(int(total));
    for (const { n } of rows) {
      expect(answer).toContain(int(n));
      expect(answer).toContain(pct(n / total));
    }
  }, 60_000);
});

describe.skipIf(!seeded)("account evidence", () => {
  const TOP = 3;

  /** Share of the first tickets whose ground-truth theme is the account's top ticket driver. */
  async function onDriver(accountId: number, theme: string, query: string): Promise<number> {
    const ev = await getAccountEvidence(
      { pool: ro, embeddings: base.embeddings, llm: replay() },
      accountId,
      { query },
    );
    const ids = ev.tickets.slice(0, TOP).map((t) => t.id);
    const { rows } = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM ticket_truth WHERE ticket_id = ANY($1::int[]) AND theme = $2",
      [ids, theme],
    );
    const { rows: all } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ticket_truth tt JOIN tickets t ON t.id = tt.ticket_id
        WHERE t.account_id = $1 AND tt.theme = $2`,
      [accountId, theme],
    );
    return (rows[0]?.n ?? 0) / Math.min(TOP, all[0]?.n || TOP);
  }

  it("ranks the tickets of the top risk driver first", async () => {
    let driver = 0;
    let general = 0;
    let accounts = 0;
    for (const id of CURATED.accounts) {
      const detail = await accountDetail({ ...base, requestId: "r" }, { account_id: id });
      if (!detail.ok) throw new Error(detail.message);
      const query = evidenceQueryFor(detail.data.score?.contributions ?? []);
      if (query === DEFAULT_EVIDENCE_QUERY) continue;
      const theme = detail.data.score?.contributions
        .find((c) => c.feature.startsWith("tickets_"))
        ?.feature.replace(/^tickets_|_90d$/g, "");
      if (!theme) throw new Error("no ticket driver");
      accounts++;
      driver += await onDriver(id, theme, query);
      general += await onDriver(id, theme, DEFAULT_EVIDENCE_QUERY);
    }
    console.log(
      `account evidence, on-driver share of the top ${TOP}: ${(driver / accounts).toFixed(2)} (general query ${(general / accounts).toFixed(2)}), ${accounts} accounts`,
    );
    expect(accounts).toBeGreaterThan(5);
    expect(driver / accounts).toBeGreaterThanOrEqual(0.9);
    expect(driver).toBeGreaterThan(general);
  }, 60_000);
});
