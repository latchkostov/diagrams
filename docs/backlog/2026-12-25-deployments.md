## Deployments: left for later

From [the plan](../research/deployments.md). A deployment (`src/sim/rollout.ts`) covers rolling, canary, blue-green and all
at once, with a rollback on errors.

- **More rollback rules.** A latency limit: today a version that is only slow is never rolled back by itself.
- **More shapes.** Linear shifts and several canary steps.
- **Versions that never become ready**, with a progress deadline.
- **Finishing work in progress** before an all-at-once stop, instead of cutting it short.
- **The pause consumer groups take** while they rebalance.
- **A report for a deployment made by hand** in Free play. Like other faults applied by hand, it has no drill window
  ([drill report evidence](2026-12-23-drill-report-evidence.md)).
- **Restore during a gap.** While an all-at-once deployment has nothing running, the Fault menu says **Restore** for the
  component, as it does for anything that is down. It does nothing then; **Roll back** is the way out.
- **Gateways and load balancers** as something to deploy to.
