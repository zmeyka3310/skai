# VOICE-DEMO-MASCOT — Skai on the voice stage

- Status: awaiting external review. Owner: current OpenCode session. Dependencies: none.
- Branch/worktree: `task/voice-demo-mascot` / `skai-voice-demo-mascot`.
- Scope: this task folder, `voice/README.md`, `voice/demo/{Dockerfile,Dockerfile.dockerignore,package.json,package-lock.json,server.mjs,public/{app.mjs,audio.mjs,index.html,mascot.mjs,style.css,turns.mjs,visual.mjs}}`, and `voice/test/{audio,integration,mascot}.test.mjs`. Client mascot source files are read-only inputs.
- Playback buffering must pause speaking animation and resume on `playing` without changing interruption metadata. Unavailable mascot files must not prevent the server from serving the call UI.
- Restore the original animated planet in the center of the stage, with Skai distinctly to its left in portrait and landscape. The artwork must not overlap or clip; keep the same state transitions and reduced-motion behavior.
- Acceptance: show the actual client cloud beside the planet. Reuse the client idle and thinking Lotties; use the quiet pose and companion motion to distinguish connecting, listening, recording, and speaking. Use the thinking Lottie for thinking and synthesis and reserve speaking motion for audible playback. Interruption, cut, mute, and hangup follow the existing voice state immediately. Honor reduced motion. If animation assets fail, the original illustration and call controls still work. Bundle and serve only local assets at both `/` and `/voice-demo/`; do not change call APIs, CSP, or the client widget.
