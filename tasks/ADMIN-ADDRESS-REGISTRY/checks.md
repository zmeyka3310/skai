# Verification

- `cd admin && npm ci --offline --no-audit --no-fund` — installed from the local cache.
- `cd admin && npm test` — 14 tests passed, including bounded registry matching and numbered street/locality analytics keys.
- `cd admin && npm run build && npm run test:smoke` — production build and offline HTTP, socket, and agent-facts smoke passed. Created an incident using a generated building found through the staff API, verified its agent facts and persistence, then finished it.
- Browser-enabled `npm run test:smoke` with locally cached Playwright and Chromium (`SKAI_PLAYWRIGHT_MODULE`, `SKAI_CHROME`) — passed; exercised both the demo picker and the generated building search-to-publication flow. One run timed out at the pre-existing second-writer check; a standalone rerun with the same build passed.
- Loaded the checked-in `dsh-server/data/coverage.json.gz`; DSH reported 268,068 normalized registry keys and a curated and a generated lookup agreed with the agent's address facts.
- `bash deploy/update.test.sh` — passed configuration, pull-failure safety, and update ordering. No deployment performed.

## Autocomplete follow-up

- 14 unit tests, production build, Chromium-backed smoke, and `bash deploy/update.test.sh` passed.
- Browser smoke typed a partial street without submitting, selected the returned building, changed the house number to verify publication was disabled immediately, then selected the correct suggestion and published it.
- Checked against the actual gzip registry: a broad prefix yielded 20 results and a truncation flag; adding the house number returned the expected canonical address.
