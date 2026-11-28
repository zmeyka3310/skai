# ADMIN-INSIGHTS — independent review

## Dashboard and staging

Initial review requested changes: untrusted outage addresses, demo lookups leaking into real signal aggregation, a global login failure bucket, and noncanonical building grouping. DSH now validates building keys against the catalog, the staged signal path bypasses live collection entirely, per-client throttling uses sanitized Traefik client identity, and building reports group by canonical key. The independent re-review approved all four fixes with no remaining blockers in that scope.

## Conversation archive

Separate review of ADR-0016 identified two blockers: the staff-only boundary was only documented, and debug routes could add turns to the same threads as the trusted transport. Fixes check staff CIDRs on every transcript request using forwarded identity only from the pinned Traefik peer on a dedicated network, archive only token-authenticated protobuf turns, and namespace debug session IDs separately. Regression tests cover off-network access, untrusted forwarded identity, and debug/transport separation. External non-author approval is still required before merge.

Independent re-review confirmed the access and attribution fixes and identified a possible fresh-network IP allocation collision. Dynamic addresses now come from a pool excluding Traefik's static IP. A fresh Docker network test started admin first and Traefik second without collision. Final independent verdict: approved; external approval pending.
