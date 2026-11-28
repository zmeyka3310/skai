# T-005 — Install client dependencies in CI

- Status: `review` (independent review passed; awaiting external review)
- Owner: current OpenCode implementation session
- Branch/worktree: `task/t-005-client-ci` / `skai-client-ci`
- Scope: `.github/workflows/publish-images.yml` and this task folder. Existing requirements and ADRs are unchanged.
- Acceptance: a clean checkout installs `client/package-lock.json` dependencies before running `npm test`; Markdown tests run and pass. Other test and publish gates stay intact.
