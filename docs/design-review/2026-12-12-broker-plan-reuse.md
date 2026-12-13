## Reuse broker routing decisions within a capacity estimate

The planner can revisit a queue, topic or stream many times while a feedback
loop settles. Its route filters still see the same message type and request
address. Each analysis now remembers which subscriptions accept each class.
It counts duplicate consumer connections once per match, preserving edge order
and the share blocked by any matching deny rule. Changes to cache waits and
retry budgets invalidate the distribution weights.

One analysis can retain 16,384 entries, counting each class, active group and
allowed edge. Empty classes cost one entry. A class that would exceed the
limit discards its partial index. The planner continues one group at a time
for that class and later uncached classes, using the same arithmetic. Earlier
complete matches stay available. The limit bounds retained routing data.
A dense topic still needs to process every matching destination.

On a synthetic topic with 500 routes, 500 subscriptions and feedback, the
planner evaluated filters 250,000 times instead of 24,250,000. In a separate
Node 24 comparison with 64 routes, 40 consumers and 85% feedback, median
analysis time over five runs went from 267 ms to 92 ms. These measurements
cover the planner alone. They do not predict browser frame times.

Comparing complete results against the previous solver with Object.is found
no differences across 150 seeded diagrams and six targeted cases, including
overflow partway through a class and across brokers. The capacity tests cover
the work counts, fallback arithmetic, deny rules and weight changes.

The change adds no controls and leaves saved diagrams and playback unchanged.
