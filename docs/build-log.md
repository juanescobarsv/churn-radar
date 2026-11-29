# Build log

## 2026-11-28 Stage A: scaffold (/scaffold-project prds/02-churn-radar.md)

- Market scan: market-researcher wrote factory registry/market/2026-11-28.md (FDE / Applied AI; evidence weak, mostly search snippets, marked UNVERIFIED). Key result: TS 7 incompatible with typescript-eslint 8.74 (ADR-002).
- PRD: architect expanded the starter PRD into the full template, status ready, copied to docs/prd.md.
- Repo: pnpm + Turborepo monorepo (apps/web from create-next-app 16.4.6, packages/shared). Agents, build/enhance skills, GitHub templates, .mcp.json (Playwright MCP) copied from the factory.
- Env: .env.example committed; ANTHROPIC_API_KEY_DEMO injected; Neon project created (DATABASE_URL in .env, never printed).
- Vercel: project created, rootDirectory apps/web, protection all, env vars added, scaffold deployed; verify-private PASS (302 to Vercel login) on production and deployment URLs.
- Gates: typecheck, lint, unit tests (shared 7, web 5), build, Playwright smoke (1) and prettier all pass.
- Fix: install failed once because @neondatabase/serverless 1.2.2 is missing on the npm mirror; pinned ^1.2.1 (ADR-003).
- Models: orchestrator Opus; market-researcher and architect per .claude/agents.

## 2026-11-29 Stage B: build (/build-project)

### Phase 1 Plan

- architect wrote docs/architecture.md, docs/plan.md (20 tasks, 6 waves; ADR-012 explains exceeding 18) and ADR-011..028. Self-critique applied. No human gate.
- Orchestrator notes: local :5432 is taken by another project, so compose maps 5434; claude-cli is the live/eval provider (no API credits).

### Branch ledger

| Task | Branch | PR  | Status |
| ---- | ------ | --- | ------ |

### T01 design system and shell

- Copied Precision Console doc and tokens verbatim; Geist and Geist Mono via next/font/google (self-hosted at build); no-flash theme script; shell, 11 primitives, stub pages, CI baseline. Screenshots in docs/screenshots.
