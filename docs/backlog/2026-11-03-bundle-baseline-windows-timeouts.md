## Native bundle-baseline fixture timeouts under overlapping checks

The #432 review-round unit run on Windows passed 14,944 tests but all three tests in
`src/lib/bundleBase.test.ts` exceeded Vitest's existing five-second timeout while other builds and
Linux browser checks were running. Their durations were 14.8, 10.5 and 15.8 seconds. The same
unchanged spec passed in the separate bundle gate and passed an isolated rerun (three tests in
3.37 seconds). No timeout, assertion or reserve was changed.

## December 12 follow-up

The three cases now share two real checkouts. Each install has its own setup hook, and
each test has separate archives, dependency caches and pnpm probes. This cut setup from
31 Git calls and five installs to 11 Git calls and two installs per suite. The frozen
installs exercised by the tests are unchanged.

On Windows, three one-worker runs per revision with Vitest's module cache disabled took
4.30–5.05 s on `4529042b` (median 4.59 s) and 2.98–3.61 s with shared inputs (median
3.00 s). These are whole-file durations including setup and cleanup. The comparison
alternated which revision ran first and counted setup subprocesses on both revisions.
An injected failure after copying the second checkout left no fixture directory behind.

The original load was not reproduced. If the timeouts recur, record whether the delay is
in checkout setup, the real frozen install, or cleanup before changing the fixture again.
