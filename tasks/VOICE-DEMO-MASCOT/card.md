# VOICE-DEMO-MASCOT — Skai on the voice stage

- Status: awaiting external review. Owner: current OpenCode session.
- Branch/worktree: `task/voice-demo-mascot` / `skai-voice-demo-mascot`.
- Scope: this task folder, `voice/README.md`, `voice/demo/{Dockerfile,Dockerfile.dockerignore,package.json,package-lock.json,server.mjs,public/{app.mjs,audio.mjs,index.html,mascot.mjs,style.css,turns.mjs,visual.mjs}}`, and `voice/test/{audio,integration,mascot}.test.mjs`. Client mascot source files are read-only inputs.
- Playback buffering must pause speaking animation and resume on `playing` without changing interruption metadata.
- Match the blob and background in `17a8a4d`, including the opaque core, but fit the animated artwork inside the canvas so its orbit does not clip. Preserve the current text, buttons, state transitions, and reduced-motion behavior.
- TTS follow-up scope includes `voice/{http,service}.mjs`. Restore the voice immediately before the Gemini switch: Nadia on ByteDance Seed TTS 3.0 via OpenRouter, with incremental MP3 playback. Keep bearer auth, real transcription and agent replies, interruption, and playback states. Reject empty MP3 responses. No automatic fallback to another model.
- Acceptance: remove the cloud, Lottie player, and mascot assets from the voice demo only. Keep the call controls, state-synced planet, reduced-motion fallback, and CSP. Do not change the client widget.
