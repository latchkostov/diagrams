## Live health and proven fixes: what is left

- **The public retry storm never shows a proven fix.** At 300 requests a second, two replays need more than the 100,000
  messages a verification may use, so the callout shows events. A replay at a smaller scale would fit, and would have to
  prove the same thing as a replay of the run itself.
- **Translate the new sentences**: `health.atEnd`, `hover.healthyNow`, `hover.receiver`, `canvas.troubleAttention`,
  `runResult.callsTimedOut`, `runResult.poolLimit`, `runResult.scaled`, `trouble.proven*`, `trouble.noneProven` and
  `trouble.givesUp`. They replace five retired messages, whose translations are still in the language files.
- **The exported viewer's policy** still allows `media-src blob:` for the recorder's preview, which is no longer in the file.
