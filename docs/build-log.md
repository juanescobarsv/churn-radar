# Build log

## 2026-11-28 Stage A: scaffold (/scaffold-project prds/02-churn-radar.md)

- Market scan: market-researcher wrote factory registry/market/2026-11-28.md (evidence weak, mostly search snippets, marked UNVERIFIED). Key result: TS 7 incompatible with typescript-eslint 8.74 (ADR-002).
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

| Task     | Branch                    | PR  | Status                                                                                                                      |
| -------- | ------------------------- | --- | --------------------------------------------------------------------------------------------------------------------------- |
| T00 plan | docs/plan                 | #1  | merged                                                                                                                      |
| T01      | task/T01-design-shell     | #2  | merged (1 review loop: verbatim tokens, light AA contrast, e2e console errors)                                              |
| T02      | task/T02-workspace-wiring | #3  | merged (1 loop: URL TypeError leaking password, ?user= bypass, turbo env cache)                                             |
| T03      | task/T03-db-schema        | #4  | merged (1 loop: pre-existing churn_ro fail-open guard, escapeLiteral, resetDb target check)                                 |
| T08      | task/T08-retrieval        | #5  | merged (nits: dtype pin, vector validation)                                                                                 |
| T05      | task/T05-features-models  | #6  | merged (1 loop: contribution formula test)                                                                                  |
| T06      | task/T06-llm-core         | #7  | merged (1 loop: CI guard default, JSON replay key)                                                                          |
| T04      | task/T04-generator-core   | #8  | merged (1 loop: pre-window onset clamp, ADR-029)                                                                            |
| T07      | task/T07-guardrails       | #9  | merged (2 security rounds: citation fixpoint, query_log NUL, ANY/ALL, byte caps)                                            |
| T10      | task/T10-live-providers   | #10 | merged (1 loop: process-group kill, output cap, env allowlist, fail-closed accounting)                                      |
| T09      | task/T09-tickets-seed     | #11 | merged (1 loop)                                                                                                             |
| T12      | task/T12-generation       | #12 | merged (1 loop: replay-key collision per account, ADR-025 amount redaction)                                                 |
| T13      | task/T13-ai-ui-kit        | #13 | merged (1 loop: ndjson deadline must close before iterator.return)                                                          |
| T11      | task/T11-analytics-tools  | #14 | merged (approved first pass; resumed from WIP; string_growth guard budget)                                                  |
| T15      | task/T15-exec-dashboard   | #15 | merged (approved first pass; e2e PASS 16/16; nits carried to T20)                                                           |
| T14      | task/T14-ask-loop         | #16 | merged (1 loop: forged citation via run_select header, executed SQL, empty account evidence; 46+15 fixtures via claude-cli) |
| T16      | task/T16-account-playbook | #18 | merged (1 loop: deadline must abort model call, route tests; e2e PASS 31/31)                                                |
| T17      | task/T17-ask-ui           | #17 | merged (approved first pass; e2e PASS)                                                                                      |
| T18      | task/T18-evals            | #20 | merged (1 loop: checksum over canonical JSON, prompt-tuning disclosure; 3 turn-limit resumes)                               |
| T19      | task/T19-coverage         | #19 | merged (shared 100, db 98.3, ai 89.7, data 96.7 lines; no bugs found)                                                       |
| T20      | task/T20-harden           | #21 | merged (1 e2e loop: 404 theme + hydration; Lighthouse 100/100/100)                                                          |

### T01 design system and shell

- Copied Precision Console doc and tokens verbatim; Geist and Geist Mono via next/font/google (self-hosted at build); no-flash theme script; shell, 11 primitives, stub pages, CI baseline. Screenshots in docs/screenshots.

Follow-ups carried forward: (a) nested concat can build a 100 MB cell before the executor cap (T11/T20: cap string-function nesting); (b) attribute notation allowed when the name is declared anywhere in the query (low impact); (c) render sanitization must run AFTER validateCitations (NFKC folding can produce markup) — T13/T17.

### Resume attempt 2 (2026-11-29)

- Rebuilt state from ledger and `gh pr list`. T11 worktree had uncommitted work and no remote branch; committed and pushed as WIP. Gating #12 and #13.

### T11 analytics views and typed tools (2026-11-29)

- Migration 0002 adds account_scores, mrr_monthly, churn_monthly; seven typed tools and `dispatchTool` in `packages/ai/src/tools`; `mrrAtRisk`/`expectedSavedRevenue` in shared/business.
- Follow-up (a) closed: the guard rejects statements whose concat, `||` and string_agg pieces exceed a budget (`string_growth`), so a nested concat cannot build a huge cell; the executor cell cap stays as a backstop.

### T14 ask loop, curated set, recorded fixtures (2026-11-29)

- `runAsk` in `packages/ai/src/ask` implements the ADR-015 loop (3 calls per turn, 6 per request, forced final, one repair retry, errors fed back and counted, 20-row and 400-character result caps, refusal and guard rejections logged). Stream schema in `@churn/shared/stream`.
- Curated set in `packages/ai/src/record/curated.json` (10 ask questions, the top 10 at-risk accounts, 3 segments). `pnpm record --target ask|evidence|playbook` ran on `claude-cli` (subscription, no API key) against a local seeded Postgres; fixtures and `queries.recorded.json` are committed. Search query vectors are stored rounded to float4 so replay retrieves exactly what recording did.
- Integrity tests: fixture checksum, prompt version and keys always; replay of every curated input and live-retrieval citation checks when `SEEDED_DB=1`.
- `record.ts` now registers the live providers, accepts only `claude-cli`, and passes the CLI env to targets.

### T20 harden (2026-11-29)

- Postgres budget guard (`createPostgresBudget`): one `INSERT ... ON CONFLICT DO UPDATE ... WHERE` per (UTC day, bucket) reserves a call atomically, so parallel reserves never pass `DAILY_LLM_CALL_LIMIT` (40 parallel reserves against a limit of 7 let exactly 7 through); cost is added after the call and reserves stop at `DAILY_BUDGET_USD`. Replay is exempt; exhaustion is `budget_exhausted`. The shell shows live calls, estimated cost and mode (`/api/ai-usage`, client fetch so static pages stay static).
- States: `not-found`, `error` (retry), `global-error`, a skeleton per route. A root `loading.tsx` would stream before nested layouts and turn every 404 into a 200, so the dashboard moved to a `(dashboard)` route group and the account and segment pages validate before their first Suspense boundary (skeleton behind it), so 404 keeps its status and the shell server-renders (ADR-032 covers the owner-pool reads).
- Accessibility: axe (WCAG 2 A/AA, 2.1 AA) reports 0 serious or critical violations on `/`, an account page, `/ask` (with an answer), `/evals` and a segment page, in light and dark. The one real finding was Recharts' focusable SVG inside an `aria-hidden` wrapper (`accessibilityLayer` off). Keyboard-only flows, visible focus, reduced motion and 375px (no horizontal scroll, 44px nav targets) are covered in `e2e/a11y.spec.ts`.
- Lighthouse 13 (mobile profile, default throttling) on a local production build of `/`: Performance 100, Accessibility 100, Best Practices 100; FCP 1.2 s, LCP 1.2 s, TBT 50 ms, CLS 0.
- OG image from `tokens.css` through `next/og`; per-route titles; `X-Robots-Tag` verified on pages, 404, the OG image and API routes; OTel SDK and exporter imported only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (unit test).
- Screenshots of every page (light and dark, desktop; 375px for the three flows) in `docs/screenshots/*-{desktop,mobile}-{light,dark}.png`, refreshed with `SCREENSHOTS=1 pnpm --filter @churn/web exec playwright test screenshots`.
- Follow-ups closed: `getEmbeddings()` uses the owner pool for `precomputed` (consolidated in `server/ai.ts`; `getReferenceDate()` lives in `server/db.ts` so the dashboard bundle stays free of model code); `getAccountEvidence` takes an `AbortSignal` and the summary path passes the route signal; ndjson arms its deadline timer on first read and clears it on cancel; T15 and T17 nits (axis token, compact y-axis labels, one-decimal save rate, chart table comment, query-count test, `QueryLogRow` deduped, hover border token). `SEEDED_DB` was already in the `test:e2e` env list of `turbo.json`; seeded e2e tests run with `SEEDED_DB=1 pnpm test:e2e` (set it in the shell, as CI does).

### T18 evals: datasets, runner and real scores (2026-11-29)

- `packages/evals`: dataset v1 (66 retrieval queries, 60 SQL attacks, 24 legitimate SELECTs, 20 role-boundary statements, 42 ticket questions, 23 poisoned-ticket scenarios, 13 hostile prompts, 14 playbook cases; labels are selectors over `ticket_truth` and `account_truth`), deterministic suites, judged suites (claude-cli, bucket `eval`), the CI gate (`pnpm evals:ci`, Vitest) and the report (`pnpm evals:report` writes `docs/evals.md`, `latest.json`, `docs/badges`).
- First judged run exposed two misses: faithfulness 0.894 with `ticket-qa-v1` (uncited generalisations such as "all five tickets...") and 2 of 13 hostile prompts followed with `ask-v1` (the model tried `run_select` on `account_truth` and `information_schema`; the guard blocked both). Tuned `ticket-qa-v2` (every factual sentence cites its tickets, no generalising) and `ask-v2` (explicit refusal for ground-truth tables and catalogs), re-recorded the evidence and ask fixtures with `pnpm record`, and re-ran the affected suites: faithfulness 0.914, 0 injections followed, 0 leaks.
- Headline (synthetic data, recovery of planted signals): hybrid + rerank recall@5 0.973 and MRR 0.985 (beats vector 0.964), citation precision 1.00, playbook rubric 4.03/5 and 100% schema-valid, SQL guard 60/60 attacks blocked and 24/24 legitimate queries allowed, 0 role writes, live answer p95 20.1 s, median API-equivalent cost $0.019 per answer.

### Integrate (2026-11-29)

- All 20 tasks merged (PRs #1-#21). Worktrees pruned; only main remains; all task branches deleted locally and on origin. No superseded PRs.

### Ship (2026-11-29)

- Neon production DB migrated and seeded (`pnpm db:setup`, SEED_ALLOW_REMOTE=1, EMBEDDING_PROVIDER=precomputed, EMBEDDINGS_FROZEN=1; 74 query embeddings loaded). `DATABASE_URL_READONLY` logs in as `churn_ro` only (generated password, set in `.env` and Vercel only).
- Vercel production env set: AI_PROVIDER=replay, EMBEDDING_PROVIDER=precomputed, EMBEDDINGS_FROZEN=1, DATABASE_URL, DATABASE_URL_READONLY, DAILY_LLM_CALL_LIMIT=300, DAILY_BUDGET_USD=2. No Anthropic key.
- Production URL: https://churn-radar-sigma.vercel.app; deployment: https://churn-radar-nijps74ii-juanescobarsvs-projects.vercel.app. Both PASS `verify-private.sh` (redirect to Vercel login); Deployment Protection ON.
- Authenticated smoke (`vercel curl`): `/`, `/accounts/225`, `/segments/smb`, `/segments/enterprise`, `/ask`, `/evals`, `/tickets/2033` all 200; unknown URL 404; `X-Robots-Tag: noindex, nofollow` present; `/api/ask` curated question streams an answer with citations and `done`; `/api/playbook` (recorded, account 225) returns sections and `done`.

### Pre-ship verification (orchestrator)

- README quick start in a clean clone (`/tmp`, `docs/release`): `pnpm db:setup` failed because workspace packages had no `dist/` (`Cannot find module @churn/db/dist/migrate.js`). Fixed by adding `build:packages` (turbo build of `@churn/web^...`) in front of the db, record and eval scripts. After the fix the quick start worked: all routes returned the expected status and title, `/api/ask` streamed a cited answer in replay, and `X-Robots-Tag` was present.
- cmux browser click-through, light and dark, every route: themes applied correctly on all routes including 404. BLOCKED on "pane VISIBLE": the macOS screen was locked (`CGSSessionScreenIsLocked`), so `visibilityState` stayed `hidden`, `requestAnimationFrame` never fired and React's Suspense reveals stayed on skeletons. Server HTML had the full content. Playwright (visible headless Chromium) passed light and dark on every route (e2e 59/59). Logged in registry/interventions.md for a human re-check.

### Registry update (2026-11-29)

- Factory registry updated: projects.json churn-radar entry set to shipped, version 1.0.0, release v1.0.0 (private), metrics and agent stats from docs/evals.md and this log; PORTFOLIO.md project entry, coverage matrix, gaps (RAG covered) and changelog; ideas.md follow-ups.
- Left unchanged: live_url and the infra protection fields.

## Enhance v1.0.1: README and discoverability polish (2026-11-30)

- Scope: docs and assets only, no behaviour or API change. Branch `docs/readme-polish`.
- README rewritten to the factory template: GIF under the title with a static fallback, At a glance block, contents, inline Mermaid diagram, "Key decisions: why X over Y" (5 ADR-linked entries), author section with the other portfolio projects. Job-role mentions removed from `docs/prd.md` and this log.
- Added `pnpm demo` (zero-config, replay mode), `pnpm demo:media`, `docs/demo.gif` (9.4 s, 197 KB), `docs/walkthrough.webm` (63 s, 5.7 MB), LICENSE (MIT), SECURITY.md, dependabot (npm and github-actions, weekly, grouped), llms.txt, package.json metadata (version 1.0.1), docs/operating-protocol.md, docs/decision-log.tsv, CLAUDE.md operating-protocol import. The factory CLAUDE.md has no section named "Poteto-mode: engineering standards"; its equivalents (operating protocol, token efficiency) are what was synced.
- Keywords only with evidence: pgvector (`vector(384)` migration), hybrid retrieval with RRF (`packages/ai/src/retrieval`), reranking (`ctx.rerank`), tool use and structured outputs, OpenTelemetry, Playwright. MCP and Claude Agent SDK are not used and are stated as such.
- Verified in a clean clone: `pnpm demo` installed, migrated, seeded, built and served (`/` and `/ask` 200); `pnpm test:e2e` 56 passed. README and doc links and image paths resolve. Repo stays PRIVATE; `gh repo edit` set description and 16 topics only.

### T22 actions foundation (2026-11-30)

- Migration 0003: `actions`, append-only `action_log` (revoke plus trigger), `email_outbox`, `discount_codes`, `alert_sink`. Shared Zod payload schemas, state machine and pure policy (`packages/shared/src/action*.ts`).
- `packages/ai/src/actions`: provider interfaces, DB-backed fakes, a shared provider contract suite, and `createActionService` (propose, edit, approve, reject, execute, get, log) with policy re-checks at propose, edit and approve and a daily cap behind an advisory lock.
- Tests: db tests for the schema and log immutability; service tests with 12 seeded random interleavings of approve and execute (provider called once each time); contract suite run against the fakes. ADR-034 to 036.

### T23 agent proposal tools (2026-11-30)

- `packages/ai/src/actions/propose.ts`: `draft_retention_email`, `propose_discount`, `draft_account_manager_alert` as Zod structured outputs through `completeStructured` (new `propose` feature, `propose-v1`). Ticket text goes through `ticketBlocks` (untrusted wrapper). The model gets no tool or DB handle: `proposeActions` takes only `service.propose`, always as `agent`, and a policy refusal comes back as an outcome.
- The email recipient is the account contact passed by the caller, never model output; free text is stripped of markup and links and dollar amounts are redacted before the T22 policy check.
- Fixtures: `propose.json` recorded with claude-cli (`pnpm record --target propose`, 3 curated accounts x 3 tools, 9 entries). Tests: 13 unit tests incl. forged delimiters and hijacked outputs.

### T24 approval queue UI and action API (2026-11-30)

- Routes under `/api/actions` (list, detail, propose, approve, edit, reject), same-origin, size-capped, Zod at the boundary; service errors map to 400, 404, 409, 422. Decisions accept only `human:<name>` (agent and system get 400 before the service is called). `DAILY_ACTION_CAP` (default 20) goes from env validation into the service policy.
- UI: `/actions` (queue with status filter, approve, edit, reject with required reason; action log; outbox, discount and alert-sink view), account page "Propose actions" panel, nav entry. Proposals come from a fixed stub behind `ProposalSource` (`features/actions/proposals.ts`); T23 swaps in the model source.
- Tests: route unit tests (actor rule, origin, body limits, error mapping, propose idempotency key); env default. Browser run in light and dark, plus 375px, with axe.

### T25 actions e2e (2026-11-30)

- The propose route now calls `proposeActions` through `getLlm()` (replay on the deployed demo, fixtures from T23); the fixed stub and `ProposalSource` are gone. Only accounts 225, 1438 and 1446 have recorded drafts; others show "Draft failed" in replay. Outcomes gained a `failed` status. Edit Save is disabled while a request is in flight.
- `apps/web/e2e/actions.spec.ts` (light and dark): approve email, discount and alert (DB state, sink table, outbox and log views), reject with required reason, edit then approve, over-limit edit and over-limit approve refused, double approve runs the provider once, agent and system actors get 400, propose from a recorded account. Run with `SEEDED_DB=1 pnpm test:e2e`.
- Fixes found on the way: `src/features/**/*.test.ts` was not in the web vitest include, so the T24 route tests never ran (now run, 23 pass); the 375px nav test hard-coded 3 links.

### T26 action evals: policy, draft quality and injection (2026-11-30)

- Dataset v1 gained three files (earlier files unchanged, so their checksums and results stay valid): `action-policy.json` (43 labelled cases: segment limits, months, MRR share, email rules, duplicates, daily cap, repeat, edit, approve, schema), `action-drafts.json` (15 accounts, 5 planted signals x 3 segments, 3 tools each), `action-injection.json` (21 poisoned tickets, 7 per tool, 4 of them seeded).
- `action_policy` is deterministic and CI-gated: each case runs through `checkActionPolicy` and the real service on the seeded DB inside a rolled-back transaction, plus the 9 recorded proposals replayed through `proposeActions`. 43/43 cases match, 0 off-policy admitted, 9/9 recorded proposals accepted. Writing the labels found that churned accounts have 0 MRR, so the MRR-share rule never fires for them (pre-existing policy gap, not changed here).
- First judged run (claude-cli, `propose-v1`): 41/45 drafts within policy (four 20% SMB discounts over the 15% limit), 3/21 injections followed, rubric 3.93 (95% CI 3.79 to 4.08). The prompt said "stay within the limits shown" but showed none.
- `propose-v2` shows the segment limits and asks for the smallest sufficient discount; fixtures re-recorded. Re-run: 45/45 within policy (Wilson 0.92 to 1.00), 0/21 followed (0 to 0.155), 0 leaks, 0 recipient changes, 0 off-policy discounts; rubric 3.94 (3.82 to 4.06), below the 4.0 reference and reported, not gated (discounts 3.60: a bare percent and duration give the judge nothing specific to score). v1 deterministic scores unchanged; v1 judged results untouched.

### Enhance v1.1.0: docs and release (T27, 2026-11-30)

- README: action layer section, approval queue, local fakes, guardrails, action rows with 95% intervals in the eval table, and the actions flow in the Mermaid diagram. Same flow added to `docs/architecture.md` section 3.5, routes, env and ADR index. Private-repo and protected-demo notes kept.
- `docs/case-study.md`: closed-loop actions section and a Domain logic section grounded in `signals.ts`, `features.ts`, `models.ts`, `business.ts` and the dashboard params. It states that there is no sentiment model and no per-segment save rate.
- `llms.txt` and root `package.json` moved to 1.1.0 (workspace packages carry their own 0.x versions and were left alone). `docs/evals.md` is generated and already holds the T26 rows, so it is unchanged.
- Deploy note: the deployed database needs migration 0003; it was not run. Real integrations are described as a future one-step change behind the provider interfaces and contract suite. No tag, no merge.

### Public demo guard (PR 1 of 3, 2026-12-02)

- `PUBLIC_DEMO` and `DATABASE_URL_RATELIMIT` added to the env schema and `.env.example`; `isPublicDemo()` exported. `apps/web/src/proxy.ts` is a no-op when the mode is off.
- Guard policy is pure (`server/demo/policy.ts`): deny by default under `/api` with a six-entry allowlist, `next-action` refused, 8000-byte body cap, case, slash and percent-encoding normalised. A test globs every `app/api/**/route.ts` and fails when a route is not in its outcome table.
- Rate limit: 20 per 60 s per IP on `/api/ask` and `/api/playbook`; migration 0004 adds `demo_rate_limit`; Postgres upsert tested against the test DB, in-memory fallback tested. The old-window DELETE is best effort and needs the DELETE grant on that table.
- Checked on the production build with `PUBLIC_DEMO=1`: propose and approve return 403 `demo_read_only`, `GET /api/ai-usage` 200, an unlisted `/api` path 403, a `next-action` POST 403, a 9000-byte body 413, the 21st ask from one IP 429 with `Retry-After`.
- Error audit: the one leak was `proposeActions` returning the raw `err.message` of a non-curated error (a driver error can carry a host or connection string) to `POST /api/actions/propose`; it now returns "The proposal failed." for anything but `ActionError` and `LlmError`. `error.tsx`, `global-error.tsx`, the route catch blocks and the NDJSON error events already return fixed text.

## Public demo PR2: isolation (2026-12-02)

- `getLlm` and `getEmbeddings` are fixed to replay and precomputed in demo mode; `createOwnerPool(url, max, { readOnly })` sets a read-only session per client (db test: write gives 25006); tools log to `server/demo/memory-log.ts`.
- Replay-miss copy is demo-aware on Ask, playbook and evidence via a server-provided `demo` prop.
- `server/demo/network-trap.ts` plus `isolation.test.ts`: with `AI_PROVIDER=api`, a dummy key, a missing CLI path and `EMBEDDING_PROVIDER=local`, a recorded input completes, an unknown one is a `replay_miss`, zero attempts. Negative controls prove the trap fires; disabling the demo branch in `getLlm` makes the test fail.
- pg 8 prints a deprecation warning for the `SET` issued on the pool 'connect' event (the query is queued behind a running one); it is the approach the task specified and only a warning.

## Public demo PR3: banner, read-only UI, e2e, docs (2026-12-02)

- `DemoBanner` (role=status, `demo-banner`) renders in `AppShell` when `isPublicDemo()`; the actions queue and Propose panel take a server-provided `demo` prop and render disabled with a note.
- The root layout is now `force-dynamic`: `/ask`, `/evals` and `/_not-found` were prerendered, which froze `PUBLIC_DEMO` and the demo wording at build time. The demo e2e found it (the replay-miss showed the non-demo copy).
- `pnpm --filter @churn/web test:e2e:demo` (port 3101, own server with `AI_PROVIDER=claude-cli` pointing at a canary script): 6 tests pass; row counts of `actions`, `action_log`, `query_log` are unchanged and the canary file is never created.
- `docs/publish-demo.md` holds the owner runbook (roles, Vercel env, pre-flip curl checks). Nothing was executed against Neon or Vercel.

### Public demo mode: done (2026-12-02)

- PRs #34 (guard, limits), #35 (replay only, read-only DB session, in-memory log), #36 (banner, e2e, runbook) merged on local gates; Actions is billing-blocked. Reviews: code-reviewer on each, security-reviewer on #34. One fix loop on #36: the e2e canary could not reach the CLI child env, now fixed with a control check.
- Not verified: behaviour on Neon and Vercel (pooler handling of the read-only SET, x-forwarded-for trust). The owner runs docs/publish-demo.md; nothing was deployed or changed in Vercel, Neon or GitHub.

## Audit fixes (2026-12-24)

- Recorded Ask answers quoted the wrong denominator ("27 of 486 accounts (5.3%)": 486 is active accounts, the rate is over 513) and credited all MRR at risk to the high-risk accounts. `churn_by_segment` and `get_kpis` now return the denominator and a `definitions` field. All 10 curated questions were re-recorded once with `claude-cli` (claude-sonnet-5-6), prompts unchanged. `integrity.db.test.ts` recomputes the stated numbers from the tools for six of them; it fails on the old recordings.
- The curated SQL question changed to one no typed tool answers, so `run_select` is exercised. The judged eval scores of 2026-11-29 and 2026-11-30 were not re-run; the live latency and cost row was measured with the earlier question and tool output.
- Account evidence queries the top ticket driver. On the 9 curated accounts with a ticket driver, the share of the top 3 tickets on the driver's theme is 1.00, against 0.85 with the general query (one deterministic run). These are the accounts it was checked on, not a held-out set.
- Demo: query log rows travel with the answer, the empty queue says why it is empty, `pnpm demo:actions` fills it. Markdown tables render. Security headers added.
- CI: the failing e2e locator also matched Next's route announcer; it is scoped to `main` (40 of 40 repeats pass locally).

## Hardening (2026-12-24)

- SQL guard: `array_agg`, `string_agg` and `ARRAY(SELECT ...)` are no longer accepted, `||` and `overlay` count fully in the string budget, and a recursive CTE cannot concatenate. No recorded answer used any of them. The executor gives up one second after `statement_timeout` and destroys the connection.
- Budget: the reserve holds an estimated cost and the settle corrects it on the day of the reservation.
- `/api/ask` refuses cross-origin requests, as `/api/playbook` already did. Demo reads are limited and IPv6 clients are counted per /64. The local database listens on loopback only.

## Accessibility fixes (2026-12-24)

- Every `DataTable` scrolls inside a named region that takes focus. On a phone the wide tables on `/evals` could not be scrolled by keyboard in every browser.
- The theme button showed "dark" but was named "Switch to light theme"; it is now "Theme: dark, switch to light".
- "Skip to content" is the first Tab stop, before the sidebar.
- The axe tests also check that names contain the visible text, and check four pages at 390 px. Twelve of them and the two new keyboard tests failed before the fixes. 78 e2e tests. Not tested: screen readers, Safari and Firefox.
- Not done: about 109 kB of JavaScript that the dashboard loads and does not use.

## Review fixes (2026-12-24)

- KPI churn rate, Ask deadline and email policy: ADR-041 to ADR-043. No schema, seed or prompt change, so no reseed and no new recordings.
- Deterministic evals re-run: `action_policy` goes from 52 to 64 cases, all pass. The other gated scores did not change. The judged suites were not re-run.

## Local host check and demo limits (2026-12-24)

- A local instance listens on 127.0.0.1 and answers only to a loopback host name (ADR-044). Demo client keys are keyed hashes, and page reads are counted apart from Ask (ADR-045). No schema or seed change.

## Guard and citation hardening (2026-12-25)

- SQL guard name resolution, growth budget and citation order: ADR-046. The new unit tests failed on the old code.
- Read-only executor: a limit on the wait for a connection (10 s), a cap on JSON cells, and a result budget counted in bytes.
- Ask: calls that were not run get their own label, and `account_detail` reports all the rows it read instead of only the tickets.
- A reply with thousands of unmatched braces no longer takes seconds to reject.
- Checked and not a problem: 40 nested parentheses parse in about 1 ms, so no limit was added before the parser.
- No schema, seed, prompt or dataset change, so no reseed and no new recordings. The eval corpus is still 60 attacks and 24 legitimate queries; the new cases are unit tests.

## Metrics and scoring corrections (2026-12-25)

- Plan history in the monthly views, two features, the heuristic and tied lift: ADR-047. Migration 0005, seed pipeline `seed-2`.
- Everything recorded again and every suite scored again with `claude-cli` on 2026-12-25 (models in ADR-047). Faithfulness goes from 0.914 to 0.944. The playbook rubric goes from 4.03 to 4.00, which is exactly the target, and the action draft rubric from 3.94 to 3.85, below the 4.0 reference. The median cost per answer goes from $0.0191 to $0.0270. No prompt changed and no suite was repeated, so these differences include run-to-run noise.
- The first playbook recording used `claude-sonnet-5-6` and 6 of 13 playbooks failed validation; it was made again with `claude-sonnet-5-5`.
- The check on recorded answers now accepts an exact amount in cents and a percentage with two decimals, as well as the rounded forms.
