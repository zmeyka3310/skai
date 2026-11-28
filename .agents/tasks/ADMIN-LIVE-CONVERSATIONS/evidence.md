# Verification

- Offline production build and nine admin unit tests passed. The rolling-hour test checks bin width, selected-channel filtering, reporting-period independence, and expiration of observations.
- Built-server smoke with Chromium passed: a native DSH transcript append updates the open conversation; a new widget-format chat file updates the list; a missed write appears on reconnect; older turns stay visible until explicitly switching to the latest page.
- Socket tests confirmed demo and staff notifications are isolated, a staff-disallowed connection receives no archive changes, and messages contain no transcript data or identifiers.
- `deploy/update.sh --check` passed with synthetic production Compose configuration. No production traffic or deployment was used.
