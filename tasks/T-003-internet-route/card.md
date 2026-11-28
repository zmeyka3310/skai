# T-003 — Public demo route

- Status: review (external approval pending)
- Owner: OpenCode implementation session
- Branch: `task/t-003-internet-route`; isolated worktree of the same name.
- Depends on: T-002 and the published frontend image.
- Scope: `compose.yml`, `compose.prod.yml`, `client/deploy/default.conf`, `client/deploy/smoke.sh`, `deploy/README.md`, and this task folder.

## Acceptance

- The existing Nginx-hosted chat page is served at `/internet`; `/` and `/internet/` redirect to it on the same origin.
- `/inject.js` and `/api` keep their current URLs. Frontend routing does not claim admin, logs, or unrelated paths. No assets or widget behavior change.
- The container smoke test and production deployment instructions cover the new path and redirects.
