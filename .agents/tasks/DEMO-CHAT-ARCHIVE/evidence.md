# Local verification

Default-on revision: Chrome/Playwright, admin smoke and all 7 unit tests passed. Real Compose and `deploy/update.sh --check` with isolated synthetic fixtures passed with the archive flag, staff CIDRs and DSH token absent; `SKAI_DEMO_CHAT_ARCHIVE=0` disabled both demo services' archive flags and restored staff CIDR validation. Staff capture still required a token. Shell syntax and diff checks passed. No deployment was performed.

Initial opt-in revision:

- `cd admin && npm ci --offline --no-audit --no-fund && npm test`: 7 passed.
- `cd admin && NPM_CONFIG_OFFLINE=true npm run build && npm run test:smoke`: production admin build and service integration passed using synthetic data and a fake DSH harness, no provider keys. Chrome/Playwright run also passed, including the demo tab outside the staff network.
- `bash deploy/update.sh --check`, in an isolated copy with synthetic `.env` files and real Compose: demo without CIDRs and normal mode without staff archive passed; demo without admin settings, absent/mismatched token, and normal staff view without CIDRs were rejected.
- Offline local Docker check with cached images and a disposable volume: DSH's user can create the private demo directory and admin's user can read the result through a read-only mount.
- `git diff --check`, `bash -n deploy/update.sh` and Node syntax checks passed. No VPS configuration or production deployment was changed.
