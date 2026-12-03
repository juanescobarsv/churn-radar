# Pull request history

This repository was rebuilt from a cleaned copy of its Git history. The original pull request pages live in a private archive, so this file keeps the written trail: one entry per merged pull request, in order, with the stated reason for the change.

Merged pull requests: 35. Dependabot updates are left out.

## #1 docs: Stage B architecture and plan (2026-11-29)

Architecture, 20-task plan, ADR-011..028.

## #2 feat: design system, app shell and UI primitives (T01) (2026-11-29)

Precision Console design system (docs/design.md and tokens.css copied verbatim from the factory), Geist and Geist Mono via next/font/google (self-hosted at build), no-flash light/dark theme, app shell (208px sidebar with kbd hints and working g-then-letter shortcuts, top bar below md, breadcrumb, Synthetic data and...

## #3 feat: workspace packages, env validation, docker port and pipeline wiring (T02) (2026-11-29)

Freezes the shared plumbing before fan-out: new packages `@churn/db`, `@churn/ai`, `@churn/data` (scaffolds), Zod-validated server env, Docker on host port 5434, root scripts, turbo env, CI with a pgvector service, Vercel build command. - [x] install/typecheck/lint/test/build green with 3 new packages; `shared <- db...

## #4 feat(db): schema, migrations, churn_ro role, clients and test helpers (T03) (2026-11-29)

Full data model (architecture 5.1), migrations, analytics views, the `churn_ro` role, pool factories, `@churn/shared/domain`, and `@churn/db/testing` helpers. No new dependencies. - [x] `pnpm db:migrate`: vector extension, all base tables, generated `tsv` + GIN index, `analytics` schema with 4 pass-through views,...

## #5 feat(ai): embeddings and hybrid retrieval (T08) (2026-11-29)

- `packages/ai/src/embeddings/**`: `EmbeddingProvider` (`fake` deterministic sha256 vectors, `local` Xenova/all-MiniLM-L6-v2 via dynamic import, `precomputed` lookup in `query_embeddings`, null on miss), `encodeInt8`/`decodeInt8`, `normalizeQueryText`/`queryHash`. - `packages/ai/src/retrieval/**`: pure `rrfFuse`...

## #6 feat(data): features, churn models and metrics (T05) (2026-11-29)

Pure-TS point-in-time features, three churn models and metrics under `packages/data/src/model/`. No shared files touched, no dependencies added. Modules (import via `@churn/data/model/<name>`): `features` (`buildSnapshots`, `splitSnapshots`, `FEATURE_NAMES`, `dayNum`, `addDays`), `tagger` (`tagTicket`), `models`...

## #7 feat(ai): LLM core: contract, fake, replay, recorder, structured output (T06) (2026-11-29)

Provider contract (arch 6.1), typed LlmError, replay key (ADR-017), replay provider with typed miss and <=24-chunk streaming, fake provider, recorder wrapper plus `pnpm record --target <name>`, `completeStructured`, and a `createProvider`/`registerProvider` registry that T10 extends. - [x]...

## #8 feat(data): generator core, accounts, billing, usage, planted signals (T04) (2026-11-29)

Pure seeded generator for everything except tickets: `generateCore({ seed, referenceDate, accountCount?, months? })` returns accounts, subscriptions, MRR movements, payments, weekly usage, account_truth and per-account ticket-theme flags (`accountFlags`, for T09). Files only under `packages/data/src/generator/**`. No...

## #9 feat(ai): guardrails - SQL guard, read-only executor, query log, untrusted wrapper, citation validator (T07) (2026-11-29)

All deterministic safety controls from T07, in `packages/ai/src/guard/**` and `packages/shared/src/citations.ts`. No dependency or shared-file changes (`pgsql-ast-parser` was already in `packages/ai/package.json` from T02). - `guardSelect(sql)`: AST allowlist on pgsql-ast-parser, fail closed on parse errors, unknown...

## #10 feat(ai): live providers and call accounting (T10) (2026-11-29)

- `claude-cli` provider: `spawn` (shell false), neutral temp cwd, prompt on stdin, pure `buildClaudeArgs()` (ADR-016), Anthropic credentials stripped from child env, 60 s timeout kill, typed errors `cli_missing` / `cli_timeout` / `cli_exit` / `invalid_output`. - `anthropic-api` provider: SDK wrapper, cache_control on...

## #11 feat(data): ticket generator and seed pipeline (T09) (2026-11-29)

Ticket generator (committed template and paraphrase banks, no model call), the `pnpm embed` int8 cache, and `pnpm db:seed` end to end (generate, tag, features, train, score, write in one transaction). - `packages/data/src/tickets/**`: banks (keyword, keywordless, exact error codes for export bug), 16 poisoned tickets...

## #12 feat(ai): generation features: rerank, ticket Q&A, playbooks (T12) (2026-11-29)

Rerank (fast tier), ticket Q&A (smart tier), playbooks (account and segment) and `getAccountEvidence`, plus the `Playbook` Zod schema in `@churn/shared/playbook`. Prompts are versioned in `PROMPT_VERSIONS`; every ticket goes through `wrapUntrusted` and each system prompt states that data blocks are data. Markup and...

## #13 feat(web): AI UI kit, ticket page, evals page (T13) (2026-11-29)

- `SafeMarkdown`: runs `validateCitations` first, then links validated `T-01234` ids to `/tickets/1234`, then renders with react-markdown (raw HTML skipped, images dropped, relative links only). No new dependency (react-markdown was already present; rehype-sanitize not needed because raw HTML is never parsed). -...

## #14 feat(ai): analytics views and typed tools (T11) (2026-11-29)

Adds analytics.account_scores, mrr_monthly, churn_monthly (migration 0002), the seven typed tools with Zod schemas in @churn/shared/tools, dispatchTool (validate, runReadonly, query_log, typed errors), toolCatalog, and mrrAtRisk/expectedSavedRevenue in @churn/shared/business. Closes follow-up (a): the SQL guard now...

## #15 feat(web): exec dashboard (T15) (2026-11-29)

Exec dashboard at `/` (PRD flow 1): KPI tiles from the T11 tools, outreach controls bound to `?k=`/`?save=` (Zod, clamped), three lazy Recharts islands with table alternatives, top at-risk table, empty state naming `pnpm db:setup`. - [x] KPI tiles use `get_kpis` output directly; saved revenue uses...

## #16 feat(ai): ask loop, curated set and recorded fixtures (T14) (2026-11-29)

- `runAsk` (packages/ai/src/ask): ADR-015 tool loop, StreamEvent schema in `@churn/shared/stream`. - Curated set (10 ask questions incl. injection, refusal, poisoned-ticket retrieval; top 10 at-risk accounts; 3 segments) and record targets `ask|evidence|playbook`. - Fixtures recorded with `claude-cli` (subscription,...

## #17 feat(web): ask-your-data UI (T17) (2026-11-29)

Ask-your-data UI (PRD flow 3): curated chips, length-capped input (500), streamed tool-call waterfall with args, rows, ms, verdict and executed SQL, answer through SafeMarkdown (citations validated by runAsk before sanitizing), query log panel (refused/rejected with icon and label), replay-miss notice with curated...

## #18 feat(web): account and segment pages with playbooks (T16) (2026-11-29)

Account page (header, risk dial, top 5 signed contributions, retrieval-only evidence with vector/full-text badges, explicit "Summarize evidence" and "Generate playbook"), `/segments/[key]` (KPIs, top accounts, segment playbook), and `POST /api/playbook` (Zod body, same-origin check, 45s deadline, client aborts at 50s,...

## #19 test: core-logic coverage gates (T19) (2026-11-29)

Raises and gates core-logic coverage (docs/plan.md T19). Only new `*.test.ts` files plus coverage thresholds in the four packages' vitest configs. No source changes. - shared: citation validator properties (never emits a disallowed id, idempotent, fold), tool registry and schemas. - ai: RRF invariants, SQL guard...

## #20 feat(evals): datasets, runner and real scores (T18) (2026-11-29)

Adds `packages/evals`: versioned dataset v1, the deterministic CI gate (`pnpm evals:ci`, Vitest), the judged suites (`pnpm evals`, claude-cli on the subscription, bucket `eval`, no API key), and the report (`pnpm evals:report` writes `docs/evals.md`, `latest.json` and `docs/badges`). All suites ran; none is marked not...

## #21 feat: harden - budget guard, states, a11y, OG, Lighthouse (T20) (2026-11-29)

Hardening: Postgres budget guard, usage indicator, error/empty/loading states, a11y, OG image, titles, OTel, screenshots, plus carried-forward follow-ups. Deviation: `getReferenceDate()` lives in `server/db.ts` (not ai.ts) to keep model code out of the dashboard bundle. ADR-032 added. `turbo.json` already listed...

## #22 docs: README, case study, architecture diagram (T21-docs) (2026-11-29)

Final docs: README, case study, demo script. Private project; no build-log edits. Metrics from docs/evals.md and docs/build-log.md only.

## #23 docs: README and discoverability polish (v1.0.1) (2026-11-30)

Docs and assets only, no behaviour change. README to factory template (At a glance, GIF, inline Mermaid, key decisions), pnpm demo, demo GIF and 60 s walkthrough, LICENSE, SECURITY.md, dependabot, llms.txt, package.json metadata, operating protocol sync. Verified in a clean clone: pnpm demo serves, e2e 56 passed.

## #26 docs(plan): v2 closed-loop actions plan (2026-11-30)

Plan the v1.1.0 action layer and domain-logic work.

## #27 feat(actions): foundation - schema, policy, providers, service (T22) (2026-11-30)

Foundation for closed-loop actions (docs/plan-v2.md T22): the model proposes, a human approves, fake providers execute, everything is logged.

## #28 feat(actions): agent proposal tools (T23) (2026-11-30)

Let the agent propose retention actions as typed, validated drafts that the T22 service checks and stores. The model never writes anything itself.

## #29 feat(web): approval queue UI and action API (T24) (2026-11-30)

Give a human a place to review, edit, approve or reject agent-proposed actions (T24, plan-v2).

## #30 test(e2e): approve, reject and policy flows for actions (T25) (2026-11-30)

Prove the closed-loop actions flows end to end and replace T24's stub drafts with the T23 model source (T25, plan-v2).

## #31 feat(evals): action draft quality, policy and injection suites (T26) (2026-11-30)

Goal: measure the T23 proposal tools (email, discount, alert) the way v1 measures ask and playbooks: labelled synthetic datasets, a CI-gated deterministic policy suite, and a judged claude-cli run with 95% intervals.

## #32 docs: closed-loop actions README, case study, domain logic (v1.1.0) (2026-11-30)

Document the v1.1.0 closed-loop action layer (T22 to T26) and ground the domain reasoning in the code.

## #33 fix(ci): format two files and make the action-policy eval independent of existing rows (2026-12-01)

Make `verify` green on main. Two files failed `prettier --check`, and once that was fixed, `pnpm evals:ci` failed with `20 proposals exist today, more than the case's 19`. The action-policy suite had never run in CI, only on a near-empty database.

## #34 feat(web): public demo read-only guard and abuse limits (PR1/3) (2026-12-02)

Make the deployed demo read-only and abusable only within limits: one switch, enforced centrally (ADR-038). PR 1 of 3.

## #35 feat(web): public demo isolation, no outbound calls, no writes (PR2/3) (2026-12-02)

With PUBLIC_DEMO=1 the deployment must make no outbound call and write nothing, serving recorded answers only (ADR-038, ADR-039).

## #36 feat(web): public demo banner, read-only UI, e2e and runbook (PR3/3) (2026-12-02)

Finish PUBLIC_DEMO mode: make the read-only state visible, disable mutation UI, prove it end to end, and document the owner steps.

## #37 docs: log public demo mode completion (2026-12-02)

Why: record the completed public demo mode series (#34 #35 #36) in the build log. What changed: one build-log entry.
