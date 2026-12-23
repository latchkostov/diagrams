## See what a drill cost when the run ends

A simulation with fault steps now ends with a **Drill report** under the run's
result. For each fault window it lists the messages lost, the callers whose
calls into the fault were lost, timed out or cut off by a breaker, the slowest
source's p95 latency before and during the fault, and how long after the
restore messages kept dropping. A fault the timeline never restored says so.

The report comes from the same deterministic run, so replaying or scrubbing
gives the same numbers. Runs without fault steps are unchanged.
