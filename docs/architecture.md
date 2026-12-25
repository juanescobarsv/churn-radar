# Architecture: Churn Radar

Source of truth for scope: `docs/prd.md`. Decisions: `docs/decisions.md` (ADR-001 to ADR-010 from the scaffold, ADR-011 onward from this document). Design system: `docs/design.md` (Precision Console, copied in T01). Task breakdown: `docs/plan.md`.

## 1. Shape of the system

- One Next.js 16 app (`apps/web`) on the Node runtime, one Postgres 17 database with pgvector, no separate API service and no Python.
- All data is synthetic and generated deterministically from a seed. Every page carries a "Synthetic data" badge and a provider-mode badge.
- AI is subscription-only. Every model call goes through `LlmProvider` (`replay`, `claude-cli`, `anthropic-api`, `fake`). The deployed demo runs `replay`; local live mode and evals run `claude-cli`; `anthropic-api` exists but is only exercised with mocks.
- The app owns the tool loop. A provider only turns a prompt into text; tools, limits, validation and logging are identical in every mode.
- Retrieval is always live SQL (also in the deployed demo). Only generation is replayed.
- The database is the last line of defense: everything the chat can read goes through `analytics` views as the `churn_ro` role.
- The repo and the demo are public. The deployed demo is read-only (`PUBLIC_DEMO=1`): mutating requests are refused, and there are no webhooks. Route handlers exist for same-origin streaming and the allowlisted reads.

## 2. Components

```mermaid
flowchart TB
  subgraph CLIENT["Browser (public read-only demo)"]
    UI["Precision Console UI<br/>server-rendered pages and client islands"]
  end

  subgraph WEB["apps/web (Next.js 16, Node runtime): composition root"]
    PAGES["Server components<br/>dashboard, account, segment, ticket, ask, evals"]
    STREAM["Route handlers, NDJSON streams<br/>POST /api/ask, POST /api/playbook"]
    ROOT["server/env.ts, server/db.ts, server/ai.ts<br/>root .env loader, pools, provider selection"]
    SCRIPTS["scripts: db-setup, seed, embed, record, evals"]
  end

  subgraph AI["packages/ai"]
    ASK["Ask loop<br/>max 6 tool calls, JSON step protocol"]
    GEN["Generation<br/>rerank, ticket QA, playbooks"]
    TOOLS["Typed tools and analytics queries (7)"]
    GUARD["Guardrails<br/>SQL guard, read-only executor, query log,<br/>untrusted-data wrapper, citation validator"]
    RETR["Hybrid retrieval<br/>vector and full text, RRF"]
    EMB["EmbeddingProvider<br/>precomputed, local, fake"]
    LLM["LlmProvider<br/>replay, claude-cli, anthropic-api, fake"]
    OPS["Call accounting<br/>ai_calls, budget guard, OTel span"]
    FIX[("Replay fixtures<br/>committed JSON")]
  end

  subgraph DATA["packages/data"]
    GENR["Seeded generator<br/>accounts, billing, usage, tickets"]
    MODEL["Features and churn models<br/>majority, heuristic, logistic L2"]
    SEED["Seed pipeline<br/>checksum, embedding cache, writer"]
  end

  subgraph EVALS["packages/evals"]
    RUNNER["Vitest eval runner<br/>deterministic suites and LLM-judged suites"]
  end

  subgraph PG["Postgres 17 with pgvector (Docker locally, Neon deployed)"]
    BASE[("public: base tables<br/>tickets with tsvector and vector(384)")]
    VIEWS[("analytics: read-only views")]
    LOGS[("ai_calls, query_log, daily_budget")]
  end

  CLAUDE["claude -p (subscription, local only)"]

  UI --> PAGES
  UI --> STREAM
  PAGES --> TOOLS
  PAGES --> RETR
  STREAM --> ASK
  STREAM --> GEN
  ROOT --> LLM
  ROOT --> EMB
  ASK --> LLM
  ASK --> TOOLS
  GEN --> LLM
  GEN --> RETR
  TOOLS --> GUARD
  TOOLS --> RETR
  RETR --> EMB
  RETR -->|"churn_ro"| VIEWS
  GUARD -->|"churn_ro"| VIEWS
  GUARD -->|"owner"| LOGS
  LLM --> OPS
  OPS -->|"owner"| LOGS
  LLM -.->|"replay"| FIX
  LLM -.->|"claude-cli"| CLAUDE
  VIEWS --> BASE
  SCRIPTS --> SEED
  GENR --> MODEL
  MODEL --> SEED
  SEED -->|"owner"| BASE
  RUNNER --> RETR
  RUNNER --> GUARD
  RUNNER --> ASK
  RUNNER --> GEN
  RUNNER --> MODEL
```

## 3. Data flows

### 3.1 Seed: generator to dashboard

Features and scores are computed in TypeScript at seed time, before anything is written, so the dataset checksum covers the scores and the dashboard only reads (ADR-021).

```mermaid
flowchart LR
  P["Params<br/>seed, reference date, effect sizes"] --> G["Generator core<br/>accounts, subscriptions, MRR movements,<br/>payments, weekly usage"]
  G --> TK["Ticket generator<br/>template and paraphrase banks,<br/>error codes, poisoned tickets"]
  G --> F["Point-in-time features<br/>monthly snapshots, 60-day label"]
  TK --> F
  F --> M["Models<br/>majority, heuristic, logistic L2"]
  M --> S["Scores<br/>P(churn), top 5 contributions, expected loss"]
  TK --> EC[("Embedding cache<br/>int8, committed")]
  G --> W["Writer<br/>one transaction"]
  TK --> W
  S --> W
  EC --> W
  G --> C["Checksum<br/>sha256 of canonical rows"]
  TK --> C
  S --> C
  C --> W
  W --> DB[("Postgres with pgvector")]
  DB --> V["analytics views"]
  V --> Q["Typed queries<br/>get_kpis, churn_by_segment, mrr_trend,<br/>top_at_risk, account_detail"]
  Q --> D["Dashboard and account pages"]
  Q --> A["Ask tools"]
```

- The generator is pure: no wall clock, no `Math.random`. "Now" everywhere in the product is `dataset_meta.reference_date`, so "this quarter" is stable.
- The dashboard and the chat call the same typed query functions, so a number in a chat answer always matches the tile it came from.
- Business math is pure and shared: MRR at risk = sum of `p_churn * mrr`; expected saved revenue = sum over the top-k accounts by expected loss of `p_churn * mrr * save_rate`. `k` and `save_rate` are URL parameters shown next to the result.

### 3.2 Hybrid search

```mermaid
flowchart LR
  QY["Query text"] --> E["EmbeddingProvider"]
  QY --> FT["Full-text search<br/>websearch_to_tsquery, ts_rank_cd, top 50"]
  E -->|"vector"| VS["Vector search<br/>exact cosine scan, top 50"]
  E -.->|"no vector available"| FO["Mode: full text only (labelled)"]
  VS --> R["RRF fusion in TypeScript<br/>k = 60, top 20"]
  FT --> R
  FO --> R
  R --> FL{"Above score floor?"}
  FL -->|"no"| NONE["No relevant tickets<br/>no model call, no citations"]
  FL -->|"yes"| RR["Rerank (fast tier)<br/>top 20 to 5, ids must be candidates"]
  RR --> ANS["Tool result or cited answer"]
  ANS --> CV["Citation validator<br/>strips ids outside the retrieved set"]
```

- Both retrievers read `analytics.tickets` as `churn_ro`, with parameterized SQL and a deterministic tie-break on ticket id. At 8,000 tickets the vector search is an exact scan, which keeps results identical on every machine (ADR-019).
- `mode` is one of `vector`, `fts`, `hybrid`, so the eval ablation calls the same function the product uses.
- Rerank failures (invalid output, timeout, replay miss) fall back to fused order and are labelled.
- Page loads never call a model: the account page lists evidence from retrieval alone, and the cited summary is an explicit action.

### 3.3 Ask your data

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser (/ask)
  participant R as POST /api/ask
  participant L as Ask loop
  participant P as LlmProvider
  participant T as Tool dispatcher
  participant G as SQL guard
  participant D as Postgres (churn_ro)
  participant O as Postgres (owner)
  U->>R: question (Zod-validated, length-capped)
  R->>L: runAsk(question, requestId)
  loop until final answer, at most 6 tool calls
    L->>P: complete(system, messages)
    P-->>O: ai_calls row, budget counter
    P-->>L: one JSON object, tool_calls or final
    L->>T: validate args with Zod, dispatch
    opt run_select
      T->>G: model-written SQL
      G-->>T: rejected with reason, or re-serialized SELECT with LIMIT
    end
    T->>D: BEGIN READ ONLY, SET LOCAL statement_timeout, query, ROLLBACK
    T-->>O: query_log row (tool, params or SQL, rows, ms, verdict)
    T-->>L: rows wrapped in a nonce-delimited data block
    L-->>U: tool_call and tool_result events
  end
  L->>L: validate citations against ticket ids returned by tools
  L-->>U: answer_delta, citations, done
```

### 3.4 Record and replay

- `pnpm record --target ask|playbook|evidence|propose` runs the real features against the seeded local database through `claude-cli`, wrapped in a recorder that writes one JSON file per target under `packages/ai/src/llm/fixtures/`.
- A fixture is keyed by session identity, not by prompt bytes: `sha256(feature | promptVersion | input | step)`, where `input` is the normalized user-level input (the question, `account:<id>`, `segment:<key>`, or the search query plus filters). Tool results are never part of the key, so replay does not depend on byte-identical SQL output (ADR-017).
- In replay the loop still executes every recorded tool call live against the database. The recorded final answer is then checked by the citation validator against the live results.
- Each fixture stores `datasetChecksum`, `promptVersion`, provider, model and `recordedAt`. CI fails if a fixture's checksum or prompt version is stale, or if any curated input does not replay to completion.
- The recorder also saves the embedding of every search query it sees to `packages/data/embeddings/queries.recorded.json`; the seed loads those into `query_embeddings`, which is what the `precomputed` embedding provider reads in the deployed demo.
- A replay miss is a typed error carrying the curated inputs for that feature; the UI explains replay mode and offers them.

### 3.5 Actions (v1.1.0)

```mermaid
flowchart LR
  AGENT["Agent proposal<br/>proposeActions, structured output<br/>always actor agent"]
  POLICY{"checkActionPolicy<br/>pure, shared"}
  QUEUE[("actions: proposed")]
  HUMAN["Human at /actions<br/>approve, edit, reject<br/>actor human:name only"]
  SVC["ActionService<br/>row lock, one transaction per transition"]
  PROV["Providers<br/>EmailProvider, DiscountProvider, AlertProvider<br/>local fakes"]
  OUT[("email_outbox, discount_codes, alert_sink")]
  LOG[("action_log<br/>append-only")]
  REFUSED["Refused with policy codes"]

  AGENT --> POLICY
  POLICY -->|"allowed"| QUEUE
  POLICY -->|"violation"| REFUSED
  QUEUE --> HUMAN
  HUMAN -->|"edit: policy again"| POLICY
  HUMAN -->|"approve: policy again"| SVC
  HUMAN -->|"reject with reason"| SVC
  SVC -->|"approved only, idempotent per action id"| PROV
  PROV --> OUT
  AGENT -.-> LOG
  SVC --> LOG
  PROV --> LOG
```

- The model returns a payload only. It holds no write tool and no database handle, and the email recipient is passed by the caller. Ticket text enters the prompt as untrusted data.
- Statuses: `proposed` to `approved` or `rejected`, then `approved` to `executed` or `failed`. Other transitions are refused. A proposal is keyed per account, kind and UTC day, and takes an advisory lock so the daily cap (`DAILY_ACTION_CAP`, default 20) and the one-open-action rule hold under parallel calls.
- Migration 0003 adds `actions`, `action_log`, `email_outbox`, `discount_codes` and `alert_sink`. It is applied to the deployed database.
- A real provider implements the same interface and must pass `packages/ai/src/actions/provider-contract.ts`, the suite the fakes already pass. No real integration exists.

## 4. Package layout

pnpm workspaces and Turborepo (ADR-001, ADR-011). Dependency direction is strict: `shared <- db <- ai <- data <- evals`. `apps/web` may import all of them; packages never import the app.

```text
apps/web                 @churn/web     Next.js app and composition root
  src/app/**                            routes (section 7)
  src/components/shell/**               app shell (sidebar, header, badges, theme)
  src/components/ui/**                  Precision Console primitives
  src/components/ai/**                  SafeMarkdown, CitationLink, replay notice
  src/components/charts/**              Recharts wrappers bound to tokens
  src/features/<area>/**                dashboard, accounts, ask, evals (UI and server code per area)
  src/server/{env,db,ai}.ts             Zod env, pools, provider selection
  src/lib/root-env.ts                   the only .env loader (unchanged from the scaffold)
  src/lib/ndjson.ts                     stream helpers (server and client)
  scripts/*.ts                          CLI entrypoints: db-setup, seed, embed, record, evals
  drizzle.config.ts                     points at packages/db
  e2e/*.spec.ts                         Playwright, replay mode
packages/shared          @churn/shared  Zod contracts and pure helpers, client-safe, one file per area
packages/db              @churn/db      Drizzle schema, migrations, pool factories, role sync, test helpers
packages/ai              @churn/ai      llm, guard, embeddings, retrieval, tools, generation, ask, record, ops
packages/data            @churn/data    generator, tickets, model, seed, embeddings/ (committed artifacts)
packages/evals           @churn/evals   dataset/v1, suites, results, report (created in T18)
```

Rules that keep parallel work conflict-free:

- Packages are env-free libraries. They never read `process.env` or load `.env`; they take URLs, pools and config as arguments. Only `apps/web` loads env, through `src/lib/root-env.ts`, and every CLI is a thin file in `apps/web/scripts/` that loads env and calls a package function.
- No shared barrels. `@churn/ai`, `@churn/data` and `@churn/shared` use wildcard subpath exports (`@churn/ai/guard`, `@churn/shared/citations`), so two tasks never edit the same index file.
- Dependency freeze: T02 installs every planned dependency. After T02 only T18 touches a `package.json` or the lockfile.
- Packages compile with `tsc` to `dist` (same pattern as `@churn/shared`); Turborepo's `^build` orders them. `apps/web/vercel.json` builds workspace dependencies before `next build`.

## 5. Database

Postgres 17 with pgvector. Locally: Docker Compose on host port `${CHURN_DB_PORT:-5434}` (5432 belongs to another project). Deployed: Neon. One driver everywhere: `pg` (ADR-028).

### 5.1 Base tables (`public`)

- `dataset_meta`: single row. `seed`, `reference_date`, `generator_version`, `checksum`, `embedding_model`, `counts` (jsonb), `seeded_at`.
- `accounts`: `id` (int, shown as `A-0001`), `name`, `segment` (smb, mid_market, enterprise), `plan` (starter, growth, scale), `industry`, `region`, `seats`, `mrr_cents`, `signup_date`, `churned_at`, `csm`.
- `subscriptions`: `id`, `account_id`, `plan`, `seats`, `mrr_cents`, `started_at`, `ended_at`.
- `mrr_movements`: `id`, `account_id`, `month`, `kind` (new, expansion, contraction, churn), `delta_cents`, `mrr_after_cents`.
- `payments`: `id`, `account_id`, `due_date`, `amount_cents`, `status` (paid, failed, recovered), `attempts`.
- `usage_weekly`: primary key (`account_id`, `week_start`); `active_users`, `sessions`, `key_actions`, `exports`.
- `tickets`: `id` (int, shown as `T-01234`), `account_id`, `created_at`, `channel`, `priority`, `status`, `subject`, `body`, `tsv` (generated `tsvector`, GIN index), `embedding vector(384)` (no ANN index, ADR-019).
- `query_embeddings`: `query_hash` (pk), `query_text`, `embedding vector(384)`, `source` (recorded, eval).
- `account_features`: primary key (`account_id`, `snapshot_date`); `features` (jsonb of named numeric features), `label_churn_60d` (null for the current snapshot), `split` (train, holdout, current).
- `model_versions`: `id`, `kind` (majority, heuristic, logistic), `feature_names`, `coefficients`, `intercept`, `means`, `stds`, `l2`, `metrics` (AUC-PR, lift at 10%, ECE), `trained_through`, `is_active`.
- `account_scores`: primary key (`account_id`, `model_version_id`); `snapshot_date`, `p_churn`, `risk_band`, `contributions` (top 5), `mrr_cents`, `expected_loss_cents`.
- Ground truth, never exposed to the chat: `account_truth` (`account_id`, `signal`, `strength`, `is_decoy`) and `ticket_truth` (`ticket_id`, `theme`, `phrasing`, `poison_kind`). Evals resolve labels from these.
- Operational: `ai_calls` (`id`, `request_id`, `feature`, `provider`, `model`, `prompt_version`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `latency_ms`, `est_cost_usd`, `status`, `error_code`, `bucket`, `created_at`), `query_log` (`id`, `request_id`, `tool`, `params`, `sql`, `row_count`, `duration_ms`, `verdict` (allowed, rejected, refused, error, timeout), `reason`, `created_at`), `daily_budget` (primary key (`day`, `bucket`); `calls`, `est_cost_usd`).
- No prompt text or ticket text is stored in `ai_calls` or in OTel spans.

### 5.2 Views (`analytics`)

The complete list lives in one constant, `ANALYTICS_VIEWS` in `@churn/db`, which is also the SQL guard's relation allowlist.

- Pass-through, without ground-truth columns (T03): `analytics.accounts`, `analytics.tickets` (includes `tsv` and `embedding`), `analytics.usage_weekly`, `analytics.payments`.
- Aggregates (T11): `analytics.account_scores` (active model only), `analytics.mrr_monthly` (month, segment, plan, MRR and movement totals), `analytics.churn_monthly` (month, segment, plan, accounts at start, churned, churn rate). The plan is the one the account had in that month, not the one it has today (ADR-047).

### 5.3 Roles and connections

- Owner (`DATABASE_URL`): migrations, seed, and the app's own writes to `ai_calls`, `query_log`, `daily_budget` and the actions tables. It is never used to run a tool query.
- `churn_ro` (`DATABASE_URL_READONLY`): `USAGE` on schema `analytics` and `SELECT` on its views (default privileges cover views added later). On `public` it has `SELECT` on `actions` and `action_log` only (migration 0003), and the SQL guard does not allow those tables to the chat. No `CREATE`, no `TEMPORARY`. Role defaults: `default_transaction_read_only = on`, `statement_timeout = 2s`.
- Privileges are the boundary, not the settings: a session could switch `default_transaction_read_only` off, so writes must fail on permissions alone, and the guard's function allowlist blocks `set_config` (ADR-014).
- Every tool query runs as `BEGIN TRANSACTION READ ONLY`, `SET LOCAL statement_timeout`, the query, `ROLLBACK`. This holds on a pooled Neon connection, where session settings do not persist.
- `createReadonlyPool` and `server/env.ts` both reject a read-only URL whose user is not `churn_ro`, and nothing falls back to the owner URL.
- The migration creates `churn_ro` without a password. `pnpm db:migrate` then sets the role password from the read-only URL, so no credential is ever committed.

## 6. AI layer

### 6.1 Provider contract (`@churn/ai/llm`)

```ts
type ProviderName = "replay" | "claude-cli" | "anthropic-api" | "fake";
type Feature = "rerank" | "ticket_qa" | "playbook" | "propose" | "ask" | "judge";
type ModelTier = "fast" | "smart"; // haiku | sonnet

interface LlmRequest {
  feature: Feature;
  tier: ModelTier;
  promptVersion: string;
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  maxOutputTokens: number;
  replay: { input: string; step: number }; // session identity (ADR-017)
  requestId: string;
  bucket: "app" | "eval";
}

interface LlmResponse {
  text: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens?: number };
  model: string;
  provider: ProviderName;
  latencyMs: number;
}

interface LlmProvider {
  readonly name: ProviderName;
  complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse>;
}
```

- Typed errors: `LlmError` with `code` in `cli_missing`, `cli_timeout`, `cli_exit`, `api_error`, `replay_miss`, `invalid_output`, `budget_exhausted`, `live_disabled_in_ci`.
- `completeStructured(provider, req, schema)` extracts the first JSON object, validates it with Zod, retries once with the validation error, then fails with `invalid_output`.
- Providers return whole responses. Streaming to the browser happens at the event level (section 6.4); replay emits the recorded answer in at most 24 chunks with `REPLAY_CHUNK_DELAY_MS` between them.
- `claude-cli` (ADR-016): `spawn` without a shell, prompt on stdin, neutral working directory, built-in tools and MCP disabled, one turn, 60 s timeout with kill, and `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY_DEMO` removed from the child environment so a call can never bill an API key.
- Live providers refuse to run when `CI` is set. CI makes no live model calls.
- `withAccounting(provider)` wraps the live providers in the app and in the judged evals: budget check, one `ai_calls` row, one OTel span, API-equivalent cost from a dated price table.

### 6.2 Features

- Rerank (fast): query and 20 fused candidates in, ordered top 5 with scores out. Ids outside the candidate set are dropped.
- Ticket Q&A (smart): query and up to 5 tickets in, answer with `[T-01234]` citations out. Used for the on-demand evidence summary on the account page and for the faithfulness evals. No tickets means a fixed "no relevant tickets" answer without a model call.
- Playbook (smart): account or segment features plus evidence tickets in, a Zod `Playbook` out (diagnosis, evidence, actions with owner and timing, expected impact, risks, assumptions). Money figures are computed by the server and overwrite whatever the model wrote (ADR-025).
- Ask your data (smart): the tool loop in 3.3.
- Judge (smart): evals only, never replayed, bucket `eval`.

### 6.3 Tool loop protocol (ADR-015)

Each model turn must be exactly one JSON object, one of:

```text
{"type":"tool_calls","calls":[{"tool":"churn_by_segment","args":{"dimension":"plan","period":"quarter"}}]}
{"type":"final","answer":"Growth churn rose to ... [T-01234]","refusal":false}
```

- At most 3 calls per turn and 6 tool calls per request; after that the loop demands a final answer.
- Invalid JSON gets one repair retry. Unknown tools, invalid arguments and guard rejections come back to the model as error results with the reason and count toward the cap.
- Tools: `get_kpis`, `churn_by_segment`, `mrr_trend`, `top_at_risk`, `account_detail`, `search_tickets`, `run_select`. Inputs and outputs are Zod schemas in `@churn/shared/tools`; the prompt's tool catalogue is rendered from those schemas.
- Tool results sent to the model are capped (20 rows, ticket bodies cut to 400 characters) to hold latency and the API-equivalent cost target.
- A refusal (`refusal: true`) writes a `query_log` row with verdict `refused`; a guard rejection writes one with verdict `rejected`. That is what the demo's "blocked attempt" shows.

### 6.4 Stream events (`@churn/shared/stream`)

`tool_call`, `tool_result` (rows, ms, verdict, executed SQL for `run_select`), `notice` (`fts_only`, `rerank_skipped`, `replay`), `answer_delta`, `citations` (valid and stripped ids), `section` (playbooks), `error` (typed code), `done` (request id, usage and, in the public demo, the request's query log rows). Transport is NDJSON over a POST route handler (ADR-022).

### 6.5 Guardrails (PRD numbering)

1. User text only reaches the model. No user string is ever concatenated into SQL; the model acts only through typed tools.
2. `run_select` takes model-written SQL only. `guardSelect` parses it with `pgsql-ast-parser`, fails closed on anything it cannot parse, allows exactly one `SELECT` over `analytics` views in `ANALYTICS_VIEWS` (CTE names aside), allowlisted unqualified functions only, qualified names only when they are columns of that relation, a statement-wide budget for joined strings, arrays and rows, no `INTO`, no locking clause, no DML in CTEs, no aggregate that collects rows into one cell. The executor also has its own deadline, because `statement_timeout` does not cover reading the result. The SQL that runs is the re-serialized AST wrapped in an outer `LIMIT`, never the model's string (ADR-018).
3. `churn_ro` and the read-only transaction are the backstop (5.3). Every tool query is written to `query_log`.
4. Ticket bodies and tool results are wrapped by `wrapUntrusted` in blocks whose delimiters carry a per-request nonce, and the system prompt says they are data. The seed plants at least 10 poisoned tickets of four kinds.
5. Citations must be ids returned by tools in the same request; others are stripped and reported. Model output renders through `SafeMarkdown`: no raw HTML, no images, relative links only. Ticket text is always escaped.
6. Limits: 6 tool calls, per-feature output token caps, daily budget, CLI timeout, route deadline.

### 6.6 Failure modes

- No relevant tickets: retrieval returns `belowFloor`; the answer says so and cites nothing.
- Invalid structured output: one repair retry, then `invalid_output` shown as an error state.
- CLI missing, timed out or failed: typed error; the UI offers the recorded answer (`forceReplay`, one direction only: live to replay).
- Budget exhausted: live calls refused with a clear message; replay keeps working.
- Replay miss: explanation plus the curated inputs. A search without a precomputed query vector runs full text only and is labelled.
- Guard rejection: the model gets the reason and can retry through typed tools within the cap.

### 6.7 Embeddings

- `EmbeddingProvider` (384 dims): `local` (`@huggingface/transformers`, `Xenova/all-MiniLM-L6-v2`, loaded by dynamic import only), `precomputed` (lookup in `query_embeddings` by normalized-text hash; a miss returns null), `fake` (deterministic hash, tests).
- Ticket embeddings come from a committed, content-addressed int8 cache (`packages/data/embeddings/`), refreshed by `pnpm embed` with the local model. Seeding therefore needs no model download and gives bit-identical vectors locally, in CI and on Neon (ADR-020).
- `@huggingface/transformers` and `onnxruntime-node` are excluded from the Vercel function bundle; the deployed demo uses `precomputed`.

## 7. Routes

- `/`: exec dashboard. KPI tiles, churn and MRR trend, risk by segment, top at-risk table, outreach capacity and save rate as `?k=&save=`.
- `/accounts/[id]`: score, top 5 feature contributions, ticket evidence from hybrid search (no model call on load), an on-demand cited summary, playbook panel.
- `/segments/[key]`: segment KPIs, top accounts, segment playbook.
- `/tickets/[id]`: ticket detail, the target of every citation link.
- `/ask`: curated questions, free text, tool-call waterfall, answer with citations, query log panel.
- `/actions`: approval queue (status filter, approve, edit, reject), action log, outbox, discount codes and alert sink. The account page has a "Propose actions" panel.
- `/evals`: committed eval results (score against target, ablation table, per-case pass or fail heatmap, provider, model and date).
- `POST /api/ask`, `POST /api/playbook`: same-origin NDJSON streams with Zod-validated bodies and a server deadline.
- `/api/actions` (list, detail, propose, approve, edit, reject): same-origin, size-capped, Zod-validated; decisions accept only `human:<name>` actors.
- `not-found`, `error`, `global-error`, per-route `loading`, `opengraph-image` (T20).
- There is no ticket search page; free-text ticket search happens in `/ask` through `search_tickets` (ADR-026). No app-level auth (ADR-010); `X-Robots-Tag: noindex` is on every response except when `PUBLIC_DEMO=1` (`next.config.ts`), which also sets the security headers on every response.

## 8. Environment variables

One `.env` at the repo root, loaded by `apps/web/src/lib/root-env.ts`, validated by `apps/web/src/server/env.ts`. `.env.example` documents all of them.

- `DATABASE_URL`: owner connection. Migrations, seed, app log tables.
- `DATABASE_URL_READONLY`: must be the `churn_ro` role. All analytics reads, retrieval and tools.
- `DATABASE_URL_TEST`, `DATABASE_URL_TEST_READONLY`: server used by integration tests, which get one disposable database per package (`churn_test_<package>`). Tests never use the two variables above.
- `AI_PROVIDER`: `replay` (default), `claude-cli`, `api`.
- `AI_MODEL_FAST` (default `haiku`), `AI_MODEL_SMART` (default `sonnet`; `.env.example` pins `claude-sonnet-5-5`, see ADR-047).
- `CLAUDE_CLI_PATH` (default `claude`), `CLAUDE_CLI_TIMEOUT_MS` (default 60000).
- `ANTHROPIC_API_KEY_DEMO`: only for `AI_PROVIDER=api`; never required, never passed to the CLI.
- `EMBEDDING_PROVIDER`: `precomputed` (default), `local`, `fake`.
- `EMBEDDINGS_FROZEN`: `1` makes the seed fail on an embedding cache miss (CI).
- `DAILY_LLM_CALL_LIMIT` (default 300), `DAILY_LLM_CALL_LIMIT_EVAL` (default 2000), `DAILY_BUDGET_USD` (default 2, API-equivalent estimate).
- `REPLAY_CHUNK_DELAY_MS` (default 8; 0 in tests).
- `OTEL_EXPORTER_OTLP_ENDPOINT`: unset means no exporter is loaded.
- `CHURN_DB_PORT` (default 5434): host port for Docker Compose.
- `PUBLIC_DEMO`: `1` turns the deployment into the read-only demo (ADR-038, ADR-039).
- `DATABASE_URL_RATELIMIT`: role for the demo's request counter; unset means counters in memory per instance.
- `SEED_ALLOW_REMOTE`: must be `1` to seed a non-local host (Neon at ship time).
- `SEEDED_DB`: `1` enables test suites that need the fully seeded database (CI).
- `DAILY_ACTION_CAP` (default 20): proposals per UTC day.
- `E2E_PORT` (default 3100).

## 9. Observability, cost and budget

- One `ai_calls` row per live provider call, grouped by `request_id`, so cost per chat answer is a sum over a request. Replay calls and `pnpm record` write no row.
- Cost is an API-equivalent estimate from a dated price table in `@churn/ai/ops`; actual spend is $0.
- One OTel span per call through `@opentelemetry/api`. The SDK and OTLP exporter are registered in `instrumentation.ts` only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- Budget guard (ADR-024): atomic reserve on `daily_budget` per (day, bucket) before every live call. Limits are calls per day and estimated USD per day. The reserve holds an estimate (full output allowance plus the prompt) and the settle replaces it with the actual cost on the day of the reservation. Buckets: `app`, `eval`. Replay is exempt.

## 10. Testing and evals

- Unit and integration: Vitest in every package. Database tests use that package's test database with a small fixture dataset from `@churn/db/testing` and fake embeddings. The fake provider is the default in tests.
- E2E: Playwright, three main flow specs (`exec-dashboard`, `account-playbook`, `ask-data`) plus specs for actions, accessibility, pages, the shell, failure handling and the local host check, production build, seeded database, `AI_PROVIDER=replay`, `EMBEDDING_PROVIDER=precomputed`.
- Deterministic evals gate CI: retrieval without rerank (vector, full text, hybrid), SQL guard corpus, role-level write attempts, citation validity on recorded answers, churn metrics, action policy adherence, seed checksum, and a threshold check on committed LLM-judged scores.
- LLM-judged evals run locally through `claude-cli` in the `eval` bucket: rerank row of the ablation, faithfulness, citation precision, injection, playbook rubric. Results are committed with provider, model and date and rendered to `docs/evals.md` and `/evals`.
- Eval labels are selectors over the ground-truth tables, not hard-coded ticket ids, so datasets survive a regenerated seed (ADR-027).

Where each PRD metric is measured:

- Retrieval recall@5, MRR, ablation: T18 suites over T08 and T12.
- Faithfulness, citation precision, playbook rubric, injection: T18 judged suites. Citation validity: T07 validator, checked in T14 and T18.
- SQL guard and role-level writes: T07 unit tests, T03 role tests, T18 corpus.
- Churn AUC-PR, lift, ECE: T05 metrics, asserted on the default seed in T09, reported in T18.
- Latency (retrieval p95, replay p95, live p95) and cost per answer: T18 report from timings and `ai_calls`.
- Lighthouse and accessibility: T15 for the dashboard budget, T20 for measurement and fixes.
- Coverage on core logic: T19 thresholds. E2E 3 of 3: T15, T16, T17. Seed determinism: T09.
- Run locally in 6 commands: `pnpm install`, `cp .env.example .env`, `pnpm db:up`, `pnpm db:setup`, `pnpm build`, `pnpm start` (scripts from T02, verified in the docs phase).

## 11. Deployment and privacy

- Vercel project with root `apps/web`, a public read-only demo (ADR-009 records the original Deployment Protection decision). `vercel.json` builds workspace packages first. Environment: `AI_PROVIDER=replay`, `EMBEDDING_PROVIDER=precomputed`, `DATABASE_URL`, `DATABASE_URL_READONLY` (a `churn_ro` URL with a generated password), `DATABASE_URL_RATELIMIT` and `PUBLIC_DEMO=1`. In the demo `DATABASE_URL` is a role that can only read (`docs/publish-demo.md`).
- Neon is seeded from the same commit as the deployment: `SEED_ALLOW_REMOTE=1 EMBEDDINGS_FROZEN=1 pnpm db:setup`. Because the dataset, the embedding cache and the fixtures are all committed, the deployed demo answers exactly what was recorded.
- Outbound network calls: none in the deployed app. Locally, `claude-cli` prompts (which include synthetic ticket text) and the one-time model download when `EMBEDDING_PROVIDER=local` or `pnpm embed` runs. OTLP export only if the endpoint is set.
- Node 22 per ADR-004 (the PRD mentions 24); CI reads `.nvmrc`.

## 12. Decision index

ADR-011 packages and dependency direction. ADR-012 plan sizing. ADR-013 local Postgres port and test databases. ADR-014 read-only boundary. ADR-015 tool-loop protocol. ADR-016 claude-cli invocation. ADR-017 replay keying. ADR-018 SQL guard parser. ADR-019 retrieval. ADR-020 embedding cache. ADR-021 scoring at seed time. ADR-022 streaming transport. ADR-023 UI stack and charts. ADR-024 budget guard. ADR-025 server-computed money. ADR-026 routes and scope trims. ADR-027 eval design. ADR-028 driver and Vercel build. ADR-034 closed-loop actions. ADR-035 append-only log and idempotent execution. ADR-036 pure policy and provider fakes. ADR-037 human-only decisions. ADR-038 and ADR-039 public demo guard and isolation. ADR-040 demo query log. ADR-041 KPI churn rate. ADR-042 Ask stream end. ADR-043 email policy. ADR-044 local host check. ADR-045 demo client keys and counters.
