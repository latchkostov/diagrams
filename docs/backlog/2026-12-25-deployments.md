## Deployments: left for later

From [the first plan](../research/deployments.md) and [the second](../research/more-rollouts.md). A deployment
(`src/sim/rollout.ts`) covers rolling, canary in one step or several, blue-green and all at once, with a rollback on errors, on
slowness and after a deadline.

- **Finishing work in progress** before an all-at-once stop, instead of cutting it short.
- **The pause consumer groups take** while they rebalance.
- **Gateways and load balancers** as something to deploy to.
- **A report for a deployment made by hand inside a saved simulation.** Only Free play has one. The saved simulation's report
  still tells only what its timeline did.
- **The step on the card.** A canary's step is in the hover text and the event log. The card shows only its share.
- **The share in the dialog with autoscaling.** For a queue's reader that scales, nobody knows the number of instances before it
  runs, so the dialog says nothing there. The card shows the real share.
- **Room for the report in a presentation.** It covers the middle of the canvas while Free play goes on. A docked or smaller one
  would leave the component that was deployed in sight.
- **A long session.** The report and the comparison play Free play again from its start, in slices of 12 ms. Past a million
  messages the report has only the component's own numbers, and there is no comparison. A checkpoint from just before the
  deployment would remove both limits.
