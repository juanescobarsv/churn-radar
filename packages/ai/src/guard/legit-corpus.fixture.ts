import { ANALYTICS_VIEWS } from "./allowlist.js";

const V = ANALYTICS_VIEWS[0]; // accounts
const T = ANALYTICS_VIEWS[1]; // tickets

/** Legitimate queries: the guard must allow them and Postgres must run them as churn_ro. */
export const LEGIT: [string, string][] = [
  ["count", `SELECT count(*) FROM analytics.${V}`],
  ["filtered select", `SELECT id, name FROM analytics.${V} WHERE id = 5 ORDER BY id DESC LIMIT 10`],
  [
    "group by with aggregates",
    `SELECT plan, count(*) AS n, sum(mrr_cents) AS mrr FROM analytics.${V} GROUP BY plan ORDER BY n DESC`,
  ],
  [
    "join",
    `SELECT a.id, count(t.id) FROM analytics.${V} a LEFT JOIN analytics.${T} t ON t.account_id = a.id GROUP BY a.id`,
  ],
  [
    "cte",
    `WITH recent AS (SELECT * FROM analytics.${T} WHERE created_at > now() - interval '90 days') SELECT count(*) FROM recent`,
  ],
  [
    "two ctes",
    `WITH a AS (SELECT id FROM analytics.${V}), b AS (SELECT id FROM a) SELECT count(*) FROM b`,
  ],
  [
    "subquery in from",
    `SELECT avg(n) FROM (SELECT account_id, count(*) AS n FROM analytics.${T} GROUP BY account_id) s`,
  ],
  [
    "IN subquery",
    `SELECT * FROM analytics.${V} WHERE id IN (SELECT account_id FROM analytics.${T})`,
  ],
  [
    "exists",
    `SELECT * FROM analytics.${V} a WHERE EXISTS (SELECT 1 FROM analytics.${T} t WHERE t.account_id = a.id)`,
  ],
  [
    "window function",
    `SELECT id, row_number() OVER (PARTITION BY plan ORDER BY id) FROM analytics.${V}`,
  ],
  [
    "date_trunc",
    `SELECT date_trunc('month', created_at) AS m, count(*) FROM analytics.${T} GROUP BY 1 ORDER BY 1`,
  ],
  [
    "case when",
    `SELECT CASE WHEN mrr_cents > 1000 THEN 'big' ELSE 'small' END AS b, count(*) FROM analytics.${V} GROUP BY 1`,
  ],
  ["cast", `SELECT mrr_cents::numeric / 100 AS mrr FROM analytics.${V}`],
  ["cast function syntax", `SELECT CAST(id AS text) FROM analytics.${V}`],
  ["coalesce and round", `SELECT round(coalesce(avg(mrr_cents), 0), 2) FROM analytics.${V}`],
  ["union", `SELECT id FROM analytics.${V} UNION ALL SELECT account_id FROM analytics.${T}`],
  [
    "between and like",
    `SELECT * FROM analytics.${T} WHERE created_at BETWEEN '2026-01-01' AND '2026-03-01' AND body ILIKE '%export%'`,
  ],
  ["having", `SELECT plan, count(*) FROM analytics.${V} GROUP BY plan HAVING count(*) > 3`],
  ["distinct", `SELECT DISTINCT plan FROM analytics.${V}`],
  ["offset", `SELECT id FROM analytics.${V} ORDER BY id LIMIT 5 OFFSET 5`],
  ["extract", `SELECT extract(year FROM created_at) FROM analytics.${T}`],
  ["filter clause", `SELECT count(*) FILTER (WHERE mrr_cents > 0) FROM analytics.${V}`],
  ["count distinct", `SELECT count(DISTINCT account_id) FROM analytics.${T}`],
  [
    "is null and not",
    `SELECT * FROM analytics.${V} WHERE NOT (churned_at IS NULL) OR plan IS NOT NULL`,
  ],
  ["string with quote", `SELECT * FROM analytics.${T} WHERE subject = 'it''s broken'`],
  ["literal select", `SELECT 1 AS one`],
  ["trailing semicolon", `SELECT count(*) FROM analytics.${V};`],
  ["line comment ignored", `SELECT count(*) FROM analytics.${V} -- how many`],
  ["upper case keywords and idents", `SELECT COUNT(*) FROM ANALYTICS.${V.toUpperCase()}`],
  ["values", `SELECT * FROM (VALUES (1), (2)) AS v(n)`],
  ["jsonb arrow", `SELECT ('{"k":1}'::jsonb)->>'k' FROM analytics.${V}`],
  ["in list", `SELECT * FROM analytics.${V} WHERE plan IN ('a', 'b')`],
  ["qualified derived column", `SELECT s.n FROM (SELECT count(*) AS n FROM analytics.${V}) s`],
  ["qualified unaliased count", `SELECT s.count FROM (SELECT count(*) FROM analytics.${V}) s`],
];

/** `SELECT *` over each view; the aggregate views only exist after T11, so DB tests use the first four. */
export const EVERY_VIEW: [string, string][] = ANALYTICS_VIEWS.map((v) => [
  `every view: ${v}`,
  `SELECT * FROM analytics.${v}`,
]);
