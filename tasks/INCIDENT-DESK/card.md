# INCIDENT-DESK · approved for merge

Owner: OpenCode, branch `incident-desk`, isolated worktree `INCIDENT-DESK`, based on `crm-requests`. Scope: DSH outage persistence, incident reports, internal staff transport, tool prompt; admin navigation, form, API, tests; Compose, DSH Dockerfile and service/deployment docs.

Staff must be able to declare a verified building affected now until a specified recovery time (Moscow time). A successful submission is durable, immediately visible through `skai_lookup_address`, and excluded from agent answers after expiry. Agent `skai_create_incident` records an unconfirmed report with building, symptom, severity, time and ID; reports do not establish an outage. The restored Incidents tab lists reports, building signals and confirmed incidents alongside the separate request register. Validate both independent paths end-to-end without model keys. No CRM records or contacts in incident payloads.
