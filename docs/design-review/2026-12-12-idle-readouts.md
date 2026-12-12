## Idle off-screen Live readouts

Screen reader users can explore nodes outside the viewport without moving keyboard focus. Keep the
accessible group and its meter in place. Check recent health and all optional labels on each new
publication before reusing a zero-count, zero-throughput summary. An active, down, paused or threaded
node still takes the full update path. Hover, viewport entry and capture restore the visual readout
as before. No controls, visible labels or focus rules change.

The cache checks the current language, catalog identity, group, meter, thread terminology and any
changed fault or capacity label. An opaque token identifies repeat notifications for a publication
without keeping the entire snapshot reachable from the badge. A missing meter is recreated.

### Verification

On the base revision, the new tests caught redundant formatting and stale text after a catalog
replacement. Warm badges now match fresh ones through health expiry, status changes, meter changes,
queue limits, latency, cache and fleet details.

In a separate happy-dom comparison through the viewport watcher, the baseline called each formatter 4,000
times and read meter attributes 24,000 times across eight updates of 500 idle badges after warm-up.
The new code skipped all those calls and reads. With one changing badge, each formatter ran eight times. With all 500 changing,
each still ran 4,000 times. Markup and focus matched.

A separate comparison replayed recorded LiveController output and health readings. Each case used
seed 7, a five-second warm-up and 16 updates at 125 ms intervals. All nonbroker readouts were treated
as off-screen. The following counts measure skipped formatting. They do not measure frame time.

| Workload              | Skipped | Visits |
| --------------------- | ------: | -----: |
| Pipeline 500 at 1×    |   1,542 |  5,376 |
| Pipeline 1,500 at 1×  |   6,230 | 16,000 |
| Pipeline 500 at 10×   |   1,216 |  5,376 |
| Pipeline 1,500 at 10× |   3,712 | 16,000 |
| Black Friday at 1×    |      64 |    800 |
| Shedding at 1×        |      16 |     64 |

Every compared badge had identical HTML. Savings depend on the number of untouched nodes outside
the pane. Once a node has processed a message, a quiet interval alone does not qualify it for reuse.
