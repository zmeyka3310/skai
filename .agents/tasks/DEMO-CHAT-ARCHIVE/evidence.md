# Local verification

Default-view revision: admin production build, seven unit tests and Chrome smoke passed. Smoke exercised demo viewing with only the stack's capture setting, no staff network, and verified explicit off/on overrides and authentication. Compose rendering and production preflight passed for base defaults, production defaults, synthetic VPS opt-in, and staff CIDR validation when demo viewing is off.

Capture/view separation revision: middleware build, typecheck and HTTP test passed offline. Its fixture verifies replies, blocked submissions, classifier errors, DSH history errors, DSH send timeout and capture off, with no admin server running. Admin build, seven unit tests and Chrome smoke passed; native voice success and failure were recorded before admin started. Compose config checks passed for base default on, production default off, explicit overrides and an independent demo view with a read-only mount; production preflight passed with synthetic env files. Verified that the cached Bun and Node runtime users both use UID/GID 1000. No production deployment was performed.

Default-on revision: Chrome/Playwright, admin smoke and all 7 unit tests passed. Real Compose and `deploy/update.sh --check` with isolated synthetic fixtures passed with the archive flag, staff CIDRs and DSH token absent; `SKAI_DEMO_CHAT_ARCHIVE=0` disabled both demo services' archive flags and restored staff CIDR validation. Staff capture still required a token. Shell syntax and diff checks passed. No deployment was performed.

Initial opt-in revision:

- `cd admin && npm ci --offline --no-audit --no-fund && npm test`: 7 passed.
- `cd admin && NPM_CONFIG_OFFLINE=true npm run build && npm run test:smoke`: production admin build and service integration passed using synthetic data and a fake DSH harness, no provider keys. Chrome/Playwright run also passed, including the demo tab outside the staff network.
- `bash deploy/update.sh --check`, in an isolated copy with synthetic `.env` files and real Compose: demo without CIDRs and normal mode without staff archive passed; demo without admin settings, absent/mismatched token, and normal staff view without CIDRs were rejected.
- Offline local Docker check with cached images and a disposable volume: DSH's user can create the private demo directory and admin's user can read the result through a read-only mount.
- `git diff --check`, `bash -n deploy/update.sh` and Node syntax checks passed. No VPS configuration or production deployment was changed.
