## Projecting the time to a tested traffic setting

A disclosure in the existing traffic check keeps the calculation out of the
toolbar and off the canvas. The [Kafka order pipeline walkthrough](../release-notes/2026-12-12-traffic-growth.md)
and the Lab's Inputs & capacity panel show the feature.

With a positive starting load, the target is the first higher stop that
exceeded a limit, or the highest tested stop if none did. The latter is
only the end of the search. Filters, quotas and caches can make demand
nonlinear between those points. The projection assumes a fixed mix and
capacity. It estimates time to a sampled load without forecasting a failure date.

The initial 10% monthly growth is an editable assumption. Enter at least
0.01%. The calculation divides the logarithm of the target-to-start ratio
by the logarithm of the monthly growth factor and rounds up to a whole
month. Changing the field never runs the planner again.

A zero starting load, an inconclusive check and an overload at the current
load offer no projection. After first use the disclosure stays available
until the panel closes. A changed workload immediately removes the old
estimate, preserving the field and keyboard focus through a new check.
Clearing the result leaves the assumption local to the panel.
