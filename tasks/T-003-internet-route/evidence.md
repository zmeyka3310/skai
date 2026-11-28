# Verification

- Built and ran the Nginx smoke tests on `arm64` and `amd64`: the page loads at `/internet`; both aliases return a relative `302` with the query preserved; the bundle and Nginx privacy checks pass.
- Rendered production Compose with both optional profiles: verified exact frontend paths, no frontend host port, and the unchanged middleware API route.
- `bash deploy/update.sh --check` passed using a temporary copy with synthetic configuration. All 23 widget tests passed, as did `git diff --check`.
