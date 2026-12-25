## Latency budgets: what the second round left

- **A waiting service's own times in Live.** A service that other components wait for has a measured response time (its
  expectations and the budget dialog use it), but its Latency row in Live only shows asynchronous latency, so it can say
  "No completed samples yet" next to a budget that starts from a measured p95. Show the response time there.
- **A budget for one connection.** It is measured at the component the connection leads to. A connection's own time would
  need a new metric in the file format.
- **Checks' evidence** says that a budget was missed, not where the time went. The worker could follow the calls as well.
- **p99.** It is measured, but isn't an expectation yet.
