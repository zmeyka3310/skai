# DEMO-CHAT-ARCHIVE

- Owner: current agent; status: review (external approval pending); branch/worktree `demo-chat-archive`.
- Scope: ADR-0017 and its viewing-default follow-up ADR-0018, admin requirements, Compose, admin archive auth/UI/example/test, DSH capture setup, middleware chat recorder and HTTP tests, deployment docs and preflight, task files.
- Acceptance: the hackathon Compose stack records valid session-bound chat submissions even when classification or DSH fails, without an admin dashboard or login. The existing authenticated admin can view by default when demo capture is enabled, with an independent viewing override. Production Compose defaults demo capture and viewing off. Keep demo and staff archives separate.
