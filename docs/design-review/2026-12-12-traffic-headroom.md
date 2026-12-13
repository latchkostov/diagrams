## Traffic limits in What if

One secondary button follows the presets inside the existing Inputs panel.
It becomes **Cancel check**, then **Clear result**, in the same keyboard position.
A polite status reports the outcome in words. Longer lists expand in place.
The toolbar, canvas and Inspector keep their existing controls. The Inputs &
capacity Lab preset and the public Kafka order pipeline demonstrate the check.

The heat map and the check share the diagram, effective simulation, node status
and ready replica counts. The check uses the current absolute traffic multiplier
and then the higher slider positions, including the exact 1.25× stop. A limit
must be exceeded. Exact saturation alone does not count. Requests above a
route quota count even when the router has no overall capacity limit.

The scan stops at the first tested overload. Several components can exceed
limits at that setting because the planner carries offered demand downstream.
Their order does not establish causation. This estimate says nothing about when
a queue fills, how quickly autoscaling reacts or how many messages are lost.

Opening the panel starts no scan. Each animation frame schedules one analysis
without fix sizing. The scan compiles the effective topology once. The existing
planning budget charges for three analyses when sizing a fix. Here each step
reserves one analysis under the same work ceiling. It subtracts the fixed
broker costs and spends the remainder on solver iterations, up to the usual 256.
If the plan needs more iterations, the check explains the limit and
discards the partial estimate.
The check budgets for request routes, distinct cold cache distributions and repeated
cache band calculations. After a step that takes more than 8 ms, the next
frame is left for playback. Ordinary heat maps and sizing keep their previous limits.

Closing the panel or changing the plan cancels pending work. A result stays
local to this panel and never enters the document, Undo history or shared run.
