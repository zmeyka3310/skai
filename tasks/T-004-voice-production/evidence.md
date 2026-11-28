# Verification

- `node --test voice/test/*.test.mjs`: 16 passed, including under the Node 24 production demo image with `--network none`. Covers the full scoped demo flow (synthetic WAV → transcription stub → middleware protobuf stub → MP3 stream), wrong Host, Origin and fetch-site rejection, and rejection of missing or invalid API credentials without contacting a provider.
- `git diff --check` and `bash -n deploy/update.sh` passed.
- `bash deploy/update.test.sh` passed: a simulated registry failure never reaches `down`; success pulls all selected images before shutdown and starts with `--pull never`. The workflow also runs this check.
- The existing Nginx frontend smoke passed against the cached T-003 image; the task branch also combines cleanly with the current local `origin/main` ref (`git merge-tree`).
- Built both production Dockerfiles locally; verified that the demo image has no bundled WAV under `public/`.
- `bash deploy/update.sh --check` accepted a production Compose fixture using only dummy values and refused it when the token file was absent.
- Started the production Compose subset `traefik voice-demo` (including `voice` and a local middleware stub) with the built images, existing Traefik image, dummy secret files, no pulls, and `--wait`. The fixture overrode Traefik to use its self-signed certificate on loopback port 38443 and disabled ACME. Through Traefik, verified demo `308`, page/worklet `200`, unrelated path `404`, voice health `204`, unauthenticated synthesis `401`, authenticated malformed synthesis `415`, call open `201`, and hangup `204`. Neither upstream model was called. Removed only the fixture stack after testing.
- The full VPS stack, GHCR publishing, and a live browser microphone/provider call were not run locally. See [voice rollout instructions](../../deploy/README.md#voice).
