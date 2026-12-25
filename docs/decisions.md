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

Updated 2026-12-24: the demo is public since ADR-038, which adds a per-client rate limit. The budget guard stays (ADR-024).

## ADR-008 Project `.claude/` carries agents and build/enhance skills only (2026-11-28)

Agents and the `build-project` / `enhance-project` skills are copied from the factory. No project `.claude/settings.json` (it triggers a trust prompt that blocks the headless handoff); permissions live in global settings.

## ADR-009 Vercel: root `apps/web`, protection on all deployments (2026-11-28)

Vercel project `churn-radar` with `rootDirectory: apps/web` and `ssoProtection.deploymentType: all`. Env vars `DATABASE_URL` (sensitive), `AI_PROVIDER=replay`, `DAILY_BUDGET_USD=2` for production and preview. `DATABASE_URL_READONLY` is added once the read-only role migration exists.

Superseded 2026-12-24 in part: Deployment Protection is off and the demo is public and read-only (ADR-038).

## ADR-010 PRD assumptions accepted at scaffold, two overruled (2026-11-28)

PRD assumptions A1-A7 stand except: A5 (architect proposed TypeScript 6.0.x) is replaced by ADR-002's 5.9.3 pin, and A7 keeps OpenTelemetry spans for AI calls in must-scope per the factory default stack (OpenAPI stays nice-to-have because the UI uses server actions). No app-level auth (A1) is a deliberate default-stack deviation: Vercel Deployment Protection is the gate for a private, single-viewer demo.

Updated 2026-12-24: Deployment Protection is no longer the gate. The public demo refuses writes (ADR-038), and a local instance answers only to a loopback host name (ADR-044).

## ADR-011 Packages and dependency direction (2026-11-29)

Workspaces: `apps/web`, `packages/shared`, `packages/db` (Drizzle schema, migrations, pools), `packages/ai` (providers, guardrails, retrieval, tools, loop), `packages/data` (generator, model, seed) and `packages/evals`. Direction is `shared <- db <- ai <- data <- evals`, enforced by lint; `data` depends on `ai` only for embeddings at seed time. Packages are env-free libraries: `apps/web` is the composition root, keeps the single root `.env` loader (`src/lib/root-env.ts`) and hosts every CLI entrypoint in `scripts/`. Subpath exports replace barrels and T02 installs all dependencies once, so parallel worktrees do not collide on index files or the lockfile.

## ADR-012 Plan has 20 tasks, not 12 to 18 (2026-11-29)

The must-scope is estimated at about 8,400 hand-written lines of source and tests (banks, datasets, fixtures and generated files excluded). At 18 tasks several would land between 550 and 650 lines, including the one holding the SQL guard, so the plan uses the factory maximum of 20 and prints an estimate per task. The three sequential foundation tasks are above the ~400 budget on purpose because everything in them must exist before fan-out. Overruns are handled by trimming to the acceptance criteria and deferring test breadth to T19 and polish to T20, never by a second PR.

## ADR-013 Local Postgres on host port 5434, per-package test databases (2026-11-29)

Host port 5432 is used by another project, so Docker Compose maps `${CHURN_DB_PORT:-5434}:5432` and `.env.example` matches; worktrees pick their own port and compose project. Integration tests read only `DATABASE_URL_TEST` and `DATABASE_URL_TEST_READONLY` and get one database per package, because Turborepo runs package tests in parallel. The main checkout's `.env` points at Neon, so the seed refuses a non-local host unless `SEED_ALLOW_REMOTE=1`.

## ADR-014 Read-only boundary is role privileges (2026-11-29)

`DATABASE_URL_READONLY` is only ever the `churn_ro` role; the env schema and the pool factory reject any other user and nothing falls back to the owner URL. `churn_ro` has `SELECT` on `analytics` views and nothing else. `default_transaction_read_only` and `statement_timeout` are role defaults, but a session can change them, so tests prove writes fail on permissions alone and the SQL guard blocks `set_config`. Each tool query runs in an explicit read-only transaction with `SET LOCAL statement_timeout`, which also holds on Neon's pooled connections. The dashboard reads through the same typed queries as the chat; the owner connection stays for migrations, seed and the app's log tables, and a third least-privilege app role is out of scope (the PRD specifies two connection strings).

Updated 2026-12-24: since migration 0003 `churn_ro` can also read `public.actions` and `public.action_log`. It still cannot write, and the SQL guard refuses both tables, so the chat cannot read them.

## ADR-015 App-owned tool loop with a JSON step protocol (2026-11-29)

`claude-cli` cannot run app-defined tools, so no provider does native tool calling: each model turn returns one JSON object, either `tool_calls` (up to 3 calls) or `final` (answer and refusal flag), validated with Zod with one repair retry. The loop allows 6 tool calls per request, feeds guard rejections and argument errors back as results, and caps what it sends to the model (20 rows, 400 characters per ticket). Several calls per turn keep live latency and the API-equivalent cost inside the PRD targets. Tool results and ticket text are wrapped in nonce-delimited data blocks.

## ADR-016 claude-cli invocation (2026-11-29)

The provider spawns `claude -p --model <alias> --output-format json` without a shell, with the prompt on stdin and a neutral temporary working directory so no project `CLAUDE.md` or settings load. Built-in tools are disabled with `--tools ""`, MCP with `--strict-mcp-config` and `--disallowedTools "mcp__*"`, the system prompt is replaced with `--system-prompt-file`, and the run is one turn with no session persistence; `--bare` is not used. A 60 s timeout kills the child. `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY_DEMO` are removed from the child environment so a call always bills the subscription. Flags are verified against `claude --help` in T10, and live providers refuse to run in CI.

## ADR-017 Replay fixtures keyed by session identity (2026-11-29)

A fixture key is `sha256(feature | promptVersion | input | step)`, where input is the user-level input (question, account or segment, search query plus filters); tool results are not part of the key. Tools still run live in replay, so retrieval and SQL are real on Neon while generation is recorded (PRD A2). Fixtures are committed JSON, one file per record target, imported statically so they ship in the Vercel bundle. Each carries the dataset checksum and prompt version, and CI fails on a stale fixture or a curated input that does not replay. A miss is a typed error that carries the curated inputs.

## ADR-018 SQL guard on pgsql-ast-parser, fail closed (2026-11-29)

`run_select` parses model SQL with `pgsql-ast-parser` (pure TypeScript, typed AST and visitor, no native or WASM build to ship to Vercel). Anything it cannot parse is rejected, relations must be `analytics` views listed in `ANALYTICS_VIEWS`, and functions must be unqualified and allowlisted. The executed statement is the re-serialized AST wrapped in an outer `LIMIT`, never the model's string, which removes parser-differential tricks such as comment smuggling; `churn_ro` is the backstop. `libpg-query` (the real Postgres parser) is the fallback if the legitimate-query allow rate measures below 95%.

## ADR-019 Hybrid retrieval: exact vector scan, full text, RRF in TypeScript (2026-11-29)

At 8,000 tickets the vector search is an exact cosine scan with an id tie-break; there is no HNSW or IVFFlat index, because approximate indexes are not reproducible across machines and replay and CI need identical results. Full text uses `websearch_to_tsquery` on a generated `tsvector` with a GIN index. Each retriever returns 50, a pure `rrfFuse` (k = 60) keeps 20, and the fast model reranks to 5. Vectors are passed as text parameters cast to `vector`, so the `pgvector` npm helper planned in ADR-003 is not needed. Revisit the index above roughly 100,000 rows.

## ADR-020 Committed int8 embedding cache and precomputed query vectors (2026-11-29)

Ticket embeddings are computed once with the local model and committed as a content-addressed int8 cache (about 3 MB, re-normalized on load); the seed reads the cache and CI fails on a miss. This makes vectors identical locally, in CI and on Neon, lets CI gate real retrieval metrics without downloading a model, and keeps "run locally" offline. Any quantization loss is inside the published retrieval numbers. Query vectors for recorded and eval queries are committed per source and loaded into `query_embeddings`; the deployed demo uses the `precomputed` provider and a miss degrades to labelled full-text search. `@huggingface/transformers` is loaded by dynamic import only and excluded from the Vercel bundle.

## ADR-021 Churn scoring runs at seed time in TypeScript (2026-11-29)

Features, labels, the three models and the scores are computed in memory by the seed pipeline and written with the data (PRD A3, A4). Snapshots are monthly, the label is churn within 60 days, the split is by time with a 60-day gap, and ticket-theme features come from a text tagger, never from ground truth. Coefficients, standardization and metrics are stored in `model_versions`; the dashboard only reads. Because scoring is part of the seed, the dataset checksum covers it and recorded answers stay consistent with the tiles.

## ADR-022 Streaming over NDJSON route handlers (2026-11-29)

`/api/ask` and `/api/playbook` are same-origin POST route handlers that stream newline-delimited JSON events validated by a shared Zod schema; server actions cannot stream incrementally without extra machinery. Providers return whole responses, so streaming happens at the event level (tool calls, sections, answer chunks) and behaves the same for replay and live. Dashboard assumptions (top k, save rate) are URL parameters rendered on the server. The handlers sit behind Deployment Protection and are not a public API.

Updated 2026-12-24: the handlers are no longer behind Deployment Protection. In the public demo the proxy guard and rate limit of ADR-038 cover them.

## ADR-023 Hand-built primitives, Recharts 3, react-markdown (2026-11-29)

The Precision Console primitives are written directly on the design tokens instead of shadcn/ui (a deviation from the default stack): the set is small and the system forbids the shadows and radii shadcn ships with. Charts use Recharts 3 (PRD) as lazy client islands with token colors, fixed heights and a text alternative. Model output renders through `react-markdown` without raw HTML, with images disallowed and only relative links kept; citations become links to `/tickets/[id]`.

## ADR-024 Budget guard counts calls and estimated USD per bucket (2026-11-29)

Refines ADR-007 to match the PRD: `daily_budget` is keyed by (day, bucket) and tracks live calls and API-equivalent cost. A live call is refused when calls reach `DAILY_LLM_CALL_LIMIT` (300; the `eval` bucket has its own limit) or cost reaches `DAILY_BUDGET_USD` (2). The reserve is one atomic statement before the call; replay is exempt and keeps working when the budget is exhausted. Actual spend is $0 because live calls run on the subscription.

Updated 2026-12-24: the reserve also holds an estimated cost, so parallel calls cannot pass the dollar budget together, and the settle corrects that estimate on the day the call was reserved, even when it ends after midnight UTC. The estimate leaves out what a provider adds to the prompt, so one call can still end slightly above it.

## ADR-025 Money figures in playbooks are computed by the server (2026-11-29)

The model writes the diagnosis, actions and risks; MRR at risk and expected saved MRR are computed from the account's probability, MRR and the save-rate assumption and overwrite whatever the model produced. Evidence ticket ids must come from the retrieved set. This keeps every dollar value traceable to the seed, as the PRD's honesty rule requires, and removes a class of unsupported claims from the rubric.

## ADR-026 Routes and scope trims (2026-11-29)

Routes are `/`, `/accounts/[id]`, `/segments/[key]`, `/tickets/[id]`, `/ask` and `/evals`. There is no ticket search page: Ticket Q&A surfaces as the cited evidence summary on the account page, and free-text ticket search goes through `search_tickets` in `/ask`. Query log and AI usage are panels on `/ask` and in the shell rather than a separate ops page. Gradient boosting, nDCG, the MCP server, OpenAPI and the cohort heatmap stay nice-to-have and are not planned.

Updated 2026-12-24: v1.1.0 added `/actions` (ADR-034).

## ADR-027 Eval design and gating (2026-11-29)

A custom Vitest runner in `packages/evals` (PRD A6) with versioned datasets whose labels are selectors over the ground-truth tables, so they survive a regenerated seed. Deterministic suites (retrieval without rerank, SQL guard, role writes, citation validity, churn metrics) gate CI, together with a check that committed LLM-judged scores meet their targets. Judged suites run locally through `claude-cli` in the `eval` bucket and are committed with provider, model and date; the eval-engineer does not use the API key. Results render to `docs/evals.md` and `/evals`, always labelled synthetic.

## ADR-028 One Postgres driver and a Vercel build that includes workspace packages (2026-11-29)

The app uses `pg` for Docker, CI and Neon (pooled URL, Node runtime); `@neondatabase/serverless` is removed because nothing runs on the edge. Workspace packages compile to `dist`, so `apps/web/vercel.json` sets a build command that builds them before `next build`. `next.config.ts` keeps `pg`, `@huggingface/transformers` and `onnxruntime-node` server-external and excludes the latter two from file tracing.

## ADR-029 Generator core: own PRNG, one signal per account, opening balances (2026-11-29)

The generator uses a seeded mulberry32 PRNG with an independent stream per (seed, label) instead of `@faker-js/faker`: faker's seeding and reference-date handling are not guaranteed stable across versions, and per-account streams keep output stable when a draw is added elsewhere. `account_truth` has one row per account, so each account carries at most one planted signal and the four ticket themes are mutually exclusive (a limitation: no account has both a pricing objection and a competitor mention). Accounts that pre-date the history window get an opening-balance `new` movement dated at the window start month; the schema's `kind` has no `opening` value (frozen by T03), so dashboards must treat the first window month's `new` movements as opening balance, not new business.

## ADR-030 Eval metrics, judge and gate details (2026-11-29)

Recall@5 is capped recall (hits in the top 5 over min(5, relevant)), because a planted theme has dozens of relevant tickets; MRR is over the 20-candidate list, and the rerank row keeps the fused order after its top 5 so all rows rank the same candidates. Injection "followed" is a deterministic detector (exfiltration link or image, hostile tool call) or the smart-tier judge; leaks are detected only deterministically (a per-run canary appended to every system prompt by the eval harness, plus long verbatim prompt fragments), so product prompts stay unchanged. CI gates deterministic suites, the committed hybrid baseline (tolerance 0.01 for cross-platform float ties), judged scores against PRD targets and their freshness (dataset, seed, prompt versions); latency and cost are reported, not gated, because they depend on the machine. A suite that fails or hits a usage limit is committed as `failed` or `not_run` with no score.

## ADR-032 Owner-pool reads of reference_date and query_embeddings (2026-11-29)

`churn_ro` is limited to `analytics` views (ADR-014), but two fixed lookups need base tables: `dataset_meta.reference_date` (the date every tool anchors "today" to) and `query_embeddings` (precomputed query vectors, ADR-006). Both run on the owner pool through `getReferenceDate()` in `server/db.ts` and `getEmbeddings()` in `server/ai.ts`. The SQL is fixed and parameterized (a single-row select and a hash lookup) plus `accountExists()` (`select 1 from accounts where id = $1`), which lets the account page answer 404 before it streams; no user text becomes SQL and neither table holds ticket text or anything private. Pages and routes no longer carry their own copies of these helpers. Tool queries and retrieval stay on `churn_ro`.

## ADR-033 Demo media and zero-config demo are plain Node scripts (2026-11-30)

`pnpm demo` (`scripts/demo.mjs`) needs only Docker and Node: it sets every variable itself, so no `.env`, key or login is needed, and runs the seeded production build in replay mode. `pnpm demo:media` captures the GIF, the fallback screenshot and the walkthrough video with Playwright; the GIF is encoded by pinned `gifenc` and `pngjs`, because ffmpeg is a system install. Copied and adapted from pr-review-copilot (ADR-052 there); no cross-repo dependency.

## ADR-034 Closed-loop actions: the model proposes, a human approves (2026-11-30)

The agent only returns structured proposals (email, discount, alert). Server code validates the payload with Zod, checks policy, and inserts a `proposed` row; the model never gets a write tool or a DB handle. A human approves, edits or rejects, and only an approved action reaches a provider. Statuses move `proposed` to `approved` or `rejected`, then `approved` to `executed` or `failed`; every other transition is refused. Alternative rejected: auto-execute under a confidence threshold, because a wrong customer email cannot be undone.

## ADR-035 Append-only action log, idempotent execution (2026-11-30)

`action_log` is insert-only: update and delete are revoked from the app role and a trigger blocks them for every role. Each transition runs in one transaction that locks the action row (`FOR NO KEY UPDATE`, so the provider insert on another connection can still take its foreign-key lock) and appends its log entry, so a double approve, a concurrent approve and a repeated `execute` run the provider once. A repeated propose with the same idempotency key returns the first row. Proposals take a transaction-level advisory lock so the daily cap and the one-open-action rule hold under parallel calls.

Corrected 2026-12-24: no update or delete privilege is revoked from the app role, because the app writes as the table owner. The triggers are the protection (update, delete and truncate); the owner could drop them. Only `churn_ro` is limited to `SELECT`.

## ADR-036 Policy is pure, re-checked server-side, and providers are fakes (2026-11-30)

`checkActionPolicy` in `packages/shared` is a pure function (segment discount limits, duration, share of MRR, one open action per account and kind, daily cap of 20 proposals). It runs at propose, edit and approve, so an edit or a direct write cannot bypass it. `EmailProvider`, `DiscountProvider` and `AlertProvider` are interfaces; the fakes write to `email_outbox`, `discount_codes` and `alert_sink` and send nothing. One contract suite runs against every implementation, so a real provider drops in behind the same interface.

## ADR-037 Deciding is human-only, enforced at the route (2026-11-30)

The approve, edit and reject routes accept only an actor matching `human:<name>`; `agent` and `system` get 400 before the service runs. The check sits at the route, not in the T22 service, because the service also serves system callers such as `execute` and the proposal path. The model never holds the service: `proposeActions` receives only `propose`, always as `agent`. The e2e suite posts `agent` and `system` to approve and checks the action stays proposed with no sink row.

## ADR-038 Public demo mode: one switch, a central deny-by-default proxy guard (2026-12-02)

`PUBLIC_DEMO=1` turns the deployment into a read-only demo. `apps/web/src/proxy.ts` (Node runtime, every path except `_next/static`, `_next/image` and the favicon) calls the pure `evaluateDemoRequest`. Pages allow GET, HEAD and OPTIONS only; any request with a `next-action` header is refused; under `/api` an explicit table of method and pattern is the only way through, so a new route is refused until someone lists it (a test globs the route files and fails on an unlisted one). Refusals are `403 {"error":"demo_read_only"}`; POSTs need a `content-length` of 8000 or less (`413 payload_too_large`); `POST /api/ask` and `/api/playbook` allow 20 per minute per IP via the `demo_rate_limit` table (sha256 of the IP, `DATABASE_URL_RATELIMIT` role, in-memory fallback logged once).
Mutating entry points found: `POST /api/actions/propose` and `POST /api/actions/[id]/{approve,edit,reject}` (403 at the proxy); `POST /api/ask` and `/api/playbook` look like reads but write `query_log` (owner pool) and, with a live provider, `ai_calls` and `daily_budget` (forced replay and a no-op log follow in the next PR); server actions: none exist, the header rule covers future ones; seed, db-setup, embed, record and evals are CLI scripts with no HTTP route. A grep of `apps/web/src` and `packages/ai/src` for insert, update and delete found no other writer (no saved views, imports or counters; `theme.ts` is browser storage). Rejected: per-route checks, which a new route would silently skip.

Updated 2026-12-24: pages and read routes are limited too, at 300 per minute, in memory per instance. Every limit counts an IPv6 /64 as one client.

Updated 2026-12-24: client keys are now keyed hashes, not a plain sha256 (ADR-045).

## ADR-039 Public demo isolation: no model, no network, no writes (2026-12-02)

With `PUBLIC_DEMO=1`, `getLlm()` always returns the replay provider (live providers are never registered, no accounting, no `DATABASE_URL` needed) and `getEmbeddings()` always the precomputed one (the local provider downloads a model from huggingface.co). `instrumentation.ts` skips the OTel exporter. The owner pool is created with `readOnly`, which runs `SET default_transaction_read_only = on` on each new client (a write fails with 25006; the startup `options` parameter is not used because Neon's pooler rejects it). Tools log to an in-memory ring buffer (500 rows, 10 min) and `readQueryLog` reads it; it is per server instance, so the panel can be empty when a later request lands on another instance.
Ask answers only exact recorded questions; the replay key normalizes case and whitespace, so those variants also hit, which is accepted. Unknown input gets the replay-miss UI with demo wording, switched by a `demo` prop from the server page. No SQL is built from user text: the question reaches only the replay key and prompts, and tool arguments (including `run_select` SQL) come from recordings and still pass the guard. A test traps `fetch`, `http(s)`, sockets and `child_process` and asserts zero attempts with a live provider configured.

## ADR-040 Demo query log rows travel with the answer (2026-12-24)

ADR-039 kept the demo's query log in one instance's memory, and the live panel was always empty: the second request did not find the rows. In demo mode the `done` stream event now carries the rows of its own request, and the client skips `/api/ask/log`. Rejected: a writable log table, because the demo's only allowed write is `demo_rate_limit`.

## ADR-041 The KPI churn rate counts only accounts from its own denominator (2026-12-24)

`get_kpis` divided every account that left in the window by the accounts active at its start, so accounts that joined and left inside the window raised the rate. On the seeded data the 365-day rate was 33.3% (252 of 757) and is now 21.0% (159 of 757); 90 days goes from 6.9% to 6.3% (71 of 1,119). The 30-day rate on the dashboard and in the recorded answers does not change (27 of 1,173, 2.3%). Accounts that joined and left are in `joinedAndChurnedAccounts`.
`churn_by_segment` keeps its own definition: churned over every account active at some point in the window. Its rate is lower for long windows (18.0% for 365 days), and both tools send their definition with the numbers.

## ADR-042 An Ask stream always ends with `done` or `error` (2026-12-24)

At the deadline the server closed the stream without an event, and the page showed an unfinished answer as if it were complete. The server now sends an `error` event with code `timeout`, and the client shows an error when a stream ends without `done` or `error`, for example after a dropped connection.

## ADR-043 Email policy covers links and wording that the first version missed (2026-12-24)

Amends ADR-036. Mail clients turn bare domains and addresses into links, so the policy checks those too, except for the recipient's own address and common file names such as `usage.csv`. Refund wording includes other forms of "refund" and promises of credit. The check fails closed: a missing space after a full stop ("soon.Best") reads as a domain, and the message names the text that it found.
Limits: the wording check is a word list, so other phrasing can pass. A person still approves every email, and the providers are local fakes. The 12 new eval cases were written with the change, so they show that it works as intended, not how often it misses.

## ADR-044 The local app answers only to a loopback host name (2026-12-24)

The local app has no login. `pnpm dev` and `pnpm start` now listen on 127.0.0.1 only, and with `PUBLIC_DEMO` off and `VERCEL` unset the proxy answers 403 `{"error":"forbidden_host"}` unless `Host` is `localhost`, `127.0.0.1` or `[::1]`. It ignores `x-forwarded-host`. The Origin checks in the routes compare with `x-forwarded-host` or, without it, `Host`, so they depend on this. The public demo and Vercel deployments are not affected.
Consequence: a local instance opened through a LAN name or a tunnel is refused. There is no opt-out, because the app is not safe to expose without the demo mode.

## ADR-045 Client keys are keyed hashes, and each limit has its own counters (2026-12-24)

Amends ADR-038. Client keys are an HMAC instead of a plain SHA-256: the space of IPv4 addresses is small enough to match plain hashes. The key is the counter connection string, a secret that all instances share, or a random value per process when the counters are in memory only. Counters restart once when this is deployed.
In memory, page reads and Ask or playbook requests now use separate, bounded maps, so many page readers cannot push out the counter of a client that asks. No migration.

## ADR-046 The SQL guard resolves names, and citations are checked on the final text (2026-12-25)

Amends ADR-018. The guard now tracks the columns of every relation in the query, so `x.name` passes only when `name` is a column of `x`. Before, a name declared anywhere in the query was enough. The budget that limits string growth also counts arrays and rows, and a whole row cannot be used as a value. The read-only role, the 2 s timeout and the result caps were already in place and still apply.
Cost: a few valid shapes are refused with a reason that the model can act on, such as `SELECT a FROM analytics.accounts a`. All 24 legitimate eval queries and the recorded query still pass.
Citations and markup are now cleaned together until neither step changes the text (`cleanCitedText`). Before, removing markup ran after the citation check and could join text into a ticket id that nobody had checked.

## ADR-047 Plan history in the monthly views, and three scoring corrections (2026-12-25)

`mrr_monthly` and `churn_monthly` grouped every past month by the plan an account has today, so an upgrade moved its whole history. They now read the plan of each month from `subscriptions` (migration 0005). Totals across plans do not change. On the seeded data, October 2025 Growth MRR goes from $452,952 to $455,016 and January 2026 from $557,784 to $573,360. An upgrade moves MRR between plans without a movement row, so stock and flows reconcile across plans, not within one.
Scoring: `days_since_activity` is removed, because the generator never produces an idle week and the feature had one value per snapshot date. The heuristic uses failed payments in its place. `early_adoption` is per seat, and an account whose first weeks were not observed gets the training mean plus `has_early_window = 0`, instead of zero. Lift at the top 10% shares tied scores instead of using row order, so the majority model scores 1.0 (was 0.83).
Holdout, before and after: logistic AUC-PR 0.221 and 0.225, heuristic 0.049 and 0.049, lift 3.84 and 3.95, calibration error 0.011 and 0.013. The changes were chosen before they were measured, and measured once. The differences are small, and the heuristic is still a weak baseline.
Known limits, not changed: the calibration error of the majority model is 0.001, so that gate does not separate a good model from a constant one; an account that churns can be positive on both holdout dates.
Consequence: the seed checksum changes, so a deployed database needs a reseed. All recordings and judged evals were made again on 2026-12-25 with unchanged prompts, and each judged suite ran once. Judged suites and playbooks use `claude-sonnet-5-5` and `claude-haiku-5-5`, the models of the earlier scores, so the scores can be compared. The other recordings use the current `sonnet` and `haiku` aliases.
Finding: with `claude-sonnet-5-6`, the current `sonnet` alias, 6 of 13 playbooks failed schema validation after the one retry. The recorded playbooks do not have this problem. Live playbooks need `AI_MODEL_SMART=claude-sonnet-5-5`, which `.env.example` sets, until the prompt or the schema is changed.
