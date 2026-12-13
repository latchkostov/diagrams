## Windows cache-free replay backstop

### December 12 follow-up

On Windows at `171093ae`, a single Vitest worker reproduced both timeouts with
`-t "free-thread|doors-open"`. The blocking-call case took 6,997 ms and Black Friday
took 5,394 ms. Keeping both serializations and skipping only successful per-tick
assertion construction still took 5,045 ms on an isolated blocking-call run.

The replay test now compares ordered snapshot data directly. Differences and
special values still go through the original serialized comparison. Each 10 ms
tick keeps both snapshots and the random draw check. Saved runs also compare
their final playback states.

All 191 cases passed together on Windows with one worker. The two cases above
took 4,800 and 3,699 ms respectively. The two retry-storm cases in the November
report took 3,275 and 3,130 ms. The slowest case had 200 ms to spare under the
unchanged five-second timeout. These timings are single observations and can
vary with host load.

### Original report

P2-E's extended cache agreement and cache-free playback run reported 1,363 passed, four expected
failures, and two five-second timeouts: Black Friday `doors-open` and blocking-call `free-thread`.
The run used two workers alongside other verification. The extended agreement file passed; the
timeouts were both in `src/sim/caching.noop.heavy.test.ts`.

Only those two cases were checked twice in an isolated, unmodified archive of `origin/master`
at `b7877b920657b8d0473696ab6eb60dea99094175`, inside this worktree's ignored output directory,
sharing installed dependencies. Both clean-master runs reported:

```text
Test Files  1 failed (1)
Tests  1 failed | 1 passed | 189 skipped (191)
```

`free-thread` hit the unchanged 5,000 ms backstop both times (6,396 and 6,327 ms of test work);
Black Friday `doors-open` passed both times. This extends the existing evidence in
`2026-11-03-w3-noop-windows-timeout.md`. No assertion, comparison tick, workload or timeout is
changed. Revisit the fixture's retained comparison work separately. No full suite or gate was run
on master.

The one isolated branch rerun of those two cases has the identical summary: Black Friday passes,
and only the already reproduced `free-thread` backstop fails.
