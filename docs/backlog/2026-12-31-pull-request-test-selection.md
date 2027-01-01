## Run only the browser tests that reach a pull request's change (parked)

The branch `smart-ci` (pull request #574) has a working version. It is parked: it gains little and can hide failures.

**Idea.** A nightly build in which every function reports its first run gives a map of which spec file runs which
function. A pull request then runs the spec files that reach its changed lines, those it edits, and a fixed set of ten.
Anything unknown runs everything, and `master` runs the whole suite after each merge.

**Measured gain.** About 4% less browser work, by an independent replay of the last 30 merged changes (2 of 30 gain
anything): most changes touch files that every screen uses, or that run everything. `smart-ci`'s own replay of 30
changes gave 303 of 317 test-minutes. More parallel jobs gave nearly all of the speed, and ship without the selection.

**What it would have caught.** 84 of 85 failures (run and spec file) of 26 failed pull request runs, December 12 to 31.
Caveats: 46 of the 85 come from one run, about ten look flaky, the earliest runs were checked against a later map, and
most selections were nearly the whole suite. Capping the selection to save real time kept only about 59%.

**To fix first:**

- Dependencies the map misses: the standalone viewer, examples, fixtures read while a module loads, message catalogs and
  CSS classes.
- Changed lines that belong to no mapped function.
- Callers added after the map was made.
- Markdown that ships with the product (`skills/`, `src/`).
- Proof of where a map comes from and that it is complete, before it is trusted.

Worth another look when the suite is much slower, or the app's shared files are split so that a change reaches less.
