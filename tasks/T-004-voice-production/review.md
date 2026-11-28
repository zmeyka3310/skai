# Independent review

Read-only subagent review of `98d19fb..8893651` returned `changes`. Scope was clean; demo/API routing, auth, secret separation, and GHCR tags matched the contract.

- **Blocking:** Pull selected images before shutdown so a missing SHA/tag or package permission does not take down the current stack. Addressed by `deploy/update.sh` and the CI regression `deploy/update.test.sh`.
- **Nonblocking:** The Traefik smoke validates routes and lifecycle, while the direct offline integration suite tests stream cancellation. A checked-in end-to-end streaming smoke through Traefik would improve coverage.
- **Nonblocking:** Synthetic-only is a usage policy, not input validation. Keep the spend-capped key and visible disclosure. The start button references the disclosure for assistive technology.

The reviewer rechecked the fix, reran the offline regression, and confirmed there are no remaining blocking findings.

External verdict: `approve`. The requester explicitly approved merging T-004 into `main` and pushing `main`.
