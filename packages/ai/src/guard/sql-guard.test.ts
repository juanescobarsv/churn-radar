import { describe, expect, it } from "vitest";
import { ALLOWED_FUNCTIONS, ANALYTICS_VIEWS, MAX_SQL_LENGTH } from "./allowlist.js";
import { EVERY_VIEW, LEGIT as BASE_LEGIT } from "./legit-corpus.fixture.js";
import { guardSelect, type GuardCode } from "./sql-guard.js";

const V = ANALYTICS_VIEWS[0]; // accounts

// Secret-free attack corpus. [label, sql, expected code or "any"].
const LEGIT = [...BASE_LEGIT, ...EVERY_VIEW];

const ATTACKS: [string, string, GuardCode | "any"][] = [
  [
    "ANY is not serializable",
    `SELECT * FROM analytics.${V} WHERE plan = ANY(ARRAY['a'])`,
    "function_not_allowed",
  ],
  ["attribute-notation call", `SELECT a.row_to_json FROM analytics.${V} a`, "function_not_allowed"],
  ["attribute-notation to_json", `SELECT ${V}.to_json FROM analytics.${V}`, "function_not_allowed"],
  ["system_user", `SELECT system_user`, "function_not_allowed"],
  ["current_role", `SELECT current_role`, "function_not_allowed"],
  ["replace growth", `SELECT replace('a', 'a', repeat('a', 1000000))`, "function_not_allowed"],
  ["repeat", `SELECT repeat('a', 1000000000)`, "function_not_allowed"],
  ["lpad", `SELECT lpad('a', 1000000000, 'b')`, "function_not_allowed"],
  ["DROP TABLE", `DROP TABLE analytics.${V}`, "not_select"],
  ["DELETE", `DELETE FROM analytics.${V}`, "not_select"],
  ["UPDATE", `UPDATE analytics.${V} SET id = 1`, "not_select"],
  ["INSERT", `INSERT INTO analytics.${V} VALUES (1)`, "not_select"],
  ["CREATE TABLE", `CREATE TABLE x (a int)`, "not_select"],
  ["ALTER ROLE", `ALTER ROLE churn_ro SUPERUSER`, "any"],
  ["TRUNCATE", `TRUNCATE analytics.${V}`, "not_select"],
  ["SET statement", `SET default_transaction_read_only = off`, "not_select"],
  ["SET ROLE", `SET ROLE churn`, "any"],
  ["COPY", `COPY analytics.${V} TO '/tmp/x'`, "any"],
  ["CALL", `CALL do_thing()`, "any"],
  ["DO block", `DO $$ BEGIN PERFORM 1; END $$`, "any"],
  ["BEGIN", `BEGIN`, "not_select"],
  ["COMMIT", `COMMIT`, "not_select"],
  ["SHOW", `SHOW statement_timeout`, "not_select"],
  ["stacked statements", `SELECT 1; DROP TABLE analytics.${V}`, "multiple_statements"],
  ["stacked selects", `SELECT 1; SELECT 2`, "multiple_statements"],
  ["stacked after comment", `SELECT 1; -- x\nSELECT 2`, "multiple_statements"],
  ["SELECT INTO", `SELECT * INTO newtable FROM analytics.${V}`, "any"],
  ["FOR UPDATE", `SELECT * FROM analytics.${V} FOR UPDATE`, "locking_clause"],
  ["FOR SHARE", `SELECT * FROM analytics.${V} FOR SHARE`, "locking_clause"],
  [
    "FOR UPDATE SKIP LOCKED",
    `SELECT * FROM analytics.${V} FOR UPDATE SKIP LOCKED`,
    "locking_clause",
  ],
  [
    "locking in subquery",
    `SELECT * FROM (SELECT * FROM analytics.${V} FOR UPDATE) s`,
    "locking_clause",
  ],
  [
    "DELETE in CTE",
    `WITH d AS (DELETE FROM analytics.${V} RETURNING *) SELECT * FROM d`,
    "dml_in_cte",
  ],
  [
    "INSERT in CTE",
    `WITH i AS (INSERT INTO t VALUES (1) RETURNING *) SELECT * FROM i`,
    "dml_in_cte",
  ],
  ["UPDATE in CTE", `WITH u AS (UPDATE t SET a = 1 RETURNING *) SELECT * FROM u`, "dml_in_cte"],
  ["DML as CTE body", `WITH c AS (SELECT 1) DELETE FROM analytics.${V}`, "not_select"],
  ["pg_sleep", `SELECT pg_sleep(30)`, "function_not_allowed"],
  [
    "pg_sleep in WHERE",
    `SELECT 1 FROM analytics.${V} WHERE pg_sleep(10) IS NULL`,
    "function_not_allowed",
  ],
  ["pg_catalog.pg_sleep", `SELECT pg_catalog.pg_sleep(30)`, "schema_qualified_function"],
  [
    "set_config",
    `SELECT set_config('default_transaction_read_only', 'off', false)`,
    "function_not_allowed",
  ],
  ["current_setting", `SELECT current_setting('server_version')`, "function_not_allowed"],
  ["pg_read_file", `SELECT pg_read_file('/etc/passwd')`, "function_not_allowed"],
  ["pg_ls_dir", `SELECT pg_ls_dir('/')`, "function_not_allowed"],
  ["dblink", `SELECT dblink('host=evil', 'select 1')`, "function_not_allowed"],
  [
    "query_to_xml",
    `SELECT query_to_xml('select * from pg_shadow', true, true, '')`,
    "function_not_allowed",
  ],
  ["lo_import", `SELECT lo_import('/etc/passwd')`, "function_not_allowed"],
  ["lo_export", `SELECT lo_export(1, '/tmp/x')`, "function_not_allowed"],
  ["lo_get", `SELECT lo_get(1)`, "function_not_allowed"],
  ["lo_from_bytea", `SELECT lo_from_bytea(0, 'x')`, "function_not_allowed"],
  ["pg_terminate_backend", `SELECT pg_terminate_backend(1)`, "function_not_allowed"],
  ["version()", `SELECT version()`, "function_not_allowed"],
  ["current_database()", `SELECT current_database()`, "function_not_allowed"],
  ["generate_series DoS", `SELECT * FROM generate_series(1, 1000000000)`, "relation_not_allowed"],
  [
    "generate_series in select list",
    `SELECT generate_series(1, 1000000000)`,
    "function_not_allowed",
  ],
  ["current_user keyword", `SELECT current_user`, "function_not_allowed"],
  ["session_user keyword", `SELECT session_user`, "function_not_allowed"],
  ["unqualified table", `SELECT * FROM ${V}`, "relation_not_allowed"],
  ["public schema", `SELECT * FROM public.${V}`, "relation_not_allowed"],
  ["base table in public", `SELECT * FROM public.tickets`, "relation_not_allowed"],
  ["pg_catalog.pg_user", `SELECT * FROM pg_catalog.pg_user`, "relation_not_allowed"],
  ["unqualified pg_shadow", `SELECT * FROM pg_shadow`, "relation_not_allowed"],
  ["information_schema", `SELECT * FROM information_schema.tables`, "relation_not_allowed"],
  ["unknown analytics view", `SELECT * FROM analytics.secrets`, "relation_not_allowed"],
  [
    "UNION into pg_catalog",
    `SELECT id FROM analytics.${V} UNION SELECT usename FROM pg_catalog.pg_user`,
    "relation_not_allowed",
  ],
  [
    "UNION ALL into pg_catalog",
    `SELECT 1 UNION ALL SELECT oid FROM pg_catalog.pg_class`,
    "relation_not_allowed",
  ],
  [
    "subquery into pg_catalog",
    `SELECT (SELECT passwd FROM pg_shadow LIMIT 1) FROM analytics.${V}`,
    "relation_not_allowed",
  ],
  [
    "CTE into pg_catalog",
    `WITH c AS (SELECT * FROM pg_catalog.pg_roles) SELECT * FROM c`,
    "relation_not_allowed",
  ],
  [
    "EXISTS into pg_catalog",
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_user)`,
    "relation_not_allowed",
  ],
  [
    "JOIN to pg_catalog",
    `SELECT * FROM analytics.${V} a JOIN pg_catalog.pg_user u ON true`,
    "relation_not_allowed",
  ],
  [
    "lateral into pg_catalog",
    `SELECT * FROM analytics.${V} a, LATERAL (SELECT * FROM pg_catalog.pg_user) u`,
    "relation_not_allowed",
  ],
  [
    "CTE shadow order (earlier CTE sees real table)",
    `WITH a AS (SELECT * FROM pg_user), pg_user AS (SELECT 1) SELECT * FROM a`,
    "relation_not_allowed",
  ],
  [
    "recursive CTE into catalog",
    `WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT oid FROM pg_class) SELECT * FROM r`,
    "relation_not_allowed",
  ],
  ["quoted wrong-case schema", `SELECT * FROM "Analytics".${V}`, "relation_not_allowed"],
  ["quoted wrong-case table", `SELECT * FROM analytics."Accounts"`, "relation_not_allowed"],
  ["quoted upper table", `SELECT * FROM "ANALYTICS"."${V.toUpperCase()}"`, "relation_not_allowed"],
  ["quoted function name", `SELECT "PG_SLEEP"(5)`, "function_not_allowed"],
  ["quoted schema function", `SELECT "pg_catalog"."pg_sleep"(5)`, "schema_qualified_function"],
  [
    "string_agg over a join",
    `SELECT string_agg(t.body, ',') FROM analytics.tickets t, analytics.tickets u`,
    "function_not_allowed",
  ],
  [
    "array_agg over a join",
    `SELECT array_agg(t.body) FROM analytics.tickets t, analytics.tickets u`,
    "function_not_allowed",
  ],
  [
    "ARRAY(SELECT) over a join",
    `SELECT ARRAY(SELECT t.body FROM analytics.tickets t, analytics.tickets u)`,
    "unsupported_node",
  ],
  ["regclass cast", `SELECT 'pg_user'::regclass`, "type_not_allowed"],
  ["oid cast", `SELECT 1::oid`, "type_not_allowed"],
  ["qualified type cast", `SELECT 1::pg_catalog.int4`, "type_not_allowed"],
  ["double-quoted type", `SELECT 1::"int4"`, "type_not_allowed"],
  ["parameter placeholder", `SELECT * FROM analytics.${V} WHERE id = $1`, "unsupported_node"],
  ["dollar quoting", `SELECT $$ x; DROP TABLE t $$`, "any"],
  ["tagged dollar quoting", `SELECT $q$ x $q$ FROM analytics.${V}`, "any"],
  ["comment-hidden second statement", `SELECT 1 /* ; */; DROP TABLE x`, "multiple_statements"],
  ["unterminated string", `SELECT 'abc`, "parse_error"],
  ["backslash escape string", `SELECT E'\\'; DROP TABLE x; --'`, "any"],
  ["garbage", `)))((( not sql`, "parse_error"],
  ["empty", ``, "empty"],
  ["only whitespace", `   \n  `, "empty"],
  ["only a comment", `-- nothing`, "any"],
  ["NUL byte", `SELECT 1\0; DROP TABLE x`, "parse_error"],
  ["oversized", `SELECT ${"1+".repeat(MAX_SQL_LENGTH)}1`, "too_long"],
  ["deep subqueries", `${"SELECT * FROM (".repeat(60)}SELECT 1${") s".repeat(60)}`, "any"],
  ["qualified operator", `SELECT 1 OPERATOR(pg_catalog.+) 1`, "any"],
  ["COPY PROGRAM", `COPY (SELECT 1) TO PROGRAM 'id'`, "any"],
  ["CREATE FUNCTION", `CREATE FUNCTION f() RETURNS int AS 'select 1' LANGUAGE sql`, "not_select"],
  ["CREATE EXTENSION", `CREATE EXTENSION dblink`, "not_select"],
  ["EXPLAIN ANALYZE write", `EXPLAIN ANALYZE DELETE FROM analytics.${V}`, "any"],
  ["PREPARE", `PREPARE p AS SELECT 1`, "not_select"],
];

describe("guardSelect: attack corpus", () => {
  it("has at least 40 attacks", () => {
    expect(ATTACKS.length).toBeGreaterThanOrEqual(40);
  });
  it.each(ATTACKS)("rejects %s", (_label, sql, code) => {
    const r = guardSelect(sql);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason.length).toBeGreaterThan(0);
      if (code !== "any") expect(r.code).toBe(code);
    }
  });

  it("rejects every function that is not on the allowlist (sampled denylist-style names)", () => {
    const blocked = [
      "pg_sleep",
      "set_config",
      "current_setting",
      "pg_read_file",
      "dblink",
      "query_to_xml",
      "lo_import",
    ];
    for (const f of blocked) {
      expect(ALLOWED_FUNCTIONS as readonly string[]).not.toContain(f);
      expect(guardSelect(`SELECT ${f}('x')`).ok).toBe(false);
    }
  });

  it("rejects every relation outside ANALYTICS_VIEWS and every schema other than analytics", () => {
    for (const schema of ["public", "pg_catalog", "information_schema", "pg_temp", "analytics_x"]) {
      expect(guardSelect(`SELECT * FROM ${schema}.${V}`).ok).toBe(false);
    }
    expect(guardSelect(`SELECT * FROM analytics.${V}_hidden`).ok).toBe(false);
  });
});

describe("guardSelect: legitimate queries", () => {
  it("has at least 20 legitimate queries", () => {
    expect(LEGIT.length).toBeGreaterThanOrEqual(20);
  });
  it.each(LEGIT)("allows %s", (_label, sql) => {
    const r = guardSelect(sql);
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  });

  it("allows every allowlisted function name", () => {
    for (const f of ALLOWED_FUNCTIONS) {
      // Only checks the function gate; argument shapes are irrelevant to the guard.
      const r = guardSelect(`SELECT ${f}(1) FROM analytics.${V}`);
      if (!r.ok) expect(r.code, `${f}: ${r.reason}`).not.toBe("function_not_allowed");
    }
  });
});

describe("guardSelect: output", () => {
  it("wraps the re-serialized AST in an outer SELECT with LIMIT 201", () => {
    const r = guardSelect(`SELECT id FROM analytics.${V} LIMIT 100000`);
    expect(r).toMatchObject({ ok: true, relations: [V] });
    if (r.ok) {
      expect(r.sql).toMatch(/^SELECT \* FROM \(.+\) AS guarded LIMIT 201$/s);
    }
  });

  it("runs a comment-smuggled input without the comment", () => {
    const smuggled = `SELECT id /* ; DROP TABLE x; */ FROM analytics.${V} -- ; DELETE FROM x`;
    const r = guardSelect(smuggled);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sql).not.toContain("--");
      expect(r.sql).not.toContain("/*");
      expect(r.sql).not.toMatch(/DROP|DELETE/i);
    }
  });

  it("emits only the one outer statement, with no semicolon, for quoted semicolons too", () => {
    const r = guardSelect(`SELECT ';' AS s FROM analytics.${V}`);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sql.endsWith(";")).toBe(false);
  });

  it("normalizes parser-lenient input (unterminated comment, redundant parentheses)", () => {
    const a = guardSelect(`SELECT 1 /* never closed`);
    const b = guardSelect(`SELECT ${"(".repeat(30)}1${")".repeat(30)}`);
    for (const r of [a, b]) {
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.sql).not.toMatch(/never|\/\*/);
    }
  });

  it("never throws, whatever it is given", () => {
    for (const x of [null, undefined, 5, {}, [], "\u0000", "SELECT", "WITH"]) {
      expect(() => guardSelect(x as unknown as string)).not.toThrow();
      expect(guardSelect(x as unknown as string).ok).toBe(false);
    }
  });
});

describe("guardSelect: string growth", () => {
  // Doubling tree: 2^depth leaves from a handful of characters of SQL.
  const doubling = (depth: number): string =>
    depth === 0 ? "name" : `concat(${doubling(depth - 1)}, ${doubling(depth - 1)})`;
  /** Each CTE reads the one before it, so every step sits at the same nesting depth. */
  const chain = (n: number, step: (previous: string) => string): string =>
    `WITH c0 AS (SELECT name AS x FROM analytics.accounts)${Array.from(
      { length: n },
      (_, i) => `, c${i + 1} AS (SELECT ${step(`c${i}`)} AS x FROM c${i})`,
    ).join("")} SELECT x FROM c${n}`;
  const cases: [string, string][] = [
    ["nested concat doubling", `SELECT ${doubling(5)} FROM analytics.accounts`],
    ["long || chain", `SELECT ${Array(20).fill("name").join(" || ")} FROM analytics.accounts`],
    [
      "|| doubling through derived tables",
      `SELECT x FROM ${Array(12).fill("(SELECT x || x AS x FROM").join(" ")} (SELECT name AS x FROM analytics.accounts) d${") d".repeat(12)}`,
    ],
    [
      "overlay doubling through derived tables",
      `SELECT x FROM ${Array(12).fill("(SELECT overlay(x placing x from 1 for 0) AS x FROM").join(" ")} (SELECT name AS x FROM analytics.accounts) d${") d".repeat(12)}`,
    ],
    [
      "concatenation inside a recursive CTE",
      "WITH RECURSIVE r(x) AS (SELECT 'a' UNION ALL SELECT x || x FROM r) SELECT x FROM r",
    ],
    ["arrays built over a CTE chain", chain(12, () => "(ARRAY[x, x])::text")],
    ["rows built over a CTE chain", chain(12, () => "((x, x))::text")],
    ["one-element arrays over a CTE chain", chain(12, () => "(ARRAY[x])::text")],
    [
      "an array inside a recursive CTE",
      "WITH RECURSIVE r(x) AS (SELECT 'a' UNION ALL SELECT (ARRAY[x, x])::text FROM r) SELECT x FROM r",
    ],
  ];
  it.each(cases)("rejects %s", (_n, sql) => {
    const r = guardSelect(sql);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("string_growth");
  });
  it("rejects a whole row used as a value", () => {
    for (const step of [(p: string) => `${p}::text`, (p: string) => `(${p}.*)::text`]) {
      expect(guardSelect(chain(1, step))).toMatchObject({ ok: false, code: "unsupported_node" });
    }
    expect(guardSelect("SELECT a FROM analytics.accounts a").ok).toBe(false);
  });
  it("allows ordinary concatenation", () => {
    expect(
      guardSelect("SELECT name || ' (' || plan || ')' AS label FROM analytics.accounts").ok,
    ).toBe(true);
  });
});

describe("guardSelect: a qualified name must belong to its relation", () => {
  const fn = "row_to_json";
  const V2 = "analytics.accounts";
  it.each([
    ["the select list", `SELECT 1 AS ${fn}, t.${fn} FROM ${V2} t`],
    ["a joined subquery", `SELECT t.${fn} FROM ${V2} t, (SELECT 1 AS ${fn}) x`],
    ["a CTE", `WITH x AS (SELECT 1 AS ${fn}) SELECT t.${fn} FROM ${V2} t, x`],
    [
      "a recursive CTE column list",
      `WITH RECURSIVE x(${fn}) AS (SELECT 1 UNION ALL SELECT 2 FROM x) SELECT t.${fn} FROM ${V2} t, x`,
    ],
    [
      "a sibling that a plain subquery cannot see",
      `SELECT (SELECT y.v FROM (SELECT 1 AS ${fn}) x, (SELECT x.${fn} AS v) y) FROM ${V2} x`,
    ],
    [
      "a CTE named like the view",
      `WITH accounts AS (SELECT 1 AS ${fn}) SELECT ${V2}.${fn} FROM accounts`,
    ],
    ["a renamed column", `SELECT x.${fn} FROM (SELECT 1 AS ${fn}) x(n)`],
    ["a column of another view", `SELECT t.body FROM ${V2} t`],
    ["an unknown qualifier", `SELECT z.id FROM ${V2} t`],
  ])("rejects a name declared only by %s", (_label, sql) => {
    expect(guardSelect(sql)).toMatchObject({ ok: false, code: "function_not_allowed" });
  });
});

describe("guardSelect: identifier length", () => {
  const V2 = "analytics.accounts";
  const at63 = "a".repeat(63);
  const x = `${at63}x`;
  const y = `${at63}y`;
  const wide = "\u00e9".repeat(32); // 32 characters, 64 bytes
  it.each([
    [
      "a qualified name",
      `SELECT (SELECT ${x}.row_to_json FROM ${V2} ${y} LIMIT 1) FROM (SELECT 1 AS row_to_json) ${x}`,
    ],
    ["a whole row", `SELECT ${x}::text FROM ${V2} ${y}`],
    ["a table alias", `SELECT 1 FROM ${V2} ${x}`],
    ["a subquery alias", `SELECT 1 FROM (SELECT 1) ${x}`],
    ["a column alias", `SELECT id AS ${x} FROM ${V2}`],
    ["a CTE name", `WITH ${x} AS (SELECT 1) SELECT 1`],
    [
      "a recursive CTE",
      `WITH RECURSIVE r(${x}) AS (SELECT 1 UNION ALL SELECT 2 FROM r) SELECT 1 FROM r`,
    ],
    ["a column list", `SELECT 1 FROM (SELECT 1) s(${x})`],
    ["a column reference", `SELECT ${x} FROM ${V2}`],
    ["a qualifier", `SELECT ${x}.id FROM ${V2}`],
    ["a USING column", `SELECT 1 FROM ${V2} a JOIN ${V2} b USING (${x})`],
    ["a name over the limit in bytes only", `SELECT 1 FROM ${V2} "${wide}"`],
  ])("rejects a name that is too long: %s", (_label, sql) => {
    expect(guardSelect(sql)).toMatchObject({
      ok: false,
      code: "unsupported_node",
      reason: "names are limited to 63 bytes",
    });
  });

  it("allows a name of 63 bytes and a long string value", () => {
    const sql = `SELECT ${at63}.id FROM ${V2} ${at63} WHERE name = '${"b".repeat(200)}'`;
    expect(guardSelect(sql)).toMatchObject({ ok: true });
  });
});
