## Take a dependency down for a drill

A new **Dependency outage** preset in a simulation's **Add step** menu takes a
data store, outside API or model API down and brings it back 10 seconds later.
Watch how its callers cope: their timeouts, retries and circuit breakers react
to the outage, and health-checked routing sends new requests elsewhere.

The step's Fault kind is **Node outage**, and you can use it on any node.
Restoring the node, from its menu or from the trouble callout, brings back the
status it had before the drill. Saved diagrams play exactly as before. A shared
Live session needs everyone on the current version to use the new step.
