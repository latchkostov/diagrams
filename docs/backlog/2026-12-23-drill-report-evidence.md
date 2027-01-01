## Drill report: Free play and failover

The run-end drill report (`src/sim/drillReport.ts`, `src/live/DrillReport.tsx`) covers timeline fault steps and
[faults applied by hand](../research/faults-by-hand.md), and agents read the timeline's with `check_diagram` and `drills: true`. Follow-ups:

- Free play has a report for deployments only: no other fault made by hand has an end of its own there.
- The gallery's outage example compares a timeout, a breaker and a fallback. Failover through a health-checked
  gateway isn't part of it; the Zone outage drill shows that on its own.
