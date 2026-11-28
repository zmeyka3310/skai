# Work log

- 2026-11-28: Claimed T-004 by creating its isolated branch/worktree. Read the review, voice, deployment and coordination requirements. Kept the browser and paid API boundaries separate; no changes to chat transport or transcript archives.
- 2026-11-28: Passed offline tests and local Traefik routing smoke; independent review identified the need to pull images before shutdown. Moved the pull and added an offline failure-ordering regression to CI.
