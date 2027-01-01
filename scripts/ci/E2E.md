# E2E CI setup and measurements

`CI` is the check to require. It covers every other job, among them `Types, lint, unit, build`,
`Build E2E variants` and the browser shards: `E2E 1/18` through `E2E 18/18` on a pull request,
`E2E 1/8` through `E2E 8/8` on `master` and `ci/**`. Shard names change with their number, so require none of them.

CI builds all four variants (e2e, preview, internal, locked) once, starting with the run. The same-run `e2e-builds` artifact contains only those
dist directories. Every shard downloads it into `tests/.output`, checks the variants
it needs, and serves them with `E2E_PREBUILT=1`. A missing artifact fails the run;
shards never rebuild to hide a missing producer output. Each shard still serves only
the self-host variants selected by its own spec list.

The producer resolves the Playwright container tag from the installed lockfile-pinned
package, so a dependency update does not require a second version pin. Chromium and
system libraries come from that image; the CI shards skip browser cache restoration
and apt. Nightly keeps the action's default local-build/browser-install path, including
its dev target and independent self-host selection. See the upstream
[Playwright Docker instructions](https://playwright.dev/docs/docker).

Dev-target shards also build and verify the e2e production artifact: framed-header
tests proxy production HTML even while the editor runs against Vite dev. Playwright,
the local CI builder and prebuilt verification share `requiredProfiles` from
`scripts/e2e-profiles.mjs`; `build dev <specs...>` builds the same variants that
`check dev <specs...>` requires. Without `E2E_PREBUILT=1`, Playwright builds each
production artifact before starting its preview server.

A shard whose Playwright passes is then checked against its plan (`scripts/ci/e2e-complete.mjs`): every planned
spec file must have run a test, unless it is listed there as skipping on purpose. Spec file names may hold only
letters, digits, `_`, `.` and `-`; the planner refuses others, which a shell or Playwright could misread.

## Refresh duration estimates

Download all `e2e-durations-*` artifacts from a successful, representative CI run
of the current suite. Refresh explicitly and review the committed map:

```sh
gh run download <run-id> -p 'e2e-durations-*' -D tests/.output/durations
node scripts/e2e-shard.mjs --update tests/.output/durations
node scripts/e2e-shard.mjs --plan 18
```

Use a fresh download directory per run. The directory argument works in PowerShell
without shell glob expansion. The updater averages each test's successful first
attempt, excludes retries and failed/skipped attempts, preserves previous values
for uncovered files, and drops deleted specs. Do not mix runs from different suite
revisions. A spec without a valid estimate counts as the mean of the others, with a warning;
without any estimates the split is by file count. Files are dealt out longest first, each to the
least loaded shard; each whole spec belongs to exactly one shard.

## Compare runs

Record a baseline on the PR before changing the shard setup, then an optimized run
on the same PR. Download the jobs API responses after the runs finish:

```sh
gh api repos/latchkostov/diagrams/actions/runs/<before-id>/jobs > tests/.output/before-jobs.json
gh api repos/latchkostov/diagrams/actions/runs/<after-id>/jobs > tests/.output/after-jobs.json
node scripts/ci/e2e-timings.mjs tests/.output/before-jobs.json tests/.output/after-jobs.json
```

The table reports the longest shard job, the elapsed E2E path after change
detection (including what is left of the build, which starts beside it, and runner queues), and the overall path from
the first job start to completion of the `CI` aggregate. It refuses incomplete or
failed runs. Include both run links and any observed queue delay when reporting
results; shorter shard jobs alone do not prove a faster critical path.

JSON duration uploads, unique blob names, failure traces, and the merged failure
report retain their existing names and behavior.
