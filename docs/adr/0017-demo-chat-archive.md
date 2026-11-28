# ADR-0017 — Default password-only archive for the hackathon stack

The synthetic-data hackathon base Compose stack records every valid, session-bound chat submission to middleware, even if classification or DSH rejects or fails the turn. It records the assistant reply when one is returned, otherwise an empty reply. The browser voice simulator uses this same path. For native protobuf VOICE requests, DSH records the submitted text and any reply. DSH stays private and enforces any configured service token. No capture of invalid/unauthenticated requests, raw media, or past messages. Neither archive is accessible without admin authentication or included in logs, analytics, or public APIs. There is no automatic deletion.

Production Compose defaults capture off; only enable it on a synthetic deployment. `SKAI_DEMO_CHAT_ARCHIVE=0` also disables capture in the base stack. Recording does not require an admin process, session, or open tab. `SKAI_VIEW_DEMO_CONVERSATIONS=1` in `admin/.env` separately selects the demo archive for authenticated viewing without staff CIDRs. Without that setting the staff archive retains its existing rules. Demo and staff storage remain separate.

[ADR-0018](0018-default-demo-transcript-viewing.md) supersedes the demo viewing default above; the recording and storage rules still apply.
