# T-006 — Remove the frontend container smoke test from CI

- Status: approved for merge (independent and external review passed)
- Owner: current OpenCode session
- Branch/worktree: `task/t-006-frontend-smoke` / `skai-frontend-smoke`
- Scope: `.github/workflows/publish-images.yml`, `client/deploy/smoke.sh`, and this task folder. No runtime routing or ADR changes.
- Acceptance: remove the flaky CI startup probe and its unused script. Keep `client/npm test`, frontend image publishing, and the documented VPS smoke checks.
