-- Monthly views by the plan an account had in that month (ADR-047). Before, both views grouped by
-- `accounts.plan`, the plan of today, so every upgrade moved the account's whole history to its new
-- plan. `plans` holds the plan at the end of each month in which it changed.
--   mrr_monthly: plan at the end of the month. An upgrade moves MRR between plans without a movement
--     row for the old plan, so stock and flows reconcile across plans, not within one.
--   churn_monthly: plan at the start of the month, for the denominator and for the accounts that left.
--     It has no row for the first month of the history, which has no month before it.
-- Column names and types are unchanged, so the grants of 0002 stay in place.
CREATE OR REPLACE VIEW analytics.mrr_monthly AS
  WITH months AS (
    SELECT generate_series(min(month), max(month), interval '1 month')::date AS month
    FROM public.mrr_movements
  ),
  spans AS (
    SELECT account_id, month AS from_month, mrr_after_cents,
           lead(month) OVER (PARTITION BY account_id ORDER BY month, id) AS to_month
    FROM public.mrr_movements
  ),
  plans AS (
    SELECT account_id, plan, from_month,
           lead(from_month) OVER (PARTITION BY account_id ORDER BY from_month) AS to_month
    FROM (
      SELECT DISTINCT ON (account_id, date_trunc('month', started_at))
             account_id, plan, date_trunc('month', started_at)::date AS from_month
      FROM public.subscriptions
      ORDER BY account_id, date_trunc('month', started_at), started_at DESC, id DESC
    ) last_in_month
  ),
  stock AS (
    SELECT m.month, a.segment, coalesce(p.plan, a.plan) AS plan,
           sum(sp.mrr_after_cents)::bigint AS mrr_cents,
           (count(*) FILTER (WHERE sp.mrr_after_cents > 0))::bigint AS accounts
    FROM months m
    JOIN spans sp ON m.month >= sp.from_month AND (sp.to_month IS NULL OR m.month < sp.to_month)
    JOIN public.accounts a ON a.id = sp.account_id
    LEFT JOIN plans p ON p.account_id = sp.account_id
      AND m.month >= p.from_month AND (p.to_month IS NULL OR m.month < p.to_month)
    GROUP BY 1, 2, 3
  ),
  flow AS (
    SELECT mv.month, a.segment, coalesce(p.plan, a.plan) AS plan,
           coalesce(sum(mv.delta_cents) FILTER (WHERE mv.kind = 'new'), 0)::bigint AS new_mrr_cents,
           coalesce(sum(mv.delta_cents) FILTER (WHERE mv.kind = 'expansion'), 0)::bigint AS expansion_mrr_cents,
           coalesce(-sum(mv.delta_cents) FILTER (WHERE mv.kind = 'contraction'), 0)::bigint AS contraction_mrr_cents,
           coalesce(-sum(mv.delta_cents) FILTER (WHERE mv.kind = 'churn'), 0)::bigint AS churned_mrr_cents
    FROM public.mrr_movements mv
    JOIN public.accounts a ON a.id = mv.account_id
    LEFT JOIN plans p ON p.account_id = mv.account_id
      AND mv.month >= p.from_month AND (p.to_month IS NULL OR mv.month < p.to_month)
    GROUP BY 1, 2, 3
  )
  SELECT s.month, s.segment, s.plan, s.mrr_cents,
         coalesce(f.new_mrr_cents, 0)::bigint AS new_mrr_cents,
         coalesce(f.expansion_mrr_cents, 0)::bigint AS expansion_mrr_cents,
         coalesce(f.contraction_mrr_cents, 0)::bigint AS contraction_mrr_cents,
         coalesce(f.churned_mrr_cents, 0)::bigint AS churned_mrr_cents,
         s.accounts
  FROM stock s
  LEFT JOIN flow f ON f.month = s.month AND f.segment = s.segment AND f.plan = s.plan;
--> statement-breakpoint
CREATE OR REPLACE VIEW analytics.churn_monthly AS
  WITH months AS (
    SELECT generate_series(min(month), max(month), interval '1 month')::date AS month
    FROM public.mrr_movements
  ),
  spans AS (
    SELECT account_id, month AS from_month, mrr_after_cents,
           lead(month) OVER (PARTITION BY account_id ORDER BY month, id) AS to_month
    FROM public.mrr_movements
  ),
  plans AS (
    SELECT account_id, plan, from_month,
           lead(from_month) OVER (PARTITION BY account_id ORDER BY from_month) AS to_month
    FROM (
      SELECT DISTINCT ON (account_id, date_trunc('month', started_at))
             account_id, plan, date_trunc('month', started_at)::date AS from_month
      FROM public.subscriptions
      ORDER BY account_id, date_trunc('month', started_at), started_at DESC, id DESC
    ) last_in_month
  ),
  at_start AS (
    SELECT m.month, a.segment, coalesce(p.plan, a.plan) AS plan,
           (count(*) FILTER (WHERE sp.mrr_after_cents > 0))::bigint AS accounts_at_start
    FROM months m
    JOIN spans sp ON m.month > sp.from_month AND (sp.to_month IS NULL OR m.month <= sp.to_month)
    JOIN public.accounts a ON a.id = sp.account_id
    LEFT JOIN plans p ON p.account_id = sp.account_id
      AND m.month > p.from_month AND (p.to_month IS NULL OR m.month <= p.to_month)
    GROUP BY 1, 2, 3
  ),
  lost AS (
    SELECT mv.month, a.segment, coalesce(p.plan, a.plan) AS plan,
           count(DISTINCT mv.account_id)::bigint AS churned
    FROM public.mrr_movements mv
    JOIN public.accounts a ON a.id = mv.account_id
    LEFT JOIN plans p ON p.account_id = mv.account_id
      AND mv.month > p.from_month AND (p.to_month IS NULL OR mv.month <= p.to_month)
    WHERE mv.kind = 'churn'
    GROUP BY 1, 2, 3
  )
  SELECT s.month, s.segment, s.plan, s.accounts_at_start,
         coalesce(l.churned, 0)::bigint AS churned,
         coalesce(l.churned, 0)::float8 / nullif(s.accounts_at_start, 0) AS churn_rate
  FROM at_start s
  LEFT JOIN lost l ON l.month = s.month AND l.segment = s.segment AND l.plan = s.plan;
