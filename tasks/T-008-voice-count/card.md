# T-008 — Count browser voice calls in the voice channel

- Status: independent review complete; external review pending. Owner: current OpenCode session.
- Branch/worktree: `task/t-008-voice-count` / `voice-count/worktree`.
- Scope: this task folder, `compose.yml`, `voice/{demo/server.mjs,test/integration.test.mjs,README.md}`, `middleware/{server/routes/sendMessage.post.ts,server/lib/{conversations,dsh}.ts,test/http.test.mjs}`, `dsh-server/src/{server,analytics}.js`.
- Contract: the browser voice simulator adds `X-Skai-Channel: voice` on its server-to-server transcript submission. Middleware relays this channel marker to DSH. It affects analytics and archive labeling only, not classification, the DSH chat/voice execution mode, the protobuf schema, or playback. Native `VOICE` traffic stays unchanged. Missing or unknown marker means chat. No retroactive relabeling: existing indistinguishable rows retain their labels.
- Acceptance: a simulator submission emits voice turns/dialogues and a voice transcript, never a chat count; a plain text chat remains chat. Test locally without model keys; no merge before both reviews.
- The public Traefik API router removes the marker; the simulator uses the direct middleware network path.
