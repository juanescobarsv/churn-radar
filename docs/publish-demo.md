# Publishing the public demo (owner runbook)

The repository is public and the demo is live at https://churn-radar-sigma.vercel.app. This runbook lists the commands for setting it up or repeating the setup. All data is synthetic.

Design: ADR-038 (proxy guard) and ADR-039 (isolation). "No writes" has one exception: the `demo_rate_limit` counter table, written through the `churn_rl` role.

## 1. Database (Neon)

Apply migrations with the owner URL first. 0004 creates `demo_rate_limit`; apply 0003 too if the deployed database lacks it.

```sh
DATABASE_URL='<owner url>' DATABASE_URL_READONLY='<churn_ro url>' pnpm db:migrate
```

Then run this as the owner (replace the placeholders; generate passwords yourself, never commit them):

```sql
CREATE ROLE churn_demo LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '<demo password>';
ALTER ROLE churn_demo SET default_transaction_read_only = on;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM churn_demo;
GRANT USAGE ON SCHEMA public, analytics TO churn_demo;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO churn_demo;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO churn_demo;
REVOKE ALL ON demo_rate_limit FROM churn_demo;

CREATE ROLE churn_rl LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '<limiter password>';
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM churn_rl;
GRANT USAGE ON SCHEMA public TO churn_rl;
GRANT SELECT, INSERT, UPDATE, DELETE ON demo_rate_limit TO churn_rl;
```

Check as the owner: `SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee IN ('churn_demo','churn_rl') ORDER BY 1,2,3;` must show only SELECT for `churn_demo` and the four privileges on `demo_rate_limit` for `churn_rl`.

Use the DIRECT (non-pooler) host in `DATABASE_URL`. The role-level `default_transaction_read_only` setting also holds on the pooler, and the app sets a read-only session itself (ADR-039); the direct host removes the dependence on either.

Fill the approval queue (optional). The demo cannot propose or decide, so `/actions` is empty until this has run once. It files the recorded drafts of accounts 225 and 1446 through the real policy and service, then approves, rejects or leaves them as `human:demo-script`. A rerun changes nothing.

```sh
SEED_ALLOW_REMOTE=1 DATABASE_URL='<owner url>' DATABASE_URL_READONLY='<churn_ro url>' pnpm demo:actions
```

After a release that adds recorded queries (`packages/data/embeddings/queries.recorded.json`), reseed so `query_embeddings` has them. Until then account evidence falls back to the general query and a recorded Ask search with a new query is labelled "Full text only". The seed replaces the dataset tables in one transaction; once actions exist it only refreshes the query embeddings.

```sh
SEED_ALLOW_REMOTE=1 EMBEDDINGS_FROZEN=1 DATABASE_URL='<owner url>' DATABASE_URL_READONLY='<churn_ro url>' pnpm db:seed
```

## 2. Vercel environment (Production)

Each command prompts for the value.

```sh
vercel env add PUBLIC_DEMO production                # 1
vercel env add DATABASE_URL production               # churn_demo, direct host
vercel env add DATABASE_URL_READONLY production      # churn_ro
vercel env add DATABASE_URL_RATELIMIT production     # churn_rl
vercel env add AI_PROVIDER production                # replay
vercel env add EMBEDDING_PROVIDER production         # precomputed
```

Do not set `ANTHROPIC_API_KEY_DEMO` or `OTEL_EXPORTER_OTLP_ENDPOINT`. The per-IP limit reads `x-forwarded-for`, which is only trustworthy behind Vercel's edge; do not run the demo mode behind another proxy.

## 3. Visibility and protection (done)

The repository and the deployment are public (Deployment Protection is off). To re-check the demo guard, run these against the deployment URL:

```sh
URL=https://<deployment>
curl -s -o /dev/null -w '%{http_code}\n' -X POST $URL/api/actions/propose -H 'content-type: application/json' -d '{"accountId":1}'      # 403
curl -s -X POST $URL/api/actions/1/approve                                                                                               # {"error":"demo_read_only"}
curl -s -o /dev/null -w '%{http_code}\n' -X POST $URL/api/ask -H 'content-type: application/json' -d "{\"question\":\"$(head -c 9000 /dev/zero | tr '\0' x)\"}"   # 413
curl -s -X POST $URL/api/ask -H 'content-type: application/json' -d '{"question":"What is the airspeed of an unladen swallow?"}'          # replay_miss event
curl -s $URL/ | grep -c 'data-testid="demo-banner"'                                                                                      # 1
```

Pre-flip checklist:

- [ ] Migrations 0003 and 0004 applied; `churn_demo` and `churn_rl` created and the grant query matches section 1.
- [ ] Environment set as in section 2; no Anthropic key, no OTEL endpoint.
- [ ] The five curl checks above return the commented results.
- [ ] The rate limit returns 429 after 20 asks in a minute from one IP.
- [ ] A write as `churn_demo` fails: `psql '<churn_demo url>' -c "INSERT INTO actions DEFAULT VALUES"` returns a read-only or permission error.
- [ ] The README still says the data is synthetic.

## Notes

- `vercel env add` fails when the variable already exists for Production. Run `vercel env rm NAME production` first.
- The grants cover the tables that exist today. Re-run the `GRANT SELECT` statements after every future migration.
