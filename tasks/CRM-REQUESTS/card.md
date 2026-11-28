# CRM-REQUESTS · review

Owner: OpenCode; branch `crm-requests`, isolated worktree `.agents/worktrees/CRM-REQUESTS`. Claim valid through external review handoff. No external CRM dependency.

Scope: DSH domain storage/routes, runtime tracing, tool definitions and prompt; admin register API/UI and tests; tool-name allowlists, Compose/Docker volume wiring, README/deployment docs, task evidence.

Acceptance: confirmed connection requests and specialist bookings require a client name, callback phone, verified building and apartment, plus an available tariff or a reason and bookable window. Persist before returning an ID. Offer rolling Moscow-time demo slots with capacity; reject conflicting writes. Reschedule or correct a future visit by ID within its originating client session without creating a second visit. Provide a login-protected paged admin list with current details. Keep contact details out of analytics and operational logs. Verify offline, including restart, rejected mutations and read-only consumption.
Live-demo clarification: start with all future slots open. Confirming a selection removes it for everyone; rescheduling releases the original slot.

Review follow-up scope: exact building match and middleware→DSH turn continuity metadata plus HTTP integration tests. A rejected customer turn invalidates confirmation without forwarding rejected content to DSH.

Admin navigation: replace the incidents/network tab with the operational request register. Keep network alerts on Overview and analytics on Demand.
