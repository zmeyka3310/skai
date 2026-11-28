# Checks

- `npm ci --offline --prefix voice/demo && node --test voice/test/*.test.mjs` — 16 passed, including the production route and asset smoke test.
- `bash deploy/update.test.sh` — passed the offline deployment-ordering fixture.
- `git diff --check` — passed.
- Updated preview check on `127.0.0.1:3040` — the topic prompt remains; the footer, its accessibility reference, and provider name are absent. All 16 voice tests and the deployment check passed again after the edit.
