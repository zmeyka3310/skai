# INCIDENT-LIFECYCLE · ready for external review

Owner: OpenCode, branch `incident-lifecycle`, isolated worktree `INCIDENT-LIFECYCLE` based on `a73177a`; claimed through review handoff. Scope: DSH outage store, staff socket, report lookup, analytics, mode prompt; admin incident API, panel, network overview and tests; DSH/deployment docs and task records.

Staff create confirmed incidents with server start time, no ETA or expiry. Finish by incident identity records server time; retain finished rows and immediately stop reporting the outage to the agent. Explicit staff promotion resolves a saved report's building on the server and links the report to the confirmed incident. Duplicate submissions must not create another active incident, and repeating a promotion after finish must not reopen it. Persist across restart. Preserve legacy timed windows and the separation of reports, signals, and confirmed outages.
