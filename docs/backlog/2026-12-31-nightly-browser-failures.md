## Nightly browser failures that are still open

Follow-ups from Nightly runs 52901410200 and 53088459103.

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
- **Verify the new Windows schedule on the next Nightly.** In 53088459103 the two stampede cases
  stalled together again (17 s in a single evaluation), as did the large Live cases (18–30 s clicks).
  Both breaker themes ran beside each other and fault ink. Outbox took 144 s versus 39 and 37 s
  on the previous nights. All builds had finished before these stalls. The reports show simultaneous
  delays, without host CPU samples. Check those cases and the W3 inspector load with two workers
  per host and one per file, and check the elapsed time including the queue for 15 hosts.
  Skill HTML playback and relay sharing passed this time (10.7 s and 3.2 s).
- **`tutorials-keyboard-4`, dots-and-sides, on macOS:** the next-edge shortcut did nothing once. No trace was kept.
