# Checks

- `npm ci --offline --prefix voice/demo` and `node --test voice/test/*.test.mjs` — 20 passed on the final revision, including state mapping, reduced motion, failed clip fallback, playback buffering/resumption, and packaged routes.
- `bash deploy/update.test.sh` and `git diff --check` — passed.
- Built the voice-demo image from the root context using `voice/demo/Dockerfile`. Ran it with `--network none`, a fixture token, and `/voice-demo`; verified the page, player, and thinking JSON served from the container. Rebuilt after review and verified a deliberately missing clip returns 404 without breaking the UI.
- Headless Chrome on a 320×850 viewport with loopback stubs and synthetic worklet input: verified that the mascot fits the stage; checked idle, listening/mute, recording, thinking, synthesis, audible speaking, cut, and hangup. Runtime reduced-motion toggling kept the mascot visible without animation or WebGL. No CSP violations. No real speech provider was called.
