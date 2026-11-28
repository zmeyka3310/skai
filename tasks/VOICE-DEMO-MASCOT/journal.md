# Journal

- Claimed an isolated worktree and recorded the mascot state and fallback requirements before implementation.
- Reused the client's three source Lotties; added state-specific presentation, serving, and deployment packaging. Verified mocked calls, browser behavior, and the production image.
- Closed independent review findings for playback stalls, optional files, and Lottie render errors. Synchronized the playback fixture with actual fake playback start instead of a fixed event-loop tick.
- On user request, restored the original shader planet and static fallback at center, with Skai in the left column. Restarted the local preview.
- Replaced the side-by-side layout with the requested layered, frosted planet and blurred cloud. Restored Gemini Flash with Fenrir, replaced MP3 with PCM, and restarted port 3040 using the real middleware and voice service rather than synthetic replies. Upstream TTS returned 402 during a separate probe.
- On follow-up, removed the cloud from the voice demo, restored the planet's original opacity while keeping the backdrop blur, and returned to Nadia MP3. Restarted the local preview without mocks.
