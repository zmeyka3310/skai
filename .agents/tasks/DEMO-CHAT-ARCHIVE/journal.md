# Journal

- Recorded the synthetic-only exception and scoped the worktree before implementation.
- Wired the shared opt-in into Compose, DSH capture, authenticated admin reads, and update preflight. Kept the existing staff archive separate.
- Ran local unit, browser, service, volume, and preflight checks. Independent review found no blockers; clarified fallback behavior and added coverage for both capture flags enabled. Awaiting external approval and deployment.
- User corrected the default: Compose now enables the demo archive automatically. No extra service secret is needed with the existing private DSH transport; a configured token is still enforced. Explicit `0` restores staff behavior. Reverified browser and Compose preflight.
- User clarified capture, not viewing, must be automatic. Middleware now records valid chat attempts even without a reply. Demo viewing is independent and opt-in; the production override defaults capture off, addressing the preceding review finding.
