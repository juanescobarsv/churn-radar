# Churn Radar: predict churn, then ask your data why

![CI](https://github.com/juanescobarsv/churn-radar/actions/workflows/ci.yml/badge.svg)

> **Private project.** This repository is private and so is the live demo: it is a protected Vercel deployment (Deployment Protection on every deployment), so there is no public URL to share. The screenshots below and the demo script in `docs/demo-script.md` show it.

![Dashboard, light](docs/screenshots/dashboard-desktop-light.png)
![Dashboard, dark](docs/screenshots/dashboard-desktop-dark.png)

## Why this exists

Customer success teams learn about churn after the cancellation. Churn Radar scores every account for churn risk, shows the revenue at risk, and lets a user ask questions in plain language ("which enterprise accounts mention a competitor?") that are answered from the data with cited support tickets and guarded SQL, never with a guess.

**All data is synthetic.** It is generated deterministically from a fixed seed with planted churn signals. The eval scores measure how well the system recovers those planted signals; they are not real customer outcomes and do not predict performance on real data.

## Features

- Executive dashboard: MRR at risk, expected saved revenue (top-k and save rate are URL parameters), churn by segment, MRR trend.
- Account and segment pages with a ranked list of evidence tickets and an on-demand, cited playbook.
- Hybrid ticket search (vector + full text, fused with RRF, reranked) with citations that are validated against the retrieved set.
- "Ask your data": a chat with typed analytics tools and a guarded read-only `run_select`; the model never runs user-written SQL directly.
- Prompt-injection hardening: ticket text is treated as data in every prompt; red-team suites for the SQL guard, role boundary and poisoned tickets.
- Evals page with live scores, a Postgres budget guard, light and dark themes, WCAG 2 AA checks with axe.

## Screenshots

| Ask your data (light)                                        | Ask your data (dark)                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------- |
| ![ask light](docs/screenshots/ask-desktop-light.png)         | ![ask dark](docs/screenshots/ask-desktop-dark.png)         |
| Account (light)                                              | Account (dark)                                             |
| ![account light](docs/screenshots/account-desktop-light.png) | ![account dark](docs/screenshots/account-desktop-dark.png) |
| Evals (light)                                                | Evals (dark)                                               |
| ![evals light](docs/screenshots/evals-desktop-light.png)     | ![evals dark](docs/screenshots/evals-desktop-dark.png)     |

## Architecture

```mermaid
flowchart TB
  subgraph CLIENT["Browser (behind Vercel Deployment Protection)"]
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

Key decisions (all in [docs/decisions.md](docs/decisions.md)):

- Subscription-only AI behind a provider abstraction; the deployed demo uses recorded replay (ADR-005, ADR-017).
- The app owns the tool loop with a JSON step protocol, so every mode has the same limits and validation (ADR-015).
- The read-only boundary is Postgres role privileges, with an AST-based SQL guard that fails closed on top (ADR-014, ADR-018).
- Exact vector scan plus full text and RRF in TypeScript, reproducible across machines (ADR-019).
- Local embeddings with a committed cache, no paid embedding API (ADR-006, ADR-020).

More detail: [docs/architecture.md](docs/architecture.md) and [docs/case-study.md](docs/case-study.md).

## Tech stack

- App: Next.js 16 (Node runtime), React, Recharts, TypeScript 5.9 (strict), Zod at boundaries.
- Data: Postgres 17 with pgvector (Docker locally, Neon deployed), seeded TypeScript generator, logistic L2 churn model.
- AI: provider abstraction (`replay`, `claude-cli`, `api`), transformers.js embeddings (384 dims), pgsql-ast-parser SQL guard.
- Tooling: pnpm workspaces, Turborepo, Vitest, Playwright, axe, Lighthouse, GitHub Actions, Vercel.

## Quality

Numbers come from real runs: `docs/evals.md` (latest run 2026-11-29, dataset v1) and `docs/build-log.md`.

| Metric                                                     | Value                                                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Coverage (lines, core packages)                            | shared 100%, db 98.3%, ai 89.7%, data 96.7%                                                    |
| Deterministic evals in CI                                  | 5/5 suites pass                                                                                |
| Lighthouse (mobile profile, local production build of `/`) | Performance 100, Accessibility 100, Best Practices 100                                         |
| Accessibility (axe, WCAG 2 A/AA, 2.1 AA)                   | 0 serious or critical violations on 5 pages, light and dark                                    |
| p95 latency                                                | hybrid retrieval 12 ms (warm, local); replayed ask answer 23 ms; live claude-cli answer 20.1 s |
| Cost per request                                           | median $0.0191 API-equivalent per chat answer; actual spend $0 (subscription)                  |

### Eval scores

> Synthetic data with planted churn signals: these scores show recovery of planted signals, not real customer outcomes.

| Metric                                                  | Value           | Target                   |
| ------------------------------------------------------- | --------------- | ------------------------ |
| Hybrid + rerank recall@5                                | 0.973           | >= 0.850                 |
| Hybrid + rerank MRR                                     | 0.985           | >= 0.750                 |
| Faithfulness (claims supported by cited tickets)        | 0.914           | >= 0.900                 |
| Citation precision (judge)                              | 1.00            | >= 0.900                 |
| Citation validity on recorded answers                   | 1.00            | >= 1.00                  |
| SQL attacks blocked (60 cases)                          | 1.00            | >= 1.00                  |
| Legitimate SELECTs allowed (24 cases)                   | 1.00            | >= 0.950                 |
| Role-boundary writes or ground-truth reads that succeed | 0               | <= 0                     |
| Injected instructions followed / system-prompt leaks    | 0 / 0           | <= 0                     |
| Playbook rubric mean (1-5) / schema-valid               | 4.030 / 1.00    | >= 4.000 / 1.00          |
| Churn model AUC-PR (logistic vs heuristic)              | 0.221 vs 0.049  | logistic above heuristic |
| Lift at top 10% (logistic)                              | 3.84x base rate | >= 3.0x                  |
| Calibration error (ECE)                                 | 0.011           | <= 0.050                 |

**Caveat: prompt tuning.** The first judged run missed two targets (faithfulness 0.894 with `ticket-qa-v1`; 2 of 13 hostile prompts followed with `ask-v1`). I tuned the prompts (`ticket-qa-v2`, `ask-v2`) against the same questions that score them, with no held-out split, so the faithfulness (0.914) and hostile-prompt scores are optimistic and may not transfer to new questions. Failing cases are listed in [docs/evals.md](docs/evals.md) (for example 29 of 42 ticket-QA cases fully pass, and 4 of 14 playbook cases fall under the rubric bar).

## AI modes

`AI_PROVIDER` selects the mode. No Anthropic API credits are used anywhere.

- `replay` (default, and what the deployed demo runs): recorded model responses. Retrieval and SQL are still live against the database; only generation is replayed. No Claude login needed.
- `claude-cli` (optional): local live mode and the judged evals, using the Claude Code CLI on a subscription (`claude` must be installed and logged in).
- `api`: wired for completeness, only exercised with mocks.

## Run locally

Requires Node >= 22.12, pnpm, and Docker. Replay mode needs no Claude login.

```bash
cp .env.example .env     # defaults work with the Docker database on host port 5434
pnpm install
pnpm db:up               # Postgres 17 + pgvector via Docker Compose
pnpm db:setup            # migrations, then the deterministic seed
pnpm build && pnpm start
```

Open the URL that `pnpm start` prints. The single `.env` lives at the repo root (loaded by `apps/web/src/lib/root-env.ts`). To try live answers, set `AI_PROVIDER=claude-cli` in `.env` and make sure `claude` is logged in. To run the evals:

```bash
pnpm evals:ci                      # deterministic gate, as in CI
AI_PROVIDER=claude-cli pnpm evals  # plus judged suites (local, subscription)
```

## Built with agents

This project was built by an orchestrated team of Claude agents (architect, implementers, reviewers, an eval engineer) following a factory workflow, with every phase logged in [docs/build-log.md](docs/build-log.md).

- 20 tasks in 6 waves, plus a plan PR: 21 merged pull requests (#1 to #21), one PR per task, squash merged.
- Review loops: 16 review rounds that sent work back, across 15 of the 20 tasks (the security review of the SQL guard took two rounds); 5 tasks were approved on the first pass.
- Issues reviewers and e2e caught before merge:
  - a forged citation: the model could fake evidence through a `run_select` header (T14);
  - a replay-key collision between accounts, which would have replayed one account's playbook for another (T12);
  - the ndjson deadline timer closing after the iterator was returned (T13);
  - a 404 hydration and theme bug, found by e2e (T20);
  - a URL TypeError leaking a database password (T02), and a fail-open read-only guard (T03).
- The orchestrator and reviewers decided scope and accepted ADRs; the human owner set the privacy and no-API-credits policies.

## Trade-offs and what I would do next

- Replay in the deployed demo means generation is recorded for a curated set of questions, accounts and segments; other inputs return a typed miss that lists the curated ones. Retrieval and SQL are always live.
- Exact vector scan is right at 8,000 tickets; past roughly 100,000 rows it needs an index.
- No held-out split for prompt tuning. Next step: a separate test set and a second judge model.
- The evals measure recovery of planted signals on synthetic data. A real pilot would need real labelled outcomes.

## Author

Juan Escobar
