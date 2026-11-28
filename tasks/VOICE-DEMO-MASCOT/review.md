# Review

- Independent review found two runtime blockers: speaking motion continued through stalls, and missing assets or Lottie render errors could prevent fallback. Both were addressed and rechecked: waiting/playing update the stage while keeping the interruption position; optional files can be absent and failed Lottie clips cannot become active.
- The follow-up identified a race in the playback test. It now waits explicitly for `FakeAudio.play()`, verifies cleanup, and has a deadline. The reviewer confirmed no remaining blockers; all 7 audio tests passed in the final recheck.
- External review: pending. Do not merge before approval.
- Read-only layout review: no implementation blockers. State handling and the static fallback were preserved; corrected the task text to say beside, not behind. The final layout uses symmetric side columns to retain the planet's original center, verified in Chrome.
- Follow-up review after the requested frosted overlay and Gemini restoration: fixed delayed PCM `onended` handling by detecting underruns against the audio clock; regression test and review recheck passed. Matched the static frost to the fallback core. Live verification remains blocked by OpenRouter HTTP 402.
