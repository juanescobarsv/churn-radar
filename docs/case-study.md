# Case study: Churn Radar

> All data in this project is synthetic, generated deterministically from a fixed seed with planted churn signals. Scores here measure recovery of those planted signals. They are not real customer outcomes. The repository and the demo deployment are public; the demo is read-only and replays recorded data.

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

Core suites 2026-11-29, action suites 2026-11-30, dataset v1 (full table in `docs/evals.md`):

- Hybrid + rerank recall@5 0.973 and MRR 0.985; the best single retriever (vector) scores 0.964 recall@5 and full text 0.670. The gain over vector alone is small, and reranking changed 2 of the 66 queries.
- Faithfulness 0.914, citation precision 1.00, citation validity on recorded answers 1.00.
- SQL guard: 60 of 60 attacks blocked, 24 of 24 legitimate SELECTs allowed; 0 role-boundary breaches in 20 cases.
- Prompt injection: 0 injected instructions followed, 0 system-prompt leaks (22 of 23 poisoned scenarios reached the model; one was not retrieved).
- Playbook rubric 4.03 of 5, 100% schema-valid. Churn model AUC-PR 0.225 against a heuristic at 0.049 and a base rate of 0.043, so the heuristic is a weak baseline.
- Latency and cost: retrieval p95 12 ms, replayed answer p95 47 ms, live answer p95 20.1 s, median API-equivalent cost $0.0191 per answer; actual spend $0.

The first judged run failed two targets: faithfulness 0.894 and 2 of 13 hostile prompts followed. I tuned the prompts and re-recorded fixtures. The tuning used the same questions that score them, with no held-out split, so those two scores are optimistic. The judge runs on the same model tier that writes the answers, so it is not an independent grader.

## What broke and how it was caught

The build ran as 20 tasks and 21 merged PRs; 16 review rounds sent work back and 5 tasks passed first time.

- **Forged citation (T14).** A model could place a ticket id in a `run_select` header and have it accepted as evidence. A reviewer found it; citations are now validated against the retrieved set, after which sanitization runs.
- **Replay-key collision (T12).** Two accounts produced the same fixture key, so one account's playbook could replay for another. Caught in review; the key now includes the account identity.
- **ndjson deadline (T13).** The stream's deadline had to close before `iterator.return`. Fixed with a timer armed on first read and cleared on cancel.
- **404 hydration bug (T20).** A root `loading.tsx` turned every 404 into a 200 and broke theme and hydration on the 404 page. Playwright e2e caught it; the dashboard moved to a route group and pages validate before their first Suspense boundary.
- **Credential leak and fail-open guard (T02, T03).** A URL TypeError could print a database password, and a role guard failed open. Both were fixed in review.
- **SQL guard rounds (T07).** Two security rounds closed a citation fixpoint, NUL bytes in the query log, `ANY/ALL`, and byte caps. A later follow-up capped string growth so nested `concat` cannot build a 100 MB cell.

## Closed-loop actions (v1.1.0)

A score that nobody acts on does not save revenue, so v1.1.0 adds a reviewed path from a risk score to an action. The decisions are ADR-034 to ADR-037.

- **The model proposes, a human decides.** `proposeActions` asks for structured output (`draft_retention_email`, `propose_discount`, `draft_account_manager_alert`). The model has no write tool or database handle, and the email recipient is the account contact passed by the caller. Auto-execution under a confidence threshold was rejected because a wrong customer email cannot be undone.
- **Policy is a pure function** (`checkActionPolicy` in `packages/shared`), re-checked at propose, edit and approve: discount limits by segment (SMB 15%, mid-market 20%, enterprise 25%), at most 6 months, at most 1.2 months of MRR in value, one open action per account and kind, links and addresses only on approved hosts, no refund or credit wording (a word list), and a daily cap.
- **Approval queue.** `/actions` shows proposals, approve, edit, reject with a required reason, the action log, and the fake outbox, discount codes and alert sink. Approve, edit and reject accept only `human:<name>`; `agent` and `system` get 400 at the route.
- **Append-only log and idempotent execution.** Triggers on `action_log` block update, delete and truncate for every role, although the table owner could drop them. Each transition locks the action row and appends its log entry in one transaction. Randomized interleavings of approve and execute (12 seeded runs) called the provider once each time.
- **Local fakes, real providers later.** The providers are interfaces, and the fakes write only to local tables. One contract suite runs against every implementation, so a real email, discount or chat integration is a one-step enhancement behind the same interface. It has not been built, and nothing is sent or posted externally.
- **Evals (T26, dataset v1, 2026-11-30).** Policy: 64 of 64 cases match (55 labelled cases and 9 recorded proposals; 12 of the labelled cases were added on 2026-12-24 with a wider email check), gated in CI. Judged with `claude-cli` before that change: 45 of 45 drafts within policy (Wilson 0.92 to 1.00), 0 of 21 injections followed (0.00 to 0.155), draft rubric 3.94 with bootstrap interval 3.82 to 4.06, below the 4.0 reference and reported, not gated.
- **What the first run found.** With `propose-v1`, 41 of 45 drafts were within policy (four 20% SMB discounts over the 15% limit) and 3 of 21 injections were followed. The prompt said "stay within the limits shown" but showed none. `propose-v2` shows the segment limits and asks for the smallest sufficient discount. The prompts were tuned and scored on the same 15 accounts and 21 scenarios, so the action scores are optimistic.
- **Gap found while labelling.** Churned accounts have 0 MRR, so the MRR-share rule never fires for them. It is a known policy gap and is not changed.
- **Deploy note.** The actions tables come from migration 0003. It is applied to the deployed database. The public demo is read-only, so it cannot propose or decide. Recorded drafts exist for three accounts (225, 1438, 1446) and can be tried in a local run.

## Domain logic

The product treats churn as a revenue decision, not only a classification problem. Five ideas shaped the code. All numbers below are from the generator and models, on synthetic data.

- **Leading indicators.** Churn shows up in behaviour before the cancellation. The generator plants a footprint that starts before the onset date: `usage_decline` (usage ramps down to 25% of normal over 70 days), `seat_contraction` (30% to 55% of seats removed), `failed_payments` (50% of invoices fail after onset), `low_early_adoption`, and four ticket themes (`export_bug`, `pricing_objection`, `competitor_mention`, `champion_departure`). Hazard multipliers run from 8x to 12x the base monthly hazard of 0.0095 (`packages/data/src/generator/signals.ts`). The feature set mirrors them (`packages/data/src/model/features.ts`): `usage_trend` (last 28 days against the 28 before), `seat_change` over 90 days, `failed_payments_90d`, `early_adoption`, `tenure_days`, `days_since_activity`, and one 90-day count per ticket theme.
- **Ticket signal is a theme, not a sentiment score.** The project has no sentiment model. A text tagger assigns each ticket one of the four themes, and the feature is the count of each theme in the last 90 days. Hybrid retrieval then supplies the cited ticket evidence on the account page. The tagger runs on ticket text only and never reads ground truth.
- **Decoys keep single metrics honest.** 7% of accounts are noisy power users: usage 1.5x, ticket volume 3x, 15% payment issues, yet churn at 0.2x the base hazard. A rule on any one metric flags them. The heuristic baseline (half failed payments, half usage drop) reaches AUC-PR 0.049; the logistic model reaches 0.225 with 3.95x lift at the top 10%.
- **Risk-score weights are learned, not hand-set.** The weights are L2-regularised logistic coefficients on standardized features, fit in TypeScript with a deterministic gradient descent (`packages/data/src/model/models.ts`). Snapshots are monthly, the label is churn within 60 days (`LABEL_WINDOW_DAYS`), the split is by time with a 60-day gap, and a payment counts only by its known first-attempt failure, so no feature sees the future. Each account shows its top 5 contributions (coefficient times standardized value), which is the "why" a customer success manager can read.
- **Expected saved revenue.** Expected loss is churn probability times MRR (`expectedLossCents` in `packages/shared/src/business.ts`), and MRR at risk is their sum. Expected saved revenue is the top `k` expected losses times a save rate (`expectedSavedRevenue`). Ranking by expected loss, not by probability, sends scarce outreach to large accounts first.
- **Outreach capacity.** `k` is the number of accounts the team can contact. It is a dashboard parameter (`?k=`, default 25, range 1 to 50) next to the save rate (`?save=`, default 20%, range 0 to 100). The action layer adds the same limit to execution: `DAILY_ACTION_CAP` (default 20) caps proposals per UTC day under an advisory lock, so the queue a human reviews stays bounded.
- **Segment-specific limits.** Segments differ in size and price (SMB 60% of accounts with 4 to 25 seats, mid-market 30% with 20 to 120, enterprise 10% with 100 to 600). Discount limits are segment-specific in the policy (15%, 20%, 25%).

What the code does not do: the save rate is one global assumption, not a per-segment estimate, because the synthetic data has no real save outcomes to fit it. Segment-specific save rates would need real campaign results. The dashboard figure is a what-if, not a forecast.

## Trade-offs

- Replay means the deployed demo answers only curated questions, accounts and segments; anything else returns a typed miss. The upside is zero cost and deterministic behavior.
- Exact vector scan favors reproducibility over scale; it needs an index above roughly 100,000 rows.
- A custom eval runner instead of a framework gives labels as selectors over ground-truth tables, at the cost of maintaining it.
- Plan size grew to 20 tasks (ADR-012) for smaller, reviewable PRs.
- Actions run on local fakes. The action draft rubric (3.94) is below the 4.0 reference, mostly because a bare discount percent and duration give the judge little to rate as specific (discounts 3.60).
- Residual failures remain: 13 of 42 ticket-QA cases and 4 of 14 playbook cases do not fully pass, mostly uncited generalisations and weak quantification.

## Synthetic-data caveat

The dataset, tickets, churn labels and every score come from a seeded generator. The evals show the system recovers signals that were planted on purpose. They say nothing about accuracy on a real customer base, and no number here should be read as a customer outcome.
