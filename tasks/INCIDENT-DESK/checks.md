# Verification (offline, synthetic data)

- `cd admin && npm run build && npm test && npm run test:smoke`: build, 10 unit tests and HTTP integration passed. The smoke runs DSH, the authenticated production admin bundle and a scripted agent. It covers origin/session checks, invalid house/ETA, report without outage, disk-write failure without publication, immediate same-house visibility, other-address isolation, restart with both records preserved, and expired outage exclusion. Existing CRM flows are exercised in the same smoke.
- `bash deploy/update.test.sh`: offline deployment validation/update ordering passed. `docker compose --profile admin config --no-env-resolution --format json` shows the dedicated socket volume writable on DSH and read-only on admin, with matching socket filenames.
- Final smoke was run with local Chrome and Playwright: opened **Инциденты** on a mobile viewport, selected a building, submitted a Moscow-local ETA and saw the acknowledgement; **Заявки и визиты** remained accessible. Revised HTTP checks passed for malformed legacy rows, refusal of a competing DSH writer, and recovery of both reports and confirmed outages through the same admin socket after `SIGKILL`. Rebuilt admin, reran 10 unit tests and the native DSH fixture after review fixes.
- `dsh-server/scripts/test-crm-provider.mjs`: Node 24, real DSH SDK and installed plugin, scripted loopback provider in a cached image, `--network none`, no provider keys. The agent tools actually performed address lookup, saved a report, and returned the confirmed outage on the next lookup. Existing lead, booking and visit-edit checks passed. Reproduction from the root with a local DSH image:

  ```sh
  docker run --rm --network none -v "$PWD/dsh-server/data:/app/data:ro" \
    -v "$PWD/dsh-server/src:/app/src:ro" \
    -v "$PWD/dsh-server/mode-plugin/index.js:/app/mode-plugin/index.js:ro" \
    -v "$PWD/dsh-server/scripts/test-crm-provider.mjs:/app/scripts/test-crm-provider.mjs:ro" \
    "$DSH_IMAGE" node scripts/test-crm-provider.mjs
  ```
