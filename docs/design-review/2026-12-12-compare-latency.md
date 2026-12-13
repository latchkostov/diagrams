## Latency alongside completed work

The comparison reads the final snapshot of each completed simulation in
the existing Checks worker. The same destination selector controls processed
counts, throughput and p95. The comparison adds one row when the measurements
are comparable and no additional controls.

Both runs must have the same positive elapsed time and sampling scale.
A shared terminal must have one input. Each measured path must be asynchronous throughout. Each successful
completion must have a latency sample, and the measurement window must
start at zero. An effective fault change resets the histogram even when
no work has yet completed. Checking the window start catches this case.
Cache response timing and synchronous reply timing have different meanings
and are excluded.

The comparison uses native sampled counts before converting processed work
to real messages. Percentiles already use milliseconds. A zero duration
sample is valid, while a run with no successful completions has no p95.
Animation travel is excluded. Incomplete work can make the slower run look
faster, so the table retains completed counts and offers no ranking.

Use the [Lab walkthrough](../release-notes/2026-12-12-compare-latency.md)
to compare both metrics. Changing the pair never starts another run.
