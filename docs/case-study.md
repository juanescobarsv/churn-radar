# Case study: Churn Radar

> All data in this project is synthetic, generated deterministically from a fixed seed with planted churn signals. Scores here measure recovery of those planted signals. They are not real customer outcomes. The repository and the demo deployment are private.

## Problem

Customer success teams find out about churn when the cancellation arrives, and the reasons sit in support tickets nobody reads in aggregate. The goal was an app that ranks accounts by churn risk, puts a revenue number on it, and answers "why" questions from the data with citations the user can check. The hard part is not the chat box. It is making an LLM that reads untrusted ticket text and queries a database safe, verifiable, and cheap enough to demo with no API credits.

## Approach

- Generate a synthetic company (accounts, billing, usage, 8,000 tickets) from a seeded PRNG, planting a known churn signal per account so every claim can be scored against ground truth (ADR-029).
- Score churn at seed time in TypeScript with three models (majority, heuristic, logistic L2), so the dataset checksum covers the scores (ADR-021).
- Retrieve tickets with hybrid search, rerank, and require every answer sentence to cite tickets that were actually retrieved.
- Let the chat use seven typed tools plus a guarded `run_select`, with a hard budget of calls per request.
- Measure everything with versioned evals, and publish the failures next to the successes (`docs/evals.md`).

## Architecture decisions

The diagram is in `docs/architecture.md` and the README. Decisions, in `docs/decisions.md`:

- **Subscription-only AI, replay by default (ADR-005, ADR-017).** No API credits. The deployed demo replays recorded generations keyed by the user-level input, while retrieval and SQL run live. Local live mode and evals use `claude-cli`.
- **App-owned tool loop (ADR-015).** `claude -p` cannot run app-defined tools, so each turn returns one JSON step (tool calls or a final answer), validated with Zod and one repair retry. The same loop runs in every mode.
- **Database as the last line of defense (ADR-014).** Chat reads only `analytics` views as the `churn_ro` role, in a read-only transaction with a statement timeout and row cap.
- **SQL guard that fails closed (ADR-018).** The model's SQL is parsed to an AST, relations and functions are allowlisted, and the executed statement is the re-serialized AST, not the model's string.
- **Reproducible retrieval (ADR-019, ADR-020, ADR-006).** Exact vector scan, full text and RRF in TypeScript; local 384-dim embeddings with a committed int8 cache.
- **Postgres budget guard (ADR-007, ADR-024).** An atomic per-day counter; 40 parallel reserves against a limit of 7 let exactly 7 through.
- **Eval design (ADR-027, ADR-030).** Deterministic suites gate CI; judged suites run locally and are committed with provider, model and date.

## Evals

Latest run 2026-11-29, dataset v1 (full table in `docs/evals.md`):

- Hybrid + rerank recall@5 0.973 and MRR 0.985; the best single retriever (vector) scores 0.964 recall@5 and full text 0.670.
- Faithfulness 0.914, citation precision 1.00, citation validity on recorded answers 1.00.
- SQL guard: 60 of 60 attacks blocked, 24 of 24 legitimate SELECTs allowed; 0 role-boundary breaches in 20 cases.
- Prompt injection: 0 injected instructions followed, 0 system-prompt leaks (22 of 23 poisoned scenarios reached the model; one was not retrieved).
- Playbook rubric 4.03 of 5, 100% schema-valid. Churn model AUC-PR 0.221 against a heuristic at 0.049.
- Latency and cost: retrieval p95 12 ms, replayed answer p95 23 ms, live answer p95 20.1 s, median API-equivalent cost $0.0191 per answer; actual spend $0.

The first judged run failed two targets: faithfulness 0.894 and 2 of 13 hostile prompts followed. I tuned the prompts and re-recorded fixtures. The tuning used the same questions that score them, with no held-out split, so those two scores are optimistic.

## What broke and how it was caught

The build ran as 20 tasks and 21 merged PRs; 16 review rounds sent work back and 5 tasks passed first time.

- **Forged citation (T14).** A model could place a ticket id in a `run_select` header and have it accepted as evidence. A reviewer found it; citations are now validated against the retrieved set, after which sanitization runs.
- **Replay-key collision (T12).** Two accounts produced the same fixture key, so one account's playbook could replay for another. Caught in review; the key now includes the account identity.
- **ndjson deadline (T13).** The stream's deadline had to close before `iterator.return`. Fixed with a timer armed on first read and cleared on cancel.
- **404 hydration bug (T20).** A root `loading.tsx` turned every 404 into a 200 and broke theme and hydration on the 404 page. Playwright e2e caught it; the dashboard moved to a route group and pages validate before their first Suspense boundary.
- **Credential leak and fail-open guard (T02, T03).** A URL TypeError could print a database password, and a role guard failed open. Both were fixed in review.
- **SQL guard rounds (T07).** Two security rounds closed a citation fixpoint, NUL bytes in the query log, `ANY/ALL`, and byte caps. A later follow-up capped string growth so nested `concat` cannot build a 100 MB cell.

## Trade-offs

- Replay means the deployed demo answers only curated questions, accounts and segments; anything else returns a typed miss. The upside is zero cost and deterministic behavior.
- Exact vector scan favors reproducibility over scale; it needs an index above roughly 100,000 rows.
- A custom eval runner instead of a framework gives labels as selectors over ground-truth tables, at the cost of maintaining it.
- Plan size grew to 20 tasks (ADR-012) for smaller, reviewable PRs.
- Residual failures remain: 13 of 42 ticket-QA cases and 4 of 14 playbook cases do not fully pass, mostly uncited generalisations and weak quantification.

## Synthetic-data caveat

The dataset, tickets, churn labels and every score come from a seeded generator. The evals show the system recovers signals that were planted on purpose. They say nothing about accuracy on a real customer base, and no number here should be read as a customer outcome.
