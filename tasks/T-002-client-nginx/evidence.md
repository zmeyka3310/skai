# Verification

- `npm --prefix client test`: 21 passed.
- `docker build -t skai-frontend:t002 client` and the corresponding `--platform linux/amd64` build: built the Vite bundle and Nginx image successfully for `arm64` and `amd64`.
- `bash client/deploy/smoke.sh <image>` passed on both architectures: the hardened container served `/` and `/inject.js` (JavaScript content type), returned 404 for `/api/whoami` (which belongs to Traefik's middleware route), and did not log a synthetic query or referrer marker.
- Production Compose rendered with both optional profiles and selected the matching `-frontend` release image. `bash deploy/update.sh --check` passed against a temporary deployment layout with synthetic configuration. No production containers were restarted.
- `git diff --check` passed; the publishing workflow parsed as YAML. GitHub release publishing and live TLS/browser verification require deployment.
