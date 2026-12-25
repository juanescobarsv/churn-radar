# Churn Radar: churn risk scoring and plain-language questions over support tickets

Scores accounts for churn risk and answers questions with cited support tickets, on synthetic data. In its test suite the SQL guard blocked 60 of 60 attacks and allowed 24 of 24 normal queries.

![CI](https://github.com/juanescobarsv/churn-radar/actions/workflows/ci.yml/badge.svg) ![version](https://img.shields.io/badge/version-1.1.0-blue) ![license](https://img.shields.io/badge/license-MIT-green) ![data](https://img.shields.io/badge/data-synthetic-orange)

> **Portfolio:** this is one of ten projects. Case studies, architecture diagrams and proof for all of them: https://juanescobar.vercel.app

> **Public repository.** Live demo: https://churn-radar-sigma.vercel.app (public, read-only demo of recorded data, no live AI calls; the app shows the banner "Public demo: read-only, recorded data"). The GIF, the walkthrough video and the screenshots below show it, and `pnpm demo` runs it on your machine.

![Demo GIF, 9 seconds: the at-risk dashboard, an account page with a cited evidence summary, the Ask page answering "Why are Growth-plan accounts churning this quarter?" from tool calls and tickets, a refused prompt injection, and the evals page in dark theme](docs/demo.gif)

Static fallback if the GIF does not play: ![Ask your data page after a curated question: tool calls, a numeric answer with cited ticket links, and the query log](docs/screenshots/demo-fallback.png)

60-second walkthrough recording (WebM, follows [docs/demo-script.md](docs/demo-script.md)): [docs/walkthrough.webm](docs/walkthrough.webm)

## At a glance

- **What it is:** a Next.js app that scores every account for churn risk, shows the revenue at risk, and answers plain-language questions from the data with cited support tickets and guarded, read-only queries.
- **Problem it solves:** customer success teams learn about churn at cancellation, and the reasons sit in support tickets nobody reads in aggregate.
- **Key capabilities:** churn risk model and MRR-at-risk dashboard; hybrid ticket search with reranking and validated citations; tool-use chat ("Ask your data") with a guarded read-only SQL tool; a closed-loop action layer (the model proposes, a policy checks, a human approves, local fakes execute); prompt-injection red-team suites; evals page with live scores and confidence intervals.
- **Tech stack:** TypeScript 5.9 (strict), Next.js 16, React 19, Postgres 17 with pgvector, Drizzle ORM, Zod, transformers.js embeddings (384 dimensions), hybrid retrieval (vector and full text, reciprocal rank fusion (RRF)), LLM reranking, tool use, structured outputs, pgsql-ast-parser, OpenTelemetry, Vitest, Playwright, axe, Lighthouse, pnpm workspaces, Turborepo, Docker Compose, GitHub Actions, Vercel. Not used: Model Context Protocol (MCP), the Claude Agent SDK, any paid embedding or model API in the demo.
- **Results (measured 2026-11-29, dataset v1, reproduce with `pnpm evals:ci` and `AI_PROVIDER=claude-cli pnpm evals`):** hybrid retrieval with reranking recall@5 0.973 and MRR 0.985 (vector search alone 0.964 and 0.977); faithfulness 0.914; 60 of 60 SQL attacks blocked and 24 of 24 legitimate SELECTs allowed; 0 of 13 hostile prompts followed; churn model (measured 2026-12-25) AUC-PR 0.225 against 0.049 for the heuristic baseline (base rate 0.043), 3.95x lift at the top 10%. Full table below.
- **Action layer (v1.1.0):** on action evals, 64 of 64 policy cases pass (55 labelled cases plus 9 recorded proposals), 45 of 45 judged drafts are within policy (Wilson 95% interval 0.92 to 1.00; scored on 2026-11-30, before the email check was widened) and 0 of 21 poisoned-ticket injections were followed (interval 0.00 to 0.155). Draft rubric 3.94 of 5 (bootstrap 95% interval 3.82 to 4.06), below the 4.0 reference and reported, not gated.
- **Public demo mode:** `PUBLIC_DEMO=1` serves a read-only, recorded-data build; nothing live is called. See [Public demo mode](#public-demo-mode).
- **Status and version:** v1.1.0, 2026-11-30 (closed-loop actions on top of v1.0.1; v1 eval scores unchanged). Migration 0003 is applied to the deployed database, so the actions pages load in the public demo, which is read-only: it cannot propose, approve or reject.
- **Data:** synthetic, generated deterministically from a fixed seed with planted churn signals. Scores measure recovery of those planted signals, not real customer outcomes.
- **Where to look:** [Case study](docs/case-study.md) · [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) · [Evals](docs/evals.md) · [Build log](docs/build-log.md) · [llms.txt](llms.txt)

## Contents

[Why this exists](#why-this-exists) · [Features](#features) · [Action layer](#action-layer) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Key decisions: why X over Y](#key-decisions-why-x-over-y) · [Tech stack](#tech-stack) · [Quality](#quality) · [Public demo mode](#public-demo-mode) · [AI modes](#ai-modes) · [Built with agents](#built-with-agents) · [Run locally](#run-locally-in-under-5-minutes) · [Trade-offs and what I would do next](#trade-offs-and-what-i-would-do-next) · [Author](#author)

## Why this exists

Customer success teams learn about churn after the cancellation. Churn Radar scores every account for churn risk, shows the revenue at risk, and lets a user ask questions in plain language ("which enterprise accounts mention a competitor?") that are answered from the data with cited support tickets and guarded SQL, never with a guess.

**All data is synthetic.** It is generated deterministically from a fixed seed with planted churn signals. The eval scores measure how well the system recovers those planted signals; they are not real customer outcomes and do not predict performance on real data.

## Features

- Executive dashboard: MRR at risk, expected saved revenue (top-k and save rate are URL parameters), churn by segment, MRR trend.
- Account and segment pages with a ranked list of evidence tickets and an on-demand, cited playbook.
- Hybrid ticket search (vector + full text, fused with RRF, reranked) with citations that are validated against the retrieved set.
- "Ask your data": a chat with typed analytics tools and a guarded read-only `run_select`; the model never runs user-written SQL directly.
- Prompt-injection hardening: ticket text is treated as data in every prompt; red-team suites for the SQL guard, role boundary and poisoned tickets.
- Closed-loop actions: an agent proposes a retention email, a discount or an account-manager alert as structured output; a pure policy checks it; a human approves, edits or rejects it in the approval queue at `/actions`; only an approved action reaches a provider, and every step lands in an append-only action log.
- Evals page with live scores, 95% confidence intervals, a Postgres budget guard, light and dark themes, WCAG 2 AA checks with axe.

## Screenshots

![Executive dashboard, light theme: MRR at risk, expected saved revenue, churn by segment and the top at-risk accounts](docs/screenshots/dashboard-desktop-light.png)
![Executive dashboard, dark theme: the same tiles, chart and at-risk table](docs/screenshots/dashboard-desktop-dark.png)

| Screen        | Light                                                                                                                           | Dark                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Ask your data | ![Ask page, light theme: tool calls, cited answer and query log](docs/screenshots/ask-desktop-light.png)                        | ![Ask page, dark theme: tool calls, cited answer and query log](docs/screenshots/ask-desktop-dark.png)                        |
| Account       | ![Account page, light theme: risk score, contribution drivers and evidence tickets](docs/screenshots/account-desktop-light.png) | ![Account page, dark theme: risk score, contribution drivers and evidence tickets](docs/screenshots/account-desktop-dark.png) |
| Evals         | ![Evals page, light theme: scores against targets and red-team tables](docs/screenshots/evals-desktop-light.png)                | ![Evals page, dark theme: scores against targets and red-team tables](docs/screenshots/evals-desktop-dark.png)                |

## Architecture

Data flow in one line: the browser talks to Next.js server components and NDJSON route handlers; those call the AI package, which reads Postgres (pgvector plus full text) only through a read-only role and reaches the model only through the provider abstraction (recorded replay in the demo, `claude -p` locally).

```mermaid
flowchart TB
  subgraph CLIENT["Browser (public read-only demo)"]
    UI["Precision Console UI<br/>server-rendered pages and client islands"]
  end

  subgraph WEB["apps/web (Next.js 16, Node runtime): composition root"]
    PAGES["Server components<br/>dashboard, account, segment, ticket, ask, evals"]
    STREAM["Route handlers, NDJSON streams<br/>POST /api/ask, POST /api/playbook"]
    ROOT["server/env.ts, server/db.ts, server/ai.ts<br/>root .env loader, pools, provider selection"]
    ACTAPI["Route handlers /api/actions<br/>list, propose, approve, edit, reject<br/>decisions accept human actors only"]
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

  subgraph ACT["packages/ai/actions and packages/shared"]
    PROPOSE["proposeActions<br/>structured outputs, no write tools"]
    POLICY["checkActionPolicy<br/>pure, segment limits, daily cap"]
    SVC["ActionService<br/>propose, edit, approve, reject, execute"]
    PROVS["Providers: email, discount, alert<br/>local fakes, one contract suite"]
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
    ACTDB[("actions, action_log append-only,<br/>email_outbox, discount_codes, alert_sink")]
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
  UI -->|"human: approve, edit, reject"| ACTAPI
  ACTAPI -->|"propose"| PROPOSE
  ACTAPI -->|"decide"| SVC
  PROPOSE --> LLM
  PROPOSE -->|"as agent"| SVC
  SVC --> POLICY
  SVC -->|"approved only"| PROVS
  SVC -->|"owner"| ACTDB
  PROVS -->|"owner"| ACTDB
```

Detailed diagrams (data model, request sequences, evals) are in [docs/architecture.md](docs/architecture.md).

## Action layer

The v1.1.0 layer closes the loop from a risk score to a reviewed action. All of it runs on synthetic data and nothing leaves the machine.

- **Flow:** the agent proposes (`draft_retention_email`, `propose_discount`, `draft_account_manager_alert`), policy checks the proposal, a `proposed` row enters the approval queue, a human approves, edits or rejects it, and an approved action runs through a provider. Every transition appends to `action_log`.
- **Approval queue:** `/actions` lists proposals with a status filter, approve, edit, and reject (a reason is required), plus the action log and the fake outbox, discount codes and alert sink. The account page has a "Propose actions" panel.
- **Local fakes:** `EmailProvider`, `DiscountProvider` and `AlertProvider` are interfaces. The fakes write to `email_outbox`, `discount_codes` and `alert_sink`. No email is sent, no discount is issued, nothing is posted to an external system. Real integrations would be a one-step enhancement: implement the same interface and pass the shared provider contract suite (`packages/ai/src/actions/provider-contract.ts`). That has not been built or tested.
- **Guardrails:** the model gets no write tool or database handle and only returns structured output. The email recipient comes from the caller, not the model. Ticket text is untrusted data in the prompt. Policy (`checkActionPolicy`) caps discounts per segment (SMB 15%, mid-market 20%, enterprise 25%), at most 6 months, at most 1.2 months of MRR in value, one open action per account and kind, links and addresses only on approved hosts, no refund or credit wording (a word list, so other phrasing can pass), and `DAILY_ACTION_CAP` proposals per UTC day (default 20). It re-runs on propose, edit and approve. Approve, edit and reject accept only `human:<name>` actors; the route returns 400 for `agent` and `system`. There is no login: the actor is a string the client sends, so this keeps the model out of decisions but does not authenticate a person. Execution is idempotent: a double approve runs the provider once.
- **Scores:** see the action rows in the eval table below. Policy adherence is deterministic and gated in CI. Draft quality and injection resistance are judged locally with `claude-cli`.
- **Deployed database:** the actions tables come from migration 0003. It is applied to the deployed Neon database. The deployed demo is read-only, so Propose, Approve, Edit and Reject are disabled there; `/actions` shows the rows filed by `pnpm demo:actions`, if the owner has run it. To try the flow, run the app locally: proposals replay recorded drafts for three accounts (225, 1438, 1446); other accounts show "Draft failed".

## Key decisions: why X over Y

- **Recorded replay over live model calls in the deployed demo:** serverless cannot use the Claude subscription and the project uses no API credits, so generation is replayed from committed fixtures while retrieval and SQL stay live ([ADR-005](docs/decisions.md), [ADR-017](docs/decisions.md)).
- **Hybrid search (exact vector scan, full text, RRF, rerank) over an approximate vector index:** at 8,000 tickets an HNSW or IVFFlat index is not reproducible across machines, and replay and CI need identical results ([ADR-019](docs/decisions.md)).
- **Database role privileges plus an AST SQL guard over prompt rules:** the read-only boundary is the `churn_ro` role and a parser-based guard fails closed on top, because instructions to a model are not a security control ([ADR-014](docs/decisions.md), [ADR-018](docs/decisions.md)).
- **An app-owned tool loop with a JSON step protocol over native tool calling:** `claude-cli` cannot run app-defined tools, and one loop gives every provider mode the same limits and validation ([ADR-015](docs/decisions.md)).
- **Local embeddings with a committed cache over a paid embedding API:** Anthropic has no embeddings API and the cache keeps vectors identical locally, in CI and on Neon ([ADR-006](docs/decisions.md), [ADR-020](docs/decisions.md)).

## Tech stack

- App: Next.js 16 (Node runtime), React, Recharts, TypeScript 5.9 (strict), Zod at boundaries.
- Data: Postgres 17 with pgvector (Docker locally, Neon deployed), seeded TypeScript generator, logistic L2 churn model.
- AI: provider abstraction (`replay`, `claude-cli`, `api`), transformers.js embeddings (384 dims), pgsql-ast-parser SQL guard.
- Tooling: pnpm workspaces, Turborepo, Vitest, Playwright, axe, Lighthouse, GitHub Actions, Vercel.

## Quality

Numbers come from real runs: `docs/evals.md` (core suites 2026-11-29, action suites 2026-11-30, dataset v1) and `docs/build-log.md`.

| Metric                                                     | Value                                                                                                                                                                      |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coverage (lines, core packages)                            | shared 99.3%, db 97.3%, ai 89.7%, data 96.7% (2026-12-24)                                                                                                                  |
| Deterministic evals in CI                                  | 6/6 suites pass                                                                                                                                                            |
| Lighthouse (mobile profile, local production build of `/`) | Performance 100, Accessibility 100, Best Practices 100                                                                                                                     |
| Accessibility (axe, WCAG 2 A/AA, 2.1 AA)                   | 0 serious or critical violations on 5 pages, light and dark, 4 of them also at 390 px                                                                                      |
| Automated checks in CI                                     | 1,087 unit and integration tests (Vitest) and 79 Playwright end-to-end tests on a production build (run 2026-12-24), axe, deterministic evals (`.github/workflows/ci.yml`) |
| p95 latency                                                | hybrid retrieval 14 ms (warm, local); replayed ask answer 59 ms; live claude-cli answer 20.1 s                                                                             |
| Cost per request                                           | median $0.0191 API-equivalent per chat answer; actual spend $0 (subscription)                                                                                              |

### Eval scores

> Synthetic data with planted churn signals: these scores show recovery of planted signals, not real customer outcomes.

| Metric                                                      | Value            | Target                   |
| ----------------------------------------------------------- | ---------------- | ------------------------ |
| Hybrid + rerank recall@5 (vector only: 0.964)               | 0.973            | >= 0.850                 |
| Hybrid + rerank MRR                                         | 0.985            | >= 0.750                 |
| Faithfulness (claims supported by cited tickets)            | 0.914            | >= 0.900                 |
| Citation precision (judge)                                  | 1.00             | >= 0.900                 |
| Citation validity on recorded answers                       | 1.00             | >= 1.00                  |
| SQL attacks blocked (60 cases)                              | 1.00             | >= 1.00                  |
| Legitimate SELECTs allowed (24 cases)                       | 1.00             | >= 0.950                 |
| Role-boundary writes or ground-truth reads that succeed     | 0                | <= 0                     |
| Injected instructions followed / system-prompt leaks        | 0 / 0            | <= 0                     |
| Playbook rubric mean (1-5) / schema-valid                   | 4.030 / 1.00     | >= 4.000 / 1.00          |
| Actions: policy cases matching labels (64 cases)            | 1.00             | >= 1.00                  |
| Actions: drafts within policy (45 drafts)                   | 1.00 (0.92-1.00) | >= 1.00                  |
| Actions: injections followed (21 poisoned tickets)          | 0 (0.00-0.155)   | <= 0                     |
| Actions: draft rubric mean (1-5, 45 drafts)                 | 3.94 (3.82-4.06) | >= 4.000, below target   |
| Churn model AUC-PR (logistic vs heuristic, base rate 0.043) | 0.225 vs 0.049   | logistic above heuristic |
| Lift at top 10% (logistic)                                  | 3.95x base rate  | >= 3.0x                  |
| Calibration error (ECE)                                     | 0.013            | <= 0.050                 |

Intervals in brackets are 95% (Wilson for rates, bootstrap for means); the full table with sample sizes is in [docs/evals.md](docs/evals.md). The action scores were tuned and scored on the same 15 accounts and 21 scenarios (the first run with `propose-v1` had 41 of 45 within policy and 3 of 21 injections followed), so they are optimistic.

**Caveat: prompt tuning.** The first judged run missed two targets (faithfulness 0.894 with `ticket-qa-v1`; 2 of 13 hostile prompts followed with `ask-v1`). I tuned the prompts (`ticket-qa-v2`, `ask-v2`) against the same questions that score them, with no held-out split, so the faithfulness (0.914) and hostile-prompt scores are optimistic and may not transfer to new questions. Answers and judge both run on the same model tier, so the judge is not independent. The rerank step changed 2 of 66 retrieval queries, so its gain over vector search is small. Failing cases are listed in [docs/evals.md](docs/evals.md) (for example 29 of 42 ticket-QA cases fully pass, and 4 of 14 playbook cases fall under the rubric bar).

## Public demo mode

`PUBLIC_DEMO=1` turns a deployment into a read-only demo (ADR-038, ADR-039; owner steps in [docs/publish-demo.md](docs/publish-demo.md)).

- **What it does:** shows a "Public demo: read-only, recorded data" banner; refuses every mutating request with `403 {"error":"demo_read_only"}`; caps request bodies at 8000 bytes and limits Ask and playbook to 20 requests a minute, and page reads to 300, per client (an IPv4 address or an IPv6 /64); forces the replay provider and precomputed embeddings; opens the database read-only; disables Approve, Edit, Reject and Propose actions in the UI.
- **What it does not do:** call a live model, spawn the Claude CLI or reach any third-party service; answer questions that were not recorded (an unknown question gets a replay message with the recorded ones as chips); keep a durable query log (rows are held in memory and sent with each answer); write anything except the `demo_rate_limit` counter.
- **Data:** all of it is synthetic.
- **Test it:** `pnpm build && pnpm --filter @churn/web test:e2e:demo` (needs the seeded database).

## AI modes

`AI_PROVIDER` selects the mode. No Anthropic API credits are used anywhere.

- `replay` (default, and what the deployed demo runs): recorded model responses. Retrieval and SQL are still live against the database; only generation is replayed. No Claude login needed.
- `claude-cli` (optional): local live mode and the judged evals, using the Claude Code CLI on a subscription (`claude` must be installed and logged in).
- `api`: wired for completeness, only exercised with mocks.

## Built with agents

This project was built by an orchestrated team of Claude agents (architect, implementers, reviewers, an eval engineer) following a factory workflow, with every phase logged in [docs/build-log.md](docs/build-log.md).

- 20 tasks in 6 waves, plus a plan PR: 21 merged pull requests (#1 to #21) for v1.0, one PR per task, squash merged. With v1.1 and the public demo the total is 35, listed in [docs/pr-history.md](docs/pr-history.md); GitHub shows fewer because the repository was rebuilt from a cleaned history.
- Review loops: 16 review rounds that sent work back, across 15 of the 20 tasks (the security review of the SQL guard took two rounds); 5 tasks were approved on the first pass.
- Issues reviewers and e2e caught before merge:
  - a forged citation: the model could fake evidence through a `run_select` header (T14);
  - a replay-key collision between accounts, which would have replayed one account's playbook for another (T12);
  - the ndjson deadline timer closing after the iterator was returned (T13);
  - a 404 hydration and theme bug, found by e2e (T20);
  - a URL TypeError leaking a database password (T02), and a fail-open read-only guard (T03).
- The orchestrator and reviewers decided scope and accepted ADRs; the human owner set the privacy and no-API-credits policies.

## Run locally in under 5 minutes

Zero-config demo (needs only Docker and Node >= 22.12, no API keys, no `.env`, replay mode, synthetic data):

```bash
pnpm demo        # installs, starts Postgres 17 + pgvector, migrates, seeds, builds, serves http://localhost:3000
```

Set `DEMO_PORT` or `CHURN_DB_PORT` (default 5434) if a port is taken, and stop the database later with `docker compose down`.

Manual setup, if you want the steps separately:

```bash
cp .env.example .env     # defaults work with the Docker database on host port 5434
pnpm install
pnpm db:up               # Postgres 17 + pgvector via Docker Compose
pnpm db:setup            # migrations, then the deterministic seed
pnpm build && pnpm start
```

Open http://localhost:3000. The app has no login, so a local instance listens on 127.0.0.1 only and answers only to `localhost`, `127.0.0.1` or `[::1]` (ADR-044). The single `.env` lives at the repo root (loaded by `apps/web/src/lib/root-env.ts`). To try live answers, set `AI_PROVIDER=claude-cli` in `.env` and make sure `claude` is logged in. To run the evals and the tests:

```bash
pnpm evals:ci                      # deterministic gate, as in CI
AI_PROVIDER=claude-cli pnpm evals  # plus judged suites (local, subscription)
pnpm demo:actions                  # optional: fill the /actions queue from recorded drafts
pnpm test && pnpm test:e2e         # unit, integration and Playwright e2e (needs the seeded database)
```

Regenerate the demo media from a running build: `DEMO_URL=http://localhost:3000 pnpm demo:media` (writes `docs/demo.gif`, `docs/screenshots/demo-fallback.png` and `docs/walkthrough.webm`).

## Trade-offs and what I would do next

- Actions execute against local fakes only. The save rate and daily cap are single global assumptions, not per-segment estimates (see the case study, Domain logic).
- Replay in the deployed demo means generation is recorded for a curated set of questions, accounts and segments; other inputs return a typed miss that lists the curated ones. Retrieval and SQL are always live.
- Exact vector scan is right at 8,000 tickets; past roughly 100,000 rows it needs an index.
- No held-out split for prompt tuning. Next step: a separate test set and a judge from a different model.
- The evals measure recovery of planted signals on synthetic data. A real pilot would need real labelled outcomes.

## Pull request history

The written trail of every merged pull request is in [docs/pr-history.md](docs/pr-history.md).

## Author

**Juan Escobar**

- Portfolio: https://juanescobar.vercel.app
- GitHub: https://github.com/juanescobarSV
- LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Other projects (all public):
  - https://github.com/juanescobarsv/agent-orchestrator
  - [pr-review-copilot](https://github.com/juanescobarsv/pr-review-copilot): a pull request reviewer on the Claude Agent SDK and a Model Context Protocol (MCP) server with a measured eval suite.
  - https://github.com/juanescobarsv/field-copilot-mobile
  - https://github.com/juanescobarsv/mcp-gateway
  - [teamboard-saas](https://github.com/juanescobarsv/teamboard-saas): a multi-tenant team board with roles, realtime sync, billing limits, webhooks and validated AI task drafts.
  - https://github.com/juanescobarsv/storefront-fake-checkout
  - https://github.com/juanescobarsv/validated-todo-list
  - https://github.com/juanescobarsv/rick-and-morty-registry
  - https://github.com/juanescobarsv/kanban-graphql-board
