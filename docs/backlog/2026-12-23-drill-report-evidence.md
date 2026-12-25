## Drill report: manual faults and failover

The run-end drill report (`src/sim/drillReport.ts`, `src/live/DrillReport.tsx`) covers timeline fault steps, and
agents read it with `check_diagram` and `drills: true`. Follow-ups:

- Manual faults applied from the node menu during a run are not windows yet; only timeline fault steps are.
- The gallery's outage example compares a timeout, a breaker and a fallback. Failover through a health-checked
  gateway isn't part of it; the Zone outage drill shows that on its own.
