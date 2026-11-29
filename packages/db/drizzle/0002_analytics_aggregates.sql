-- Aggregate analytics views (docs/architecture.md section 5.2, T11). Read through the churn_ro role.
-- `mrr_after_cents` is the account's MRR after a movement. Accounts that pre-date the history
-- window carry an opening-balance `new` movement in the first window month (ADR-029), so consumers
-- treat the first month's `new_mrr_cents` as opening balance, not new business.
CREATE VIEW analytics.account_scores AS
  SELECT s.account_id, s.model_version_id, s.snapshot_date, s.p_churn, s.risk_band,
         s.contributions, s.mrr_cents, s.expected_loss_cents
  FROM public.account_scores s
  JOIN public.model_versions v ON v.id = s.model_version_id AND v.is_active;
--> statement-breakpoint
CREATE VIEW analytics.mrr_monthly AS
  WITH months AS (
    SELECT generate_series(min(month), max(month), interval '1 month')::date AS month
    FROM public.mrr_movements
  ),
  spans AS (
    SELECT account_id, month AS from_month, mrr_after_cents,
           lead(month) OVER (PARTITION BY account_id ORDER BY month, id) AS to_month
    FROM public.mrr_movements
  ),
  stock AS (
    SELECT m.month, a.segment, a.plan,
           sum(sp.mrr_after_cents)::bigint AS mrr_cents,
           (count(*) FILTER (WHERE sp.mrr_after_cents > 0))::bigint AS accounts
    FROM months m
    JOIN spans sp ON m.month >= sp.from_month AND (sp.to_month IS NULL OR m.month < sp.to_month)
    JOIN public.accounts a ON a.id = sp.account_id
    GROUP BY m.month, a.segment, a.plan
  ),
  flow AS (
    SELECT mv.month, a.segment, a.plan,
           coalesce(sum(mv.delta_cents) FILTER (WHERE mv.kind = 'new'), 0)::bigint AS new_mrr_cents,
           coalesce(sum(mv.delta_cents) FILTER (WHERE mv.kind = 'expansion'), 0)::bigint AS expansion_mrr_cents,
           coalesce(-sum(mv.delta_cents) FILTER (WHERE mv.kind = 'contraction'), 0)::bigint AS contraction_mrr_cents,
           coalesce(-sum(mv.delta_cents) FILTER (WHERE mv.kind = 'churn'), 0)::bigint AS churned_mrr_cents
    FROM public.mrr_movements mv
    JOIN public.accounts a ON a.id = mv.account_id
    GROUP BY mv.month, a.segment, a.plan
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
CREATE VIEW analytics.churn_monthly AS
  WITH months AS (
    SELECT generate_series(min(month), max(month), interval '1 month')::date AS month
    FROM public.mrr_movements
  ),
  spans AS (
    SELECT account_id, month AS from_month, mrr_after_cents,
           lead(month) OVER (PARTITION BY account_id ORDER BY month, id) AS to_month
    FROM public.mrr_movements
  ),
  at_start AS (
    SELECT m.month, a.segment, a.plan,
           (count(*) FILTER (WHERE sp.mrr_after_cents > 0))::bigint AS accounts_at_start
    FROM months m
    JOIN spans sp ON m.month > sp.from_month AND (sp.to_month IS NULL OR m.month <= sp.to_month)
    JOIN public.accounts a ON a.id = sp.account_id
    GROUP BY m.month, a.segment, a.plan
  ),
  lost AS (
    SELECT mv.month, a.segment, a.plan, count(DISTINCT mv.account_id)::bigint AS churned
    FROM public.mrr_movements mv
    JOIN public.accounts a ON a.id = mv.account_id
    WHERE mv.kind = 'churn'
    GROUP BY mv.month, a.segment, a.plan
  )
  SELECT s.month, s.segment, s.plan, s.accounts_at_start,
         coalesce(l.churned, 0)::bigint AS churned,
         coalesce(l.churned, 0)::float8 / nullif(s.accounts_at_start, 0) AS churn_rate
  FROM at_start s
  LEFT JOIN lost l ON l.month = s.month AND l.segment = s.segment AND l.plan = s.plan;
--> statement-breakpoint
GRANT SELECT ON analytics.account_scores, analytics.mrr_monthly, analytics.churn_monthly TO churn_ro;
