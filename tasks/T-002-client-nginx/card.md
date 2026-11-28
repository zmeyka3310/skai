# T-002 — Production chat frontend

- Status: review (external approval pending)
- Owner: OpenCode implementation session
- Worktree: `t-002-client-nginx`; branch: `task/t-002-client-nginx`
- Depends on: T-001 widget and existing Traefik/GHCR production deployment.
- Scope: `docs/14-DEPLOY.md`, `deploy/README.md`, `compose.yml`, `compose.prod.yml`, `.github/workflows/publish-images.yml`, `client/Dockerfile`, `client/.dockerignore`, `client/deploy/`, and this task folder.

## Acceptance

- An Nginx image builds from the locked widget dependencies and serves a standalone host page and the built bundle without runtime build tooling or keys.
- Production Compose serves the host page at `/` and the bundle at `/inject.js` over HTTPS, with `/api` still routed directly to middleware on the same origin. Admin and logs routing remain unchanged. No frontend host port is published.
- CI tests the widget and smoke-tests the container before publishing the frontend image with the matching release SHA and promotion tags. The existing production update command still works with published images.
