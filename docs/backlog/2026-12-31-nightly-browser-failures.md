## Nightly browser failures that are still open

Found in run 52901410200, while fixing the others.

- **Live drops a simulation that waits for its code (dev server only).** Play in "What breaks first", with Live's code
  not downloaded yet, opens Live on Free play. StrictMode unmounts and mounts a new session once. In that first unmount
  `LiveSync.dispose()` (`src/live/session/liveSync.ts`) forgets the choice that waits for the scaling and cache code,
  and the run queue has already handed it over. Production mounts once and plays it. Keep the choice over that
  rehearsal: forget it only when the session really ends. `what-breaks.spec.ts` ("run, move through the rows and play")
  fails on the dev server now and then until then.
- **`lab.spec.ts`, part 6, stops loading at `patterns` (dev server only).** About 0.4 s into its 20th page load, after
  some 20,000 requests, everything the page still loads is aborted at once, with Vite's socket. It happened in about
  half of the runs beside other tests, and never with the lab test alone. The server didn't restart or reload, and
  Chromium's network process lived on and logged nothing. The cause isn't known.
- **Two heavy Live tests at once starve a Windows runner.** `cache-stampede` (2) and `live-large` (2) ran out of time in
  pairs, at the same moment, with single calls into the page taking 15 to 26 s. `skill-html`'s playback test was slow
  throughout, and `collab-room-relay-sharing` builds the app inside its 120 s fixture.
- **`tutorials-keyboard-4`, dots-and-sides, on macOS:** the next-edge shortcut did nothing once. No trace was kept.
