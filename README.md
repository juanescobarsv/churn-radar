# Churn Radar

Churn risk scoring, hybrid search over support tickets with citations, and Claude-written retention playbooks for a subscription business. All data is synthetic.

> Status: scaffold (Stage A). Features, demo and metrics land in Stage B. See `docs/prd.md`.

## Run locally

Requirements: Node 22 (`.nvmrc`), pnpm 12, Docker.

```bash
pnpm install
cp .env.example .env     # local defaults already point at Docker on host port 5434
pnpm db:up               # Postgres + pgvector (CHURN_DB_PORT, default 5434)
pnpm db:setup            # migrate, then seed (lands in T03 and T09)
pnpm build && pnpm start # http://localhost:3000
```

The one `.env` at the repo root is read by `next dev`, `next build`, `next start` and every script (`apps/web/src/lib/root-env.ts`). Host port 5432 and 5433 are left alone for other projects; set `CHURN_DB_PORT` to move this one.

Checks: `pnpm typecheck && pnpm lint && pnpm test && pnpm --filter @churn/web test:e2e`.

## Evals

Scores, the retrieval ablation and red-team results are in [`docs/evals.md`](docs/evals.md) (badge data in `docs/badges/`). The data is synthetic, so the scores measure how well the system recovers planted signals, not real-world performance. `pnpm evals:ci` is the deterministic gate CI runs; `AI_PROVIDER=claude-cli pnpm evals` runs the judged suites locally on the subscription.
