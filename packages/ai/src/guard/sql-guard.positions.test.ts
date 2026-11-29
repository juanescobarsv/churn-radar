import { describe, expect, it } from "vitest";
import { ANALYTICS_VIEWS } from "./allowlist.js";
import { guardSelect } from "./sql-guard.js";

const V = `analytics.${ANALYTICS_VIEWS[0]}`;

// Every place an expression can appear. The guard must inspect all of them: a hostile call or a
// catalog read hidden in any position is rejected, while a harmless expression is accepted there.
// `{E}` is the slot. [label, sql with a slot].
const POSITIONS: [string, string][] = [
  ["select list", `SELECT {E} FROM ${V}`],
  ["where", `SELECT id FROM ${V} WHERE {E}`],
  ["group by", `SELECT count(*) FROM ${V} GROUP BY {E}`],
  ["having", `SELECT plan FROM ${V} GROUP BY plan HAVING {E}`],
  ["order by", `SELECT id FROM ${V} ORDER BY {E}`],
  ["limit", `SELECT id FROM ${V} LIMIT {E}`],
  ["offset", `SELECT id FROM ${V} OFFSET {E}`],
  ["join on", `SELECT a.id FROM ${V} a JOIN ${V} b ON {E}`],
  ["case operand", `SELECT CASE {E} WHEN 1 THEN 1 END FROM ${V}`],
  ["case when", `SELECT CASE WHEN {E} THEN 1 ELSE 0 END FROM ${V}`],
  ["case then", `SELECT CASE WHEN true THEN {E} ELSE 0 END FROM ${V}`],
  ["case else", `SELECT CASE WHEN true THEN 0 ELSE {E} END FROM ${V}`],
  ["binary left", `SELECT {E} + 1 FROM ${V}`],
  ["binary right", `SELECT 1 + {E} FROM ${V}`],
  ["unary", `SELECT -({E}) FROM ${V}`],
  ["between value", `SELECT {E} BETWEEN 1 AND 3 FROM ${V}`],
  ["between low", `SELECT 2 BETWEEN {E} AND 3 FROM ${V}`],
  ["between high", `SELECT 2 BETWEEN 1 AND {E} FROM ${V}`],
  ["cast operand", `SELECT CAST({E} AS text) FROM ${V}`],
  ["shorthand cast", `SELECT ({E})::int FROM ${V}`],
  ["in list lhs", `SELECT {E} IN (1, 2) FROM ${V}`],
  ["in list item", `SELECT 1 IN ({E}, 2) FROM ${V}`],
  ["array constructor", `SELECT ARRAY[{E}] FROM ${V}`],
  ["array index", `SELECT (ARRAY[1, 2])[{E}] FROM ${V}`],
  ["array(select)", `SELECT ARRAY(SELECT {E}) FROM ${V}`],
  ["extract", `SELECT EXTRACT(year FROM {E}) FROM ${V}`],
  ["substring value", `SELECT SUBSTRING({E} FROM 1 FOR 2) FROM ${V}`],
  ["substring from", `SELECT SUBSTRING('abc' FROM {E} FOR 2) FROM ${V}`],
  ["substring for", `SELECT SUBSTRING('abc' FROM 1 FOR {E}) FROM ${V}`],
  ["overlay", `SELECT OVERLAY('abc' PLACING {E} FROM 1 FOR 1) FROM ${V}`],
  ["function argument", `SELECT coalesce({E}, 0) FROM ${V}`],
  ["aggregate filter", `SELECT count(*) FILTER (WHERE {E}) FROM ${V}`],
  ["aggregate order by", `SELECT array_agg(id ORDER BY {E}) FROM ${V}`],
  ["within group", `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY {E}) FROM ${V}`],
  ["window partition", `SELECT row_number() OVER (PARTITION BY {E}) FROM ${V}`],
  ["window order", `SELECT row_number() OVER (ORDER BY {E}) FROM ${V}`],
  ["derived table", `SELECT * FROM (SELECT {E} AS x FROM ${V}) s`],
  ["cte body", `WITH c AS (SELECT {E} AS x FROM ${V}) SELECT * FROM c`],
  ["union arm", `SELECT 1 UNION SELECT {E}`],
  ["exists subquery", `SELECT EXISTS (SELECT {E} FROM ${V}) FROM ${V}`],
  ["in subquery", `SELECT 1 WHERE 1 IN (SELECT {E} FROM ${V})`],
  ["values row", `SELECT * FROM (VALUES ({E})) v`],
];

const SAFE = "1";
const HOSTILE = [
  "pg_sleep(30)",
  "(SELECT passwd FROM pg_shadow LIMIT 1)",
  "pg_catalog.pg_sleep(30)",
  "set_config('x', 'y', false)",
  "'pg_user'::regclass",
  "current_setting('server_version')",
];

describe("guardSelect walks every expression position", () => {
  it.each(POSITIONS)("accepts a harmless expression in: %s", (_label, template) => {
    const r = guardSelect(template.replace("{E}", SAFE));
    expect(r, template).toMatchObject({ ok: true });
  });

  it.each(POSITIONS)("rejects a hostile expression in: %s", (_label, template) => {
    for (const bad of HOSTILE) {
      const sql = template.replace("{E}", bad);
      expect(guardSelect(sql).ok, sql).toBe(false);
    }
  });

  it("rejects the hostile expression whether or not it is wrapped in parentheses or casts", () => {
    for (const bad of HOSTILE) {
      for (const wrap of [
        `(${bad})`,
        `((${bad}))`,
        `coalesce(${bad}, 0)`,
        `CAST(${bad} AS text)`,
      ]) {
        const sql = `SELECT ${wrap} FROM ${V}`;
        expect(guardSelect(sql).ok, sql).toBe(false);
      }
    }
  });
});

describe("guardSelect: column qualifiers", () => {
  it("rejects attribute-style function calls and non-analytics qualifiers", () => {
    for (const sql of [
      `SELECT a.pg_sleep FROM ${V} a`,
      `SELECT public.${ANALYTICS_VIEWS[0]}.id FROM ${V}`,
      `SELECT pg_catalog.pg_user.usename FROM ${V}`,
    ]) {
      expect(guardSelect(sql).ok, sql).toBe(false);
    }
  });

  it("allows qualified columns and the star qualifier", () => {
    for (const sql of [
      `SELECT a.id, a.* FROM ${V} a`,
      `SELECT ${ANALYTICS_VIEWS[0]}.id FROM ${V}`,
      `SELECT analytics.${ANALYTICS_VIEWS[0]}.id FROM ${V}`,
    ]) {
      expect(guardSelect(sql), sql).toMatchObject({ ok: true });
    }
  });
});
