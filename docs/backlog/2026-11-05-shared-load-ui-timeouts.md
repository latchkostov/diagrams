## Whole-test timeouts under shared Linux load

The cache-aside branch's initial five-repeat UI run used six workers on three CPUs
while another gate occupied six shared slots. It finished with 1,067 passed,
43 failed and zero flaky cases. All ten cache-aside cases passed. The failures were
in `annotations.spec.ts`, `inspector-layout.spec.ts` and `inspector-live.spec.ts`.

## Clean-master evidence

A clean snapshot of `origin/master` at
`9cb33865770b2b89aebf9c5fc7b5146900e0bca3` ran only those three spec files, twice,
with the same six-worker/three-CPU settings. Its tracked files were clean before
the run. Reports are in the local ignored baseline snapshot's
`tests/.output/g/rqWmOR1/` directory.

```text
SUMMARY: 9cb33865770b2b89aebf9c5fc7b5146900e0bca3 | unit="not run" parity="not run" e2e={"passed":232,"failed":10,"flaky":0,"skipped":0} gate_failures=2
```

Both annotation tests timed out in both repeats:

- `annotations.spec.ts:944`: inline auto-growth and Inspector persistence limits.
- `annotations.spec.ts:1011`: adding annotations and shapes from the canvas menu.

The second repeat also timed out in all six variants of
`inspector-layout.spec.ts:172`: segmented labels at 1280/1440 px in English,
pseudo-localized English and Arabic. The first repeat passed those variants close
to their existing whole-test limit. The Live accessibility cases passed in both
baseline repeats and are not included in this pre-existing-failure claim.

## Follow-up

Reduce repeated setup or separate independent journeys in the long tests while
preserving their assertions and coverage. Keep real background-check readiness,
viewport/focus checks, persistence limits and locale checks. Do not increase time
limits or replace readiness with fixed sleeps. Recheck with declared shared-budget
workers and CPUs; the cache-aside PR also records balanced six-worker/six-CPU runs.

## December 12 follow-up

The segmented-label tests now open one fixture per test. Each width and
language still exercises the request and service together, the diagram and
note together, the traffic mix and the firewall. Each case keeps the real
background checks and selection settling. The request and service screenshots
keep their names.

The canvas menu tests group text, notes and zones together and split the
five shapes across two more cases. Each group opens the original pipeline
and adds and deletes several items, waiting for the Inspector to collapse
and the view to settle between additions. Both shape groups exercise ID reuse.

The long text test still checks inline growth, Inspector truncation, autosave
and reload on the same note in the original diagram. Its historical timeout
remains open. No deadlines, retries or assertions changed.

Two production Chromium runs of the same three specs on Linux used six
workers and three CPUs, starting from `b415054d` with this test split.
All 142 cases passed in each run, with no retries or skips. The slowest
segmented-label cases took 10.411 s and 10.403 s. The slowest menu cases
took 10.601 s and 12.602 s. The unchanged long text case took 27.087 s
and 26.193 s against its 30 s limit. These two runs leave little margin
for that case and do not establish the cause of the earlier timeouts.
