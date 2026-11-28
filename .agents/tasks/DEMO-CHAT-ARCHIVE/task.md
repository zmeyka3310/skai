# DEMO-CHAT-ARCHIVE

- Owner: current agent; status: review (external review pending); branch/worktree `demo-chat-archive`.
- Scope: ADR-0017, admin requirements, Compose, admin archive auth/UI/example/test, DSH capture setup, deployment docs and preflight, task files.
- Acceptance: one explicit demo switch enables capture of new chat/voice transcripts and access for the existing authenticated admin, without a staff CIDR; no bypass of the app password or DSH service authentication. Keep the staff archive separate and unchanged. Offline tests cover both paths.
