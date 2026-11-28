# Handoff

- Apply this release's Compose files together with a published SHA that contains both new voice images.
- Provision the two secret files on the VPS and run `bash deploy/update.sh --check` before rollout. Use the documented unbilled HTTP smoke checks, then manually test with a synthetic browser call.
- No deployment, push, or merge as part of this implementation. External review is required.
