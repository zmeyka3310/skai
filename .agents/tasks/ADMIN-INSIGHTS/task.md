# ADMIN-INSIGHTS — dashboard

- Owner: current implementation agent; status: review; branch/worktree: `admin-insights`.
- Scope: `admin/`, DSH telemetry and opt-in transcript writes in `dsh-server/src/` and its Dockerfile, Compose, image workflow, deployment guide/script, `.gitignore`, `docs/17-ADMIN.md`, ADR-0016, README, and this task directory.
- Acceptance: authenticated `/admin` with live and explicitly labelled synthetic insights; no raw text, contacts, apartments, or user IDs in analytics; the optional transcript archive is separately mounted, access-gated and retained until manually removed. Existing middleware routes and deployment without admin still work. Synthetic tests cover aggregation, outage state, privacy, transcript access, and auth.
- Review: independent agent, then external non-author before merge.
