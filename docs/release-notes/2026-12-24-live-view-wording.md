## Clearer wording in Live view

- Counts read correctly at one: "1 step", "1 check", "1 delivery", "1 traffic profile".
- The event log reads as sentences do: "Payments: received OrderPlaced #42", not "Payments deliver OrderPlaced #42".
- A circuit breaker's line names its caller once: "Orders: breaker to Payments opened (62% failing over 10 s)".
- An event about a node called "Target #42 (EU)" keeps that name whole.
- The reason for a fallback is short: "answered from a fallback (Reviews: timed out)".
- A mark on the timeline names its node, not the node's id.
- A step that changes a setting lists settings by name, "Latency (ms)" and not `latencyMs`.
- An exported HTML file's event log and traces use the same words as the app: "no route matches", not `route-not-found`.
- When a Checks fix can't be applied, the message says what to do next.

AI agents still get the same reports.
