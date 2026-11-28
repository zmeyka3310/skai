# T-008 verification

- `cd middleware && npm test && npm run typecheck` — passed. The HTTP test starts real middleware and DSH, sends one simulator-style voice and one browser chat submission, and verifies turn and dialogue channels, actual dashboard aggregation, and archive labels.
- `node --test voice/test/*.test.mjs` — 16 passed, including production proxy playback and channel-header forwarding.
- `node --test admin/test/insights.test.mjs` — 9 passed.
- `bash deploy/update.test.sh` and `git diff --check` — passed. No live deploy or relabeling performed.
- Merged `docker compose` production config with synthetic variables: asserted public `/api` has the header-removal middleware and `voice-demo` connects directly to `http://middleware:3000`.
