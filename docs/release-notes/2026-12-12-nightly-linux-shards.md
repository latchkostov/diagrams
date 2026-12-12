## Nightly Linux shards and Dev downloads

Linux Build ×3 now uses sixteen whole-file shards. Every spec still runs exactly three times,
with three workers, zero retries and the same thirty-minute action deadline. Dev still runs once
across eight shards. Tests check complete, disjoint spec coverage and the repetition multiplicity.

The November 2 timing profile had twenty-two missing current specs. The existing
`scripts/e2e-shard.mjs --update` refreshed it from twenty-three complete Build reports in
[December 11](https://github.com/latchkostov/diagrams/actions/runs/48713898569) and
[December 12](https://github.com/latchkostov/diagrams/actions/runs/48931166729).
The interrupted December 11 shard 10 is excluded. There are 222 measured files; four newer files
still use the measured mean (72.1 seconds), explicitly reported as missing. Measurement dates and
the refreshed-file set are recorded in the profile. Every shard summary now shows those dates,
observed/baseline ratios and missing or retained samples, with the refresh command.

Before: the December 12 action durations below include setup; December 11 shard 10 hit the deadline
and shard 11's tests alone took 29.3 minutes. After: projections use the refreshed weights, three
repetitions / three workers, plus three minutes for setup and the worker tail. Actual December 12
setup overhead ranged from 33 to 61 seconds. The conservative bound also adds 20% cost variation.
These are projections, not a dispatched Nightly measurement.

| Shard | Before, Dec 12 action minutes | After, projected minutes | After, conservative minutes |
| ----- | ----------------------------: | -----------------------: | --------------------------: |
| 1     |                         25.33 |                    19.97 |                       23.36 |
| 2     |                         25.13 |                    19.98 |                       23.37 |
| 3     |                         24.27 |                    19.95 |                       23.34 |
| 4     |                         21.87 |                    19.98 |                       23.37 |
| 5     |                         18.48 |                    19.98 |                       23.37 |
| 6     |                         17.05 |                    19.95 |                       23.33 |
| 7     |                         25.23 |                    19.95 |                       23.34 |
| 8     |                         20.58 |                    19.98 |                       23.38 |
| 9     |                         21.48 |                    19.95 |                       23.34 |
| 10    |                         28.53 |                    19.97 |                       23.36 |
| 11    |                         28.32 |                    19.95 |                       23.34 |
| 12    |                         22.20 |                    19.96 |                       23.36 |
| 13    |                             — |                    19.98 |                       23.37 |
| 14    |                             — |                    19.98 |                       23.38 |
| 15    |                             — |                    19.96 |                       23.36 |
| 16    |                             — |                    19.98 |                       23.37 |

The worst conservative projection leaves 22% spare. Reverting either the measured profile or the
sixteen-shard matrix makes the regression tests fail.

Dev skill downloads now use ordinary level-nine DEFLATE in the existing worker, avoiding the
production multi-candidate/Zopfli size search on demand. A same-host cold ZIP probe
(`node scripts/bench/skill-dev.mjs --zip`) went from 5,378 ms / 827,179 bytes to
102 ms / 859,019 bytes with identical extracted files. Production retains its existing compressor
and its compressor's pinned same-payload ZIP bytes. These measurements isolate serving/compression using the committed viewer;
they exclude fresh viewer compilation and are observations, not test timing limits.

The visible-subject camera test seeks to the same Doors open narration instead of running every
traffic/render tick for setup (12 seconds in the failing Nightly trace). The toast layering test
waits for the stencil library's loading shell to hand over to the downloaded component before
measuring its pin button. Both have the same test ID: a handle resolved from the shell detaches
during handover, so boundingBox returned null despite the preceding visibility assertion.
A camera-idle wait did not resolve this race in the Build run. All camera, hit-target,
focus, toast and download assertions remain. No deadline, budget or retry setting was increased.

Loaded repetition also exposed a product bug at the exact frame edge: a DOM-derived wheel delta
was 374.66668701171875 rather than 374.66666666666663, leaving the internal subject coordinate
0.000020345 pixels outside the frame. Follow unnecessarily recentered the visible card by 388 pixels.
Follow now uses the same 0.01-screen-pixel precision as frame-edge clipping. Four-side regressions
retain the camera for that rounding difference and still require a reveal for an actual 0.02-pixel
crop. They fail with the original geometry restored. The browser camera equality assertion stays exact.

No parity goldens are intentionally changed.

The circuit-breaker tutorial reproduced once in ten loaded Linux Dev repetitions, with the exact
December 3/7 missing-breaker-control signature. Its trace shows the Simulation section at y=336
when Playwright calculates the click, then y=721 after the pending inspector reveal scrolls the dock;
the click misses and the section stays closed. A Build trace identifies background Checks findings
arriving above the fields after the camera was already idle. The lesson now waits for the real worker
result and its rendered findings before measuring. Inspector disclosure recipes also finish selection,
focus and camera work, scroll the target into view and wait for stable geometry before clicking.
The lesson requests **open** rather than blindly toggling the section. A regression replays that
recipe with Simulation already open, checks that it stays open and enables the breaker through the UI.
