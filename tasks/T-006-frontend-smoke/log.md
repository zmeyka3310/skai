# Work log

- 2026-11-28: Pulled `main`; GitHub Actions run `46158774108` had passed the client tests and built the frontend image, but the very first redirect probe failed with curl exit 56. Moved the existing retrying page probe before all assertions and retained failed container logs for diagnosis.
- 2026-11-28: Requester opted to remove the smoke test instead. Removed the step and its script; the release-time frontend Docker build and documented VPS checks remain.
