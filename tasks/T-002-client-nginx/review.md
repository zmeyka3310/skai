# Independent review

The read-only subagent found two blockers: incorrect pinned action revisions in the frontend publish job and inherited Nginx access logging of query strings and referrers. It also verified the container restrictions, Compose route isolation, and client tests and noted the documented first-update image availability requirement.

Remediation: frontend publishing now uses the same pins as the admin image job, Nginx disables access logging, and the smoke test checks that a synthetic query/referrer marker is not logged. Both architecture smoke tests passed after the fixes.

Follow-up: the subagent confirmed both blockers are closed. GitHub returned HTTP 200 for all four pinned action definitions, and the container privacy smoke check passed.

External review: **approve**. The requester confirmed approval of `95b46c2` as the non-author reviewer and authorized merge and push to `main`.
