# ADMIN-WEBSOCKET

- Owner: current agent; isolated branch/worktree `admin-websocket`; awaiting external review.
- Scope: admin dashboard, WebSocket route and file watcher, admin tests and requirements/deploy notes, task evidence/reviews.
- Acceptance: no timer-based insights fetch while connected. Native file events cause a coalesced invalidation; reconnect refreshes the current snapshot. Socket requires an existing same-origin admin session and never sends any data or paths; logout/expiry revokes access. Public API, archive access and manual refresh stay unchanged.
- Additional approved scope: DSH SDK event projection, archive format and middleware private transport, admin transcript UI and tests. Show actual recorded `tool/call` events in order with icons; no arguments/results or public exposure. Old records remain readable.
- Review acceptance: snapshots identify their next time-driven transition, failed handshakes recheck session status, and the watcher recovers when the watched directory is replaced. No fixed-interval analytics requests.
