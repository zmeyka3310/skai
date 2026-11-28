# Review

Independent first pass confirmed archive authorization parity and signal-only payloads. It found a smoke assertion that rejected a legitimate `insights-changed` event while exercising a real DSH staff write. Fixed the assertion, keeping the separate checks that archive notices never cross the demo/staff boundary.

The recheck confirmed the prior fix and the recorded chart scope. It found that a missing event source looked like zero activity. The chart now displays an unavailable state for that case, with a Chromium assertion. The production build, nine unit tests and Chromium smoke passed after the fix.

External verdict: approve. The requester reviewed the verification summary and authorized merging to `main` and pushing.
