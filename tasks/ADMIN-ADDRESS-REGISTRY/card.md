# ADMIN-ADDRESS-REGISTRY — awaiting external review

Owner: OpenCode. Branch `task/admin-address-registry`, isolated worktree `skai-admin-address-registry` (base `2d15b46`).

Scope: `dsh-server/src/{synth,incident-desk}.js`, `admin/server/{api/incident-buildings.get.ts,utils/incident-desk.ts,utils/insights.mjs}`, `admin/app/components/IncidentPanel.vue`, `admin/test/{incident-lifecycle.test.mjs,insights.test.mjs,smoke.mjs}`, and this task folder.

The Incidents panel must let staff find buildings in the same loaded registry as the agent, not only the five curated demo buildings. Keep the curated buildings as quick picks when the search is empty. Replace the dropdown and manual search with debounced, inline suggestions from a street prefix (at least two characters), optionally narrowed by exact house number. Return at most 20 canonical choices (plus a flag when there are more), including the district when known. Exact street matches rank before prefix matches. Only a selected registry key can be submitted, and editing a query clears selection and invalidates outstanding results. Show official registry labels for reports and outages, including buildings outside the demo set. Never send apartments or contact details in the building search response.

The dashboard's analytics reader must accept registry keys with numbered streets, locality qualifiers and the `№` symbol without accepting an apartment or changing the DSH writer's registry allowlist.

Integration: authenticated `GET /api/incident-buildings?street=…&house=…` (`house` optional) forwards only those validated parameters to `GET /buildings` on the private incident socket. Both use `{ buildings: [{ address_key, street, house, district }], truncated }`. `/desk` keeps its existing quick picks and adds `street`/`house` to report and outage rows. The registry stays in DSH and is not bundled into admin. Existing write authorization and lifecycle remain unchanged.

Rollout: deploy the DSH and admin images together to enable search. No new volume or environment variable is needed. The running DSH process loads the registry at startup; admin searches that loaded version.

Acceptance: offline tests verify generated and curated buildings, bounded results, invalid/unauthenticated lookup, and that an incident created from a search result reaches agent facts and can be finished. Verify the admin build and deployment script before review.
