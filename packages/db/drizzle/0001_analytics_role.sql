-- Read-only analytics surface and the churn_ro role (docs/architecture.md section 5).
-- The role is created WITHOUT a password: `pnpm db:migrate` sets it afterwards from the read-only
-- URL (packages/db/src/role.ts), so no credential is ever committed.
CREATE SCHEMA IF NOT EXISTS analytics;
--> statement-breakpoint
CREATE VIEW analytics.accounts AS
  SELECT id, name, segment, plan, industry, region, seats, mrr_cents, signup_date, churned_at, csm
  FROM public.accounts;
--> statement-breakpoint
CREATE VIEW analytics.tickets AS
  SELECT id, account_id, created_at, channel, priority, status, subject, body, tsv, embedding
  FROM public.tickets;
--> statement-breakpoint
CREATE VIEW analytics.usage_weekly AS
  SELECT account_id, week_start, active_users, sessions, key_actions, exports
  FROM public.usage_weekly;
--> statement-breakpoint
CREATE VIEW analytics.payments AS
  SELECT id, account_id, due_date, amount_cents, status, attempts
  FROM public.payments;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'churn_ro') THEN
    CREATE ROLE churn_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;
--> statement-breakpoint
-- A pre-existing churn_ro (for example a Neon console role) must not carry extra power.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'churn_ro'
      AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = 'churn_ro'
  ) THEN
    RAISE EXCEPTION 'churn_ro has unsafe attributes or role memberships; fix or drop the role first';
  END IF;
END
$$;
--> statement-breakpoint
ALTER ROLE churn_ro SET default_transaction_read_only = on;
--> statement-breakpoint
ALTER ROLE churn_ro SET statement_timeout = '2s';
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM churn_ro;
--> statement-breakpoint
DO $$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM churn_ro', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO churn_ro', current_database());
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA analytics TO churn_ro;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO churn_ro;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO churn_ro;
