# Churn Radar

Churn risk scoring, hybrid search over support tickets with citations, and Claude-written retention playbooks for a subscription business. All data is synthetic.

> Status: scaffold (Stage A). Features, demo and metrics land in Stage B. See `docs/prd.md`.

## Run locally

Requirements: Node 22 (`.nvmrc`), pnpm 12, Docker.

```bash
pnpm install
cp .env.example .env          # set DATABASE_URL, e.g. postgres://churn:churn@localhost:5432/churn
docker compose up -d db
pnpm build && pnpm --filter @churn/web start   # http://localhost:3000
```

Checks: `pnpm typecheck && pnpm lint && pnpm test && pnpm --filter @churn/web test:e2e`.
