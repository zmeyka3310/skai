# T-004 — Production voice routes

- Status: `review` (independent review passed; awaiting external review)
- Owner: current OpenCode implementation session
- Lease: for this implementation and independent review; hand off for external review
- Branch/worktree: `task/t-004-voice-production` / `skai-voice-production`
- Scope: `compose.prod.yml`, `demo.compose.yml`, `.github/workflows/publish-images.yml`, `deploy/`, `voice/` (production routing, browser base path, credential handling, wait cue and tests), and this task folder.
- Dependencies: existing Traefik/GHCR deployment and the middleware protobuf contract. ADR-0012 remains in force; archive defaults are unchanged.

## Acceptance

- Production HTTPS serves the browser demo under `/voice-demo/`, including same-origin assets and call operations. `/voice-demo` redirects there. Chat, admin and log routes are unchanged. The standalone Compose file is removed.
- `/voice-api/health` is unbilled; `/voice-api/transcribe` and `/voice-api/speak` require a server-to-server bearer token. Browser code never receives the token or the OpenRouter key. Neither voice container publishes a host port. The demo calls voice and middleware over Docker networks, without hairpinning through public ingress.
- The budgeted browser demo is synthetic-only, with production transcript tracing disabled; the production image does not distribute the noncommercial wait recording.
- Publish, promote, and deploy both images with the existing stack; preflight checks required secrets before downtime. Offline tests cover production paths, auth, and the voice round trip with synthetic stubs.
