# DEMO-CHAT-ARCHIVE

- Owner: current agent; status: in_progress (default-on revision); branch/worktree `demo-chat-archive`.
- Scope: ADR-0017, admin requirements, Compose, admin archive auth/UI/example/test, DSH capture setup, deployment docs and preflight, task files.
- Acceptance: the hackathon Compose stack captures new chat/voice transcripts by default and makes them available to the existing authenticated admin, without a staff CIDR, archive flag, or newly configured service secret. DSH stays private and still checks any configured service token. Setting `SKAI_DEMO_CHAT_ARCHIVE=0` restores the existing staff behavior. Keep demo and staff archives separate. Offline tests cover both paths.
