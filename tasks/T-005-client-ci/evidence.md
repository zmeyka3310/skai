# Evidence

- GitHub Actions run `46158337674` failed with `ERR_MODULE_NOT_FOUND` for `markdown-it` on the client step.
- `npm ci --offline --no-audit --no-fund --prefix client && npm test --prefix client` passed all 25 tests in the isolated worktree.
- A clean Linux Node 24.22.3 container reproduced the missing package before install. In a fresh container, `npm ci --no-audit --no-fund && npm test` passed all 25 tests after fetching the locked Linux packages.
- Workflow YAML parsed, the client command was checked, and `git diff --check` passed.
