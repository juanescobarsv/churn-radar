# Plan v2: closed-loop actions and domain logic (v1.1.0)

Goal: from an at-risk account the agent proposes typed actions (retention email draft, retention discount, internal alert). A human approves, edits or rejects each one in a queue. Execution runs only after approval, through provider interfaces with local fakes. Nothing leaves the machine. Same conventions as `docs/plan.md` section 1 (port, worktree, secret-shaped strings, no live model call in CI, private repo).

## Data shape

- `actions`: id, account_id, kind (`email` | `discount` | `alert`), status (`proposed` | `approved` | `rejected` | `executed` | `failed`), payload jsonb (Zod-validated per kind), idempotency_key unique, proposed_by, created_at, decided_at, executed_at.
- `action_log`: append-only (insert only; update and delete revoked from the app role and blocked by trigger). Columns: id, action_id, event, actor (`agent` | `human:<name>` | `system`), reason, detail jsonb, at.
- `email_outbox`, `discount_codes`, `alert_sink`: written only by the fake providers, which run on the owner pool after approval.
- Policy (`packages/shared/src/action-policy.ts`, pure): max discount percent by segment, max duration months, max discount value as share of account MRR, one open action per account and kind, daily cap (`DAILY_ACTION_CAP`, default 20 proposals). Always re-checked server-side at propose, edit and approve.
- Provider interfaces `EmailProvider`, `DiscountProvider`, `AlertProvider` in `packages/ai/src/actions/providers.ts`. Fakes write to the tables above. One shared contract test suite runs against every implementation, so a real one drops in behind the same interface.
- The model only returns structured proposals (Zod). Server code validates, policy-checks and inserts. The model never gets a write tool or DB handle. Ticket text goes through the existing `untrusted` wrapper.

## Tasks (one PR each, squash)

| Id  | Task                                                                                                                                                                                                                         | Depends  | Files                                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| T22 | Foundation: migration 0003, shared schemas and policy, providers and fakes, action service (propose, edit, approve, reject, execute, idempotent, append-only log, daily cap), contract tests, db tests, ADR-034 to 036       | none     | `packages/db/**`, `packages/shared/src/action*.ts`, `packages/ai/src/actions/**`                     |
| T23 | Agent proposal: typed tools `draft_retention_email`, `propose_discount`, `draft_account_manager_alert` as structured outputs through the provider abstraction, replay fixtures, claude-cli recording, injection-safe prompts | T22      | `packages/ai/src/actions/propose*.ts`, `packages/ai/src/llm/fixtures/**` (new files only)            |
| T24 | API routes and approval queue UI (`/actions`, account "Propose actions" panel, approve, edit, reject, log view, outbox view), nav entry, design tokens only                                                                  | T22      | `apps/web/src/app/actions/**`, `apps/web/src/app/api/actions/**`, `apps/web/src/features/actions/**` |
| T25 | e2e: approve flow, reject flow, edit-then-approve, policy refusal, idempotent double approve, light and dark                                                                                                                 | T23, T24 | `apps/web/e2e/actions.spec.ts`                                                                       |
| T26 | Evals: labelled draft-quality set, policy-adherence set, prompt-injection red team for the new tools, judged run via claude-cli with Wilson or bootstrap intervals, `docs/evals.md`                                          | T23      | `packages/evals/**`                                                                                  |
| T27 | Docs: README, case study (actions section and Domain logic), architecture diagram, ADRs, build-log, version 1.1.0, tag v1.1.0, registry update                                                                               | T25, T26 | `README.md`, `docs/**`, `package.json` version                                                       |

Domain logic section (T27) is grounded in code: risk weights in `packages/data` / `packages/shared`, planted signals in the generator, segment save rates, outreach capacity (daily cap), expected saved revenue. No employer names, internal targets or personal claims.

Done: typecheck, lint, tests, build, e2e on touched flows, evals not regressed (v1 scores unchanged), reviewer approval, docs, build-log entry.
