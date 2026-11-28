# Decisions (ADR log)

## ADR-001 Monorepo: pnpm workspaces + Turborepo (2026-11-28)

PRD sets `repo_layout: monorepo`. `apps/web` (Next.js: UI, route handlers, server actions) + `packages/shared` (Zod contracts). No `apps/api`: route handlers cover the API surface. Eval runner, data generator and AI provider packages join as `packages/*` when the plan needs them.

## ADR-002 TypeScript pinned to 5.9.3, not 7.0 (2026-11-28)

TypeScript 7.0.2 is npm `latest`, but typescript-eslint 8.74 declares peer `>=4.8.4 <6.1.0` (registry/market/2026-11-28.md) and Next typegen with TS 7 is unverified. Pin 5.9.3 workspace-wide, matching pr-review-copilot's proven toolchain; revisit when typescript-eslint supports 7.

## ADR-003 Versions: latest stable at scaffold time (2026-11-28)

Next 16.4.6, React 19.3, Tailwind 4.3, Zod 4.6, Drizzle ORM 0.45.4 / kit 0.31, Vitest 5.1, Playwright 1.65, Turbo 2.11, pnpm 12.23. Planned: recharts 3.11, @faker-js/faker 10.6, pgvector 0.3, @huggingface/transformers 4.3. `@neondatabase/serverless` is ^1.2.1 because the configured npm mirror does not have 1.2.2 yet. ESLint stays on 9 (eslint-config-next 16.4.6 default). Source: registry/market/2026-11-28.md.

## ADR-004 Node 22 LTS (2026-11-28)

`.nvmrc` = 22, matching the dev machine and pr-review-copilot. Node 24/26 are LTS too; bump together with the Vercel runtime.

## ADR-005 Subscription-only AI: provider abstraction with replay default (2026-11-28)

No Anthropic API credits (factory policy). AI calls go through a provider interface: `claude-cli` (headless `claude -p --model haiku|sonnet`, local and evals), `api` (Anthropic SDK, wired but optional) and `replay` (recorded responses, the default on the protected Vercel deployment, since serverless cannot use the subscription). `AI_PROVIDER` selects it.

## ADR-006 Local embeddings, no paid embedding API (2026-11-28)

Anthropic has no embeddings API and credits are off the table. Embeddings come from `@huggingface/transformers` with `Xenova/all-MiniLM-L6-v2` (384 dims) behind an `EmbeddingProvider` interface, precomputed at seed time into `vector(384)`; tests use a deterministic fake provider. Running the model inside a Vercel function is unverified, so the deployed demo uses precomputed query embeddings for its scripted questions.

## ADR-007 Budget guard in Postgres, no Upstash (2026-11-28)

The demo is private behind Vercel Deployment Protection, so per-IP rate limiting adds little. A `daily_budget` counter table plus `DAILY_BUDGET_USD` (default 2) is checked before each paid model call.

## ADR-008 Project `.claude/` carries agents and build/enhance skills only (2026-11-28)

Agents and the `build-project` / `enhance-project` skills are copied from the factory. No project `.claude/settings.json` (it triggers a trust prompt that blocks the headless handoff); permissions live in global settings.

## ADR-009 Vercel: root `apps/web`, protection on all deployments (2026-11-28)

Vercel project `churn-radar` with `rootDirectory: apps/web` and `ssoProtection.deploymentType: all`. Env vars `DATABASE_URL` (sensitive), `AI_PROVIDER=replay`, `DAILY_BUDGET_USD=2` for production and preview. `DATABASE_URL_READONLY` is added once the read-only role migration exists.

## ADR-010 PRD assumptions accepted at scaffold, two overruled (2026-11-28)

PRD assumptions A1-A7 stand except: A5 (architect proposed TypeScript 6.0.x) is replaced by ADR-002's 5.9.3 pin, and A7 keeps OpenTelemetry spans for AI calls in must-scope per the factory default stack (OpenAPI stays nice-to-have because the UI uses server actions). No app-level auth (A1) is a deliberate default-stack deviation: Vercel Deployment Protection is the gate for a private, single-viewer demo.
