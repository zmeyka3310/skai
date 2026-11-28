# ADR-0018 — Default to demo transcript viewing when recording is enabled

This decision changes only the viewing default in [ADR-0017](0017-demo-chat-archive.md). In Compose, when demo recording is enabled, an existing admin session can read the separate demo archive without a staff CIDR or another setting. No transcript is available without authentication. Staff capture, viewing flags, and network controls are unchanged.

`SKAI_VIEW_DEMO_CONVERSATIONS` in `admin/.env` overrides the default: `0` restores the staff archive's existing viewing rules without stopping demo recording; `1` selects the demo archive even if recording has stopped. With neither setting enabled, general-purpose production Compose defaults demo recording and viewing off.
