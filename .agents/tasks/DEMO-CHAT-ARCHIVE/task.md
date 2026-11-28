# DEMO-CHAT-ARCHIVE

- Owner: current agent; status: review (external approval pending); branch/worktree `demo-chat-archive`.
- Scope: ADR-0017, admin requirements, Compose, admin archive auth/UI/example/test, DSH capture setup, middleware chat recorder and HTTP tests, deployment docs and preflight, task files.
- Acceptance: the hackathon Compose stack records valid session-bound chat submissions even when classification or DSH fails, without an admin dashboard or login. Demo viewing is a separate opt-in for the existing authenticated admin. Production Compose defaults capture off. Keep demo and staff archives separate.
