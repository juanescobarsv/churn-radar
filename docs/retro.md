# Retro: Churn Radar v1.0.0

## What went well

- 20 tasks merged as 21 PRs plus a docs PR, one PR per task, with no superseded or duplicate PRs. The resume after the first headless run was cut off rebuilt state from the branch ledger. T11's uncommitted worktree was pushed as WIP and finished without rework.
- Gates caught real defects before merge: a forged citation through `run_select` output (T14), a replay-key collision between accounts (T12), an ndjson deadline that never closed the stream (T13), a playbook deadline that did not abort the model call (T16), a 404 theme and hydration bug (T20), and undisclosed prompt tuning on the eval set (T18).
- Evals ran for real on the subscription (claude-cli). Every judged target met; prompt tuning on the eval set is disclosed in the README and docs/evals.md.
- Lighthouse 100/100/100; axe reported 0 serious or critical violations in light and dark.

## What went wrong

- The README quick start failed in a clean clone (workspace packages had no `dist/`). Found by the pre-ship clean-clone check and fixed with `build:packages`.
- The docs-writer ran without worktree isolation and switched the shared checkout to its branch, so the release-manager's ship entry landed on the wrong branch. Rebased into the docs PR.
- Implementers on large tasks (T18, T19, T20) hit their turn limits; continuation messages resumed them each time.
- The cmux click-through with the pane visible was impossible because the screen was locked (rAF paused, Suspense reveals never painted). Logged as an intervention; Playwright covered light and dark.

## Applied to the factory

- CLAUDE.md: never switch the branch of the shared checkout; check the branch before committing to main; monorepo scripts build workspace packages first; verify the quick start in a clean clone.
- docs-writer works in its own worktree. Turn limits raised for eval-engineer (100) and test-engineer (80).
- The rest is in registry/ideas.md.
