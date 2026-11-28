# Review

Independent fresh-context subagent review: approve for external review, no blockers. Authenticated admin access, bearer-authenticated capture, archive isolation, staff behavior with the switch off, and declared scope checked. Reviewer reran the admin smoke and syntax checks.

Non-blocking follow-ups incorporated: clarify HTTP 200 fallback coverage in docs; verify independent staff capture when both capture flags are active without exposing staff-only records to the demo dashboard.

External non-author review is pending; do not merge before approval.

Default-on intermediate revision: changes requested because production inherited the capture default. Resolved by the production override in the capture/view separation revision.

Capture/view separation revision (`c7b1ddf`): independent subagent approved with no blockers. Confirmed base capture, production default off, separate authenticated viewing, unchanged protobuf relay and staff rules, shared UID/GID, and read-only admin mount. A Bun probe preserved all 20 concurrent appends. External approval is still pending.

Default-view revision (`e2d3db5`): independent review found no functional blockers. The decision-record blocker was addressed by preserving ADR-0017's original viewing decision and adding cross-linked ADR-0018 to supersede it. Admin requirements now clarify the two staff archive opt-ins.

External review verdict: `approve` (user authorized the merge after the ADR follow-up). After integrating the current `main`, the admin and middleware integration tests and production Compose preflight passed.
