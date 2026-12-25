# Simulating a deployment

"What if the new version is bad?" A plan, written 2026-12-25, before the code.

## What a user gets

- Right-click a component that runs your code (a service, a function, a worker) → **Fault → Deploy a new version…**. A
  small dialog asks two things: how it goes out (rolling, canary, blue-green, all at once) and what the new version is
  like (fine, slower, fails a share of its requests). **Deploy** starts it in the running simulation.
- The component's card shows both versions while they run side by side: a row of dots, one shape for the old version and
  another for the new one, with a line of text ("New 1 of 4 · 10% of requests").
- If the new version fails more than the limit after the watch time, it is rolled back.
- The same thing is a drill in a simulation's timeline ("Deployment"), saved in the file. At the end the drill report
  tells the story: how many requests met the new version, how many failed there, when it was noticed and when it was
  undone. **Compare strategies** plays the same simulation again with each of the other strategies and shows a table.

It is a simulation of a rollout, not a prediction of a real one. Every number in it comes from the diagram's settings.

## What real tools do

Read 2026-12-24, in each tool's own documentation.

| Tool                                                                                                     | What it says                                                                                                                                                                                                                                          | What we take                                                                                                                |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [Kubernetes Deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)           | `RollingUpdate` is the default. `maxSurge` 25% rounds up, `maxUnavailable` 25% rounds down, and they can't both be 0. `Recreate` ends every old Pod before it makes new ones. A failed rollout is reported; the controller itself does not roll back. | The rolling algorithm, its rounding and its defaults. All at once is `Recreate`. Rolling back is a setting, and can be off. |
| [Argo Rollouts](https://argo-rollouts.readthedocs.io/en/stable/features/canary/)                         | A canary is a list of weights and pauses. With a traffic router the old version stays at full size, so an abort sends everything back at once. Failed analysis aborts.                                                                                | One canary step, a pause, then the rest. The old version stays full while the canary runs.                                  |
| [Flagger](https://docs.flagger.app/usage/deployment-strategies)                                          | Checks the success rate every interval (99% in its examples) and rolls back after a number of failed checks.                                                                                                                                          | An error limit and a watch time.                                                                                            |
| [AWS CodeDeploy](https://docs.aws.amazon.com/codedeploy/latest/userguide/deployment-configurations.html) | `AllAtOnce`, `HalfAtATime`, canary (10% for some minutes, then the rest), linear. Automatic rollback is something you turn on.                                                                                                                        | Default canary share 10%.                                                                                                   |
| [Lambda aliases](https://docs.aws.amazon.com/lambda/latest/dg/configuring-alias-routing.html)            | An alias splits requests between two versions by weight.                                                                                                                                                                                              | Functions shift traffic. They have no instances to replace.                                                                 |
| [App Service slots](https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots)            | Every instance of the new slot is warmed up, then routing is swapped. Swapping back undoes it.                                                                                                                                                        | Blue-green: start a full second set, switch, keep the old set for a while.                                                  |
| [Azure Container Apps](https://learn.microsoft.com/en-us/azure/container-apps/revisions)                 | Single-revision mode keeps the old revision serving until the new one is ready. Multiple-revision mode splits traffic by percent.                                                                                                                     | The same two ideas.                                                                                                         |

## The model

One node, two versions. Each request is handled by one of them, chosen when work on it starts, and that decides how long
it takes and whether it fails. Which version a request gets is counted out in turn (a running share), never drawn at
random, so it adds no random number and the rest of the run stays comparable.

| Strategy    | What happens                                                                                                                                     | Undo                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Rolling     | Kubernetes' algorithm: never more than desired + surge, never fewer ready than desired − unavailable. Requests go to either version by instance. | The same, backwards. It takes start times again.    |
| Canary      | Some new instances start beside the full old set and get the canary's share of requests. After the watch time the rest follow, rolling.          | While it is a canary: at once. Later: rolling back. |
| Blue-green  | A full second set starts, takes no requests, then takes all of them. The old set stays for the watch time.                                       | At once, while the old set is there.                |
| All at once | Every old instance stops, then the new ones start. Until the first is ready the component is down, and work in progress is cut short.            | The same again: a second gap.                       |

**Settings.** Asked: the strategy, how much slower (1, 2, 5, 10×), what share fails (0, 10, 50, 100%), and the error limit
that rolls it back (5%, or never). Under **More settings**: start time of an instance (3 s; a component with compute
resources uses its own), watch time (5 s), canary share (10%), surge and unavailable (25%, 25%). Real watch times are
minutes; the default is short because a saved simulation is seconds long, and the dialog says it is simulated time.

**Rollback rule.** Once the new version has served for the watch time, if more of its requests failed than the limit,
it is noticed and undone. The check goes on until the new version is fully out and has been watched once more. A
version that is only slow doesn't trip an error limit, as in real tools; the report shows what it cost.
With no requests there is nothing to judge, and the rollout goes on.

**A canary's share** is an exact weight for requests, as with a traffic router. Work pulled from a queue has no router,
so there the share is by instance.

## Decisions

1. **An engine change, small.** A preset built from "slow" and "fail" can't show two versions at once, instances that
   take no work, or a rollback that depends on what happened. The state machine lives in its own file, which loads with
   the scaling policies, only when a run needs it. The engine gets a few hooks behind `if (node.rollout)`.
2. **Deterministic.** The rollout is plain state on the node, stepped by the simulation clock, so checkpoints hold it and
   seeking replays it exactly.
3. **Autoscaling** goes on deciding how many instances are wanted; the rollout decides which version they are and does
   the starting and stopping until it ends. Then the autoscaler has them back.
4. **Breakers, retries and health-checked routing** need nothing special. A failed request fails like any other. A gap is
   the component being down. A retry in place is handled by whichever version gets it next.
5. **Other faults on the component** add up: a slower dependency multiplies with a slower version, and two failure shares
   combine as independent ones. While a zone is down the rollout waits; its instances can't start.
6. **One instance.** Rolling starts the new one first (surge rounds up to 1), so there is no gap. All at once has one.
7. **Queue consumers.** When instances come and go, partitions move as they do with scaling. The pause real consumer
   groups take while they rebalance is not modelled.
8. **Functions** offer canary and all at once. Traffic shifts at once and there is never a gap. Rolling and blue-green
   mean the same thing as all at once there, and play as it.
9. **Not offered**: databases, caches, brokers, gateways and load balancers, people and devices, other companies' APIs.
   You don't deploy your version of them, or a restart there means something this model doesn't know.
10. **Checks counts them as planned.** Requests a bad version loses are lost on purpose, like in any drill, so the
    component itself gets no finding. Callers without a retry still get theirs: they did lose those requests.
11. **After it ends** the diagram's component is the new version (or the old one, undone). A bad version that nobody rolls
    back stays bad until the run restarts. **Roll back** in the same menu undoes it by hand, and so does the warning
    that appears while messages are being lost. The warning follows the calls that fail, through a gateway for example, to
    the component they fail at.
12. **A failed request counts once.** The simulation's "lost" adds up every component, so one failed order counts at
    Checkout and again at Shoppers. The headline, the story and the table count requests the component itself failed. Other
    losses appear only when those requests don't explain them, with the component that had them.
13. **The headline is the deployment's** ("Rolled back after 8 s: 15 requests failed at Checkout") when it is to blame for
    at least half of what the run lost at its worst place. It is to blame for what a failing version failed, for what
    failed while an all-at-once version left nothing running, and for callers that gave up on a slow one. Those are counted
    one by one: timeouts on the way to it, requests turned away because too many were waiting, and what a breaker those
    opened refused. Whatever else the same callers lost isn't its doing, so a version that is only slower, or as good as
    the old one, is never blamed for another fault that happens meanwhile. Of two deployments, one that failed requests
    itself comes first, and then the one that cost more.
14. **While an all-at-once version starts**, the Fault menu has no **Restore**: the component comes back by itself, and
    **Roll back** is the way out.

## File format

One new kind of fault in the timeline's existing `fault` action, and one new preset name, `deployment`:

```json
{
  "atMs": 5000,
  "action": {
    "do": "fault",
    "drill": "deployment",
    "fault": { "kind": "deploy", "node": "checkout", "strategy": "canary", "rate": 0.5, "rollbackAt": 5 }
  }
}
```

`strategy` is `rolling`, `canary`, `blue-green`, `all-at-once`, or `undo` (roll it back now, with no other setting). The rest is optional:
`factor`, `rate`, `rollbackAt` (percent; absent means never), `watchMs`, `startMs`, `share`, `surge`, `unavailable`
(percents). A setting left at its default isn't written. A file without a deployment stays byte for byte the same.

**An older app** opens such a file and keeps the drawing. It doesn't know this fault, so it leaves out the one
simulation that has it, with its usual warning that it was skipped. (Checked with the validator of the version before
this one: "unexpected fault property. The app would drop this simulation.") If the file is then saved there, that simulation is
gone from it. This is what happened with the node outage and cache purge faults too. An older app following a live
session ignores the deployment, and shows the component as unchanged.

## Edge cases

- Scaled to zero: there is nothing to replace; the next instance is the new version.
- A second deployment during a first: the version that serves more counts as the old one. The report closes the first
  with its own numbers and says another version replaced it.
- A component that was down, or gets instances back by hand, during a rollout: they run the version that is going out.
- The run ends, or is paused, half-way: the report says it wasn't finished.
- Capacity changes while it rolls (the autoscaler, or a hand): the rollout heads for the new number.
- Deleted component, or one that changed into something that can't be deployed: the simulation asks for a new target,
  like any drill.

## Left out, for the backlog

Linear shifts and several canary steps; versions that never become ready, with a progress deadline; a latency limit for
the rollback; finishing work in progress before an all-at-once stop; the rebalance pause of consumer groups; a report
for a deployment made by hand in free play; gateways as a target.
