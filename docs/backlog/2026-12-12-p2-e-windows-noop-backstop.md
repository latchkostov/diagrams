## Existing Windows cache-free replay backstop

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
