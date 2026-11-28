# Checks

- `npm ci --offline --prefix voice/demo && node --test voice/test/*.test.mjs` — 16 passed, including the production route and asset smoke test.
- `bash deploy/update.test.sh` — passed the offline deployment-ordering fixture.
- `git diff --check` — passed.
- Static copy check — no provider name, short topic prompt, linked fictional-data warning, and interruption hint still present during playback.
