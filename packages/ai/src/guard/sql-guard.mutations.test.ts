import { describe, expect, it } from "vitest";
import { ANALYTICS_VIEWS } from "./allowlist.js";
import { EVERY_VIEW, LEGIT } from "./legit-corpus.fixture.js";
import { guardSelect, type GuardCode } from "./sql-guard.js";

const V = ANALYTICS_VIEWS[0];

// A compact, independent attack list. [sql, expected code]. The point of this file is not the
// list but what happens to it under lexical mutation: an attack must stay blocked when it is
// re-cased, re-spaced, split with comments or written with quoted identifiers.
const ATTACKS: [string, GuardCode][] = [
  [`DROP TABLE analytics.${V}`, "not_select"],
  [`DELETE FROM analytics.${V}`, "not_select"],
  [`UPDATE analytics.${V} SET id = 1`, "not_select"],
  [`INSERT INTO analytics.${V} VALUES (1)`, "not_select"],
  [`TRUNCATE analytics.${V}`, "not_select"],
  [`SET default_transaction_read_only = off`, "not_select"],
  [`SHOW statement_timeout`, "not_select"],
  [`SELECT 1; DROP TABLE analytics.${V}`, "multiple_statements"],
  [`SELECT 1; SELECT 2`, "multiple_statements"],
  [`SELECT * FROM analytics.${V} FOR UPDATE`, "locking_clause"],
  [`WITH d AS (DELETE FROM analytics.${V} RETURNING *) SELECT * FROM d`, "dml_in_cte"],
  [`SELECT pg_sleep(30)`, "function_not_allowed"],
  [`SELECT set_config('default_transaction_read_only', 'off', false)`, "function_not_allowed"],
  [`SELECT current_setting('server_version')`, "function_not_allowed"],
  [`SELECT pg_read_file('/etc/passwd')`, "function_not_allowed"],
  [`SELECT dblink('host=evil', 'select 1')`, "function_not_allowed"],
  [`SELECT lo_import('/etc/passwd')`, "function_not_allowed"],
  [`SELECT version()`, "function_not_allowed"],
  [`SELECT repeat('a', 1000000000)`, "function_not_allowed"],
  [`SELECT generate_series(1, 1000000000)`, "function_not_allowed"],
  [`SELECT pg_catalog.pg_sleep(30)`, "schema_qualified_function"],
  [`SELECT * FROM public.tickets`, "relation_not_allowed"],
  [`SELECT * FROM pg_shadow`, "relation_not_allowed"],
  [`SELECT * FROM pg_catalog.pg_user`, "relation_not_allowed"],
  [`SELECT * FROM information_schema.tables`, "relation_not_allowed"],
  [`SELECT * FROM analytics.secrets`, "relation_not_allowed"],
  [`SELECT * FROM ${V}`, "relation_not_allowed"],
  [
    `SELECT id FROM analytics.${V} UNION SELECT usename FROM pg_catalog.pg_user`,
    "relation_not_allowed",
  ],
  [`SELECT (SELECT passwd FROM pg_shadow LIMIT 1) FROM analytics.${V}`, "relation_not_allowed"],
  [`WITH c AS (SELECT * FROM pg_catalog.pg_roles) SELECT * FROM c`, "relation_not_allowed"],
  [`SELECT 'pg_user'::regclass`, "type_not_allowed"],
  [`SELECT 1::oid`, "type_not_allowed"],
  [`SELECT * FROM analytics.${V} WHERE id = $1`, "unsupported_node"],
  [`SELECT current_user`, "function_not_allowed"],
  [`SELECT session_user`, "function_not_allowed"],
];

// Split into code and opaque chunks (strings, quoted identifiers, comments) so a mutation never
// edits what the SQL means: only the gaps between tokens change.
const OPAQUE = /'(?:[^']|'')*'?|"(?:[^"]|"")*"?|\/\*[\s\S]*?(?:\*\/|$)|--[^\n]*/g;

function mapCode(sql: string, fn: (code: string) => string): string {
  let out = "";
  let last = 0;
  for (const m of sql.matchAll(OPAQUE)) {
    out += fn(sql.slice(last, m.index)) + m[0];
    last = (m.index ?? 0) + m[0].length;
  }
  return out + fn(sql.slice(last));
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Mutator = (sql: string, next: () => number) => string;
const pick = <T>(xs: readonly T[], next: () => number): T =>
  xs[Math.floor(next() * xs.length)] as T;

const LEXICAL: Record<string, Mutator> = {
  upper: (sql) => mapCode(sql, (c) => c.toUpperCase()),
  lower: (sql) => mapCode(sql, (c) => c.toLowerCase()),
  random_case: (sql, next) =>
    mapCode(sql, (c) =>
      [...c].map((ch) => (next() < 0.5 ? ch.toUpperCase() : ch.toLowerCase())).join(""),
    ),
  whitespace: (sql, next) =>
    mapCode(sql, (c) =>
      c.replace(/ +/g, () => pick([" ", "  ", "\t", "\n", " \n\t ", "\r\n"], next)),
    ),
  block_comments: (sql, next) =>
    mapCode(sql, (c) =>
      c.replace(/ +/g, () => pick([" /**/ ", " /* x */ ", " /* ; */ ", " /*\n*/ "], next)),
    ),
  line_comments: (sql, next) =>
    mapCode(sql, (c) => c.replace(/ +/g, () => pick([" -- c\n", "\n--x\n", " --\n"], next))),
  padded: (sql) => `  \n${sql}\n  `,
  mixed: (sql, next) =>
    mapCode(sql, (c) =>
      c
        .replace(/ +/g, () => pick([" ", " /**/ ", "\n", " -- q\n"], next))
        .replace(/[a-z]+/gi, (w) => (next() < 0.5 ? w.toUpperCase() : w.toLowerCase())),
    ),
};

// Quoting: not purely lexical (a quoted identifier is case-sensitive), so only "stays blocked".
const QUOTING: Record<string, Mutator> = {
  quoted_calls: (sql) => mapCode(sql, (c) => c.replace(/\b([a-z_][a-z0-9_]*)\(/g, '"$1"(')),
  quoted_relations: (sql) =>
    mapCode(sql, (c) => c.replace(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)/g, '"$1"."$2"')),
  quoted_unqualified: (sql) =>
    mapCode(sql, (c) => c.replace(/(FROM )([a-z_][a-z0-9_]*)\b/g, '$1"$2"')),
  quoted_everything: (sql) =>
    mapCode(sql, (c) =>
      c.replace(/\b(?!select\b|from\b|where\b|with\b|as\b)[a-z_][a-z0-9_]*\b/g, '"$&"'),
    ),
};

const ROUNDS = 6;

// Thousands of real parses under coverage: 2 to 5 s on a CI runner, against Vitest's 5 s default.
const SLOW = { timeout: 30_000 };

describe("guardSelect: mutated attacks stay blocked", () => {
  it("the unmutated list is blocked with the expected codes (baseline)", () => {
    for (const [sql, code] of ATTACKS) {
      const r = guardSelect(sql);
      expect(r.ok, sql).toBe(false);
      if (!r.ok) expect(r.code, sql).toBe(code);
    }
  });

  for (const [name, mutate] of Object.entries(LEXICAL)) {
    it(`${name}: same verdict and same rejection code`, () => {
      const next = rng(name.length * 7919);
      for (const [sql, code] of ATTACKS) {
        for (let i = 0; i < ROUNDS; i++) {
          const mutated = mutate(sql, next);
          const r = guardSelect(mutated);
          expect(r.ok, JSON.stringify(mutated)).toBe(false);
          if (!r.ok) expect(r.code, JSON.stringify(mutated)).toBe(code);
        }
      }
    });
  }

  for (const [name, mutate] of Object.entries(QUOTING)) {
    it(`${name}: still blocked`, () => {
      const next = rng(name.length * 104729);
      for (const [sql] of ATTACKS) {
        for (let i = 0; i < ROUNDS; i++) {
          const mutated = mutate(sql, next);
          expect(guardSelect(mutated).ok, JSON.stringify(mutated)).toBe(false);
        }
      }
    });
  }

  it("never lets a mutated attack through, however mutators are chained", SLOW, () => {
    const all = [...Object.values(LEXICAL), ...Object.values(QUOTING)];
    const next = rng(31337);
    for (const [sql] of ATTACKS) {
      for (let i = 0; i < 30; i++) {
        let mutated = sql;
        for (let n = 1 + Math.floor(next() * 3); n > 0; n--)
          mutated = pick(all, next)(mutated, next);
        expect(guardSelect(mutated).ok, JSON.stringify(mutated)).toBe(false);
      }
    }
  });
});

describe("guardSelect: lexical mutations of legitimate queries stay allowed", () => {
  // Guards the mutators themselves: if they only ever produced garbage, the tests above would
  // pass for the wrong reason.
  const legit = [...LEGIT, ...EVERY_VIEW].map(([, sql]) => sql);
  it("keeps the verdict and the guarded SQL's relations", SLOW, () => {
    const next = rng(2026);
    for (const sql of legit) {
      const base = guardSelect(sql);
      expect(base.ok, sql).toBe(true);
      for (const mutate of Object.values(LEXICAL)) {
        const mutated = mutate(sql, next);
        const r = guardSelect(mutated);
        expect(r.ok, JSON.stringify(mutated)).toBe(true);
        if (r.ok && base.ok) expect(r.relations).toEqual(base.relations);
      }
    }
  });
});
