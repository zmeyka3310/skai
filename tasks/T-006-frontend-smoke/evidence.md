# Evidence

- The CI log shows the frontend image built successfully before curl exit 56. A delayed-Nginx fixture reproduced startup connection failures in local investigation.
- The frontend image also built locally from this revision's unchanged Dockerfile.
- All 25 client tests passed after an offline locked install. `git diff --check` passed, and the workflow YAML still runs client tests and publishes the frontend image.
