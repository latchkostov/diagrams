## Drill report: agent evidence and a gallery example

The run-end drill report (`src/sim/drillReport.ts`, `src/live/DrillReport.tsx`) is shown in the live view
only. Follow-ups:

- Carry drill windows into the agent's run report and checks evidence, so an agent can compare drills.
- A gallery example built around a dependency outage, comparing no breaker, timeout plus breaker, and
  failover through a health-checked gateway, with drill goldens in parity.
- Manual faults applied from the node menu during a run are not windows yet; only timeline fault steps are.
