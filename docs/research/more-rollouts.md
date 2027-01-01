# More ways to roll out

Planned 2026-12-25, before the code, and updated 2026-12-31 to what shipped. It follows
[Simulating a deployment](deployments.md). What is left is in the [follow-ups](../backlog/2026-12-25-deployments.md).

| Part                                        | Where                                                         |
| ------------------------------------------- | ------------------------------------------------------------- |
| Steps, deadlines and why it was rolled back | `src/sim/rollout.ts`                                          |
| Measuring both versions, and "too slow"     | `src/sim/rolloutPace.ts`                                      |
| The dialog                                  | `src/live/deploy/DeployFields.tsx`, `CanarySteps.tsx`         |
| The report in Free play, and the replay     | `src/live/deploy/HandReport.tsx`, `handRun.ts`                |
| Compare strategies                          | `src/live/deploy/compare.ts`                                  |
| Hand-calculated tests                       | `src/sim/rolloutMore.test.ts`, `src/live/deploy/*.test.ts(x)` |

## What a user gets

1. **A slow version is rolled back too.** Pick a version that is 2×, 5× or 10× slower, and the dialog asks one more
   thing: "Roll back when it takes" more than 1.5×, 2× or 3× as long as the old one, or never. The card, the event log and
   the report say it was rolled back **because it was slow**, with both times.
2. **A canary in steps.** Under More settings, "Canary steps": one step (as before), 5% → 25% → 50%, 10% more each time,
   or your own list. The watch time is the pause at every step.
3. **A report after a deployment made by hand** in Free play: the same words in the same place as after a saved
   simulation, with Compare strategies.
4. **A version that never gets ready**, and how long to wait before giving up on it.

## What real tools do

Read 2026-12-25, in each tool's own documentation.

| Tool                                                                                                                                                                                                                    | What it says                                                                                                                                                                                                   | What we take                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Flagger, metrics](https://docs.flagger.app/usage/metrics)                                                                                                                                                              | `request-duration` is one of its two built-in checks: P99 over the last minute, with a limit in milliseconds (500 in the example). Checks repeat; only a number of failed ones (10 in the example) rolls back. | Slowness is a limit of its own beside errors, over a window. One slow moment isn't enough.    |
| [Flagger, strategies](https://docs.flagger.app/usage/deployment-strategies)                                                                                                                                             | `stepWeight` and `maxWeight` for even steps, `stepWeights: [1, 2, 10, 80]` for a list.                                                                                                                         | A list of shares.                                                                             |
| [Argo Rollouts, analysis](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/)                                                                                                                            | A query and a condition. `initialDelay` waits before the first measurement. A result that is neither good nor bad is inconclusive, and pauses the rollout for a person.                                        | A slow start doesn't count. Too little to judge is said, not guessed.                         |
| [Argo Rollouts, canary](https://argo-rollouts.readthedocs.io/en/stable/features/canary/)                                                                                                                                | Steps are `setWeight` and `pause`. Without a traffic router, "a best effort attempt" by whole Pods; with one, the exact share, and the canary is scaled to match it while the old version stays at full size.  | Both cases, and saying which one it is.                                                       |
| [Spinnaker, best practices](https://spinnaker.io/docs/guides/user/canary/best-practices/) and [judge](https://spinnaker.io/docs/guides/user/canary/judge/)                                                              | Compare the canary with the old version running at the same time, not with a fixed number. A canary config can set the increase it allows as a multiple (`allowedIncrease`). No data is its own answer.        | The limit is a multiple of the old version, measured at the same time whenever it still runs. |
| [CodeDeploy alarms](https://docs.aws.amazon.com/codedeploy/latest/userguide/monitoring-create-alarms.html) and [configurations](https://docs.aws.amazon.com/codedeploy/latest/userguide/deployment-configurations.html) | A CloudWatch alarm stops a deployment. `Linear10PercentEvery1Minute`: 10% more each minute.                                                                                                                    | Linear is a canary with ten even steps.                                                       |
| [Kubernetes](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#progress-deadline-seconds)                                                                                                           | `progressDeadlineSeconds` (600) reports a rollout that is stuck. It takes no action. Argo has `progressDeadlineAbort`.                                                                                         | A deadline that rolls back, or none.                                                          |

## Rolled back because it was slow

**A multiple of the old version, not milliseconds.** Nobody who draws a diagram knows its milliseconds by heart, and a
fixed limit can't tell a slow version from a slow day.

**What is measured:** from when an instance takes a request until it is done with it, waiting for its own calls included.
Time in the component's queue isn't counted: both versions share the queue. For a component that answers nobody (a queue's
reader) it is the time a message is in progress, which is the same measurement.

**The rule.** The 95th percentile (p95) of the new version, over the last watch time, against the old version's. It is slow
when it is over the limit in the whole of that time **and** in each half of it. And at least 20 ms slower, which is two
ticks of the simulation: less can't be measured.

| Case                                                                     | What happens                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Too few requests                                                         | Under 20 of either version there is no 95th percentile. The rollout goes on, as it does without errors to count, and is judged later if more come. Once it is out, the report says there were too few to judge.                                                                                                |
| Slow only while it warms up                                              | The second half of the watch time is fast, so it isn't slow. A warm-up longer than half the watch time is rolled back: watch longer.                                                                                                                                                                           |
| Everything is slow, because of a dependency                              | While both versions run, both are slow, and nothing happens. Once only the new one runs (blue-green after the switch, all at once, the end of a rolling one), it is compared with what the old one last took, and nothing can tell a slow dependency from a slow version. Real tools have the same blind spot. |
| The old version stopped before it was measured (all at once, a function) | The component's own response times before the deployment stand in for it. A queue's reader has none, so there it can't be judged, and the report says so.                                                                                                                                                      |
| A caller gives up waiting                                                | The component isn't told, and works on: that request is slow, not failed. Requests still in progress past the limit count as slow ones, so a version that hangs is caught.                                                                                                                                     |
| The new version's own call times out                                     | The request fails: an error, for the error limit. A failed request says nothing about speed, so none is counted twice.                                                                                                                                                                                         |
| Both limits are passed                                                   | The errors are named.                                                                                                                                                                                                                                                                                          |

**Only a setting.** A deployment without the limit measures nothing and plays exactly as before.

## Steps

`steps: [5, 25, 50]` are shares in percent. Each step starts the instances it needs beside the full old set, moves the
traffic when they are ready, and waits the watch time. After the last one the rest follow, rolling, as after one step. Any
step is undone at once.

**A share the instances can't make.** 5% of 3 instances is one instance, and requests are split by a router: it gets exactly
5%. The dialog says that one instance is the least. A queue has no router, so its readers take turns: one new reader beside
three old ones takes a quarter, whatever the step says. The dialog says so with the number, and the card shows that share.
(It showed the setting until now, which was wrong for a queue's readers.) A component that gets work both ways shows the
router's share.

**Your own list** is numbers with commas, spaces or percent signs between them. One that can't be used stays in the field, says
what one looks like, and keeps the deployment from going out and the simulation from being saved or run, instead of quietly
using the last good one.

**Linear** isn't a strategy of its own: `10, 20 … 90` is the same list, and one more word to learn less.

## The report in Free play

Free play has no end, so the report comes 2.5 simulated seconds after the deployment is over, when it is clear whether losses
stopped. It is the note of a finished run, with a way to close it, and the run goes on. Rolled back by hand later, a version
that had stayed gets a report of its own. One that was fine has had its story, and gets no second one.

It is made by playing the run so far once more, unseen, with the recorder that saved simulations have. Live already keeps
what such a replay needs, for Checks. So nothing is added to Live's own work or size, the numbers can't differ from the
comparison's, and a deployment gets the callers, the response times and the recovery that only the recorder knows. When the
run is too long or too busy to play again, the report has the rest of the story from the component itself.

Only deployments: another fault made by hand has no end of its own. In a saved simulation
[all of them are in the report](faults-by-hand.md).

## Never ready

The new instances start and never take a request. Rolling stops at what may be missing, a canary and blue-green never begin,
all at once stays down. With a deadline it is rolled back once an instance has started for that long; without one it stays so, as in
Kubernetes. A function has no instances to wait for: its new version as a whole gets no request.

## File format

All optional, on the existing `deploy` fault, and left out at their defaults:

| Field            | Meaning                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `rollbackSlower` | Roll back once it takes more than this many times as long as the old version, 1 to 100. Absent: never. |
| `steps`          | A canary's shares, rising, 1 to 99, at most 20. Instead of `share`.                                    |
| `neverReady`     | `true`: its instances never get ready.                                                                 |
| `deadlineMs`     | Roll back once a new instance isn't ready after this long. Absent: never.                              |

No planning revision: nobody's existing diagram can hold these, and without them nothing changes. An older app leaves out
the one simulation that uses a new field, with its usual warning, as it did for deployments themselves.

## The comparison

Every strategy plays with the same limits. A run whose canary has steps gets one more row: the same canary in one step.
After a deployment by hand nothing says when the others are over, so all are played until the last has ended, and read at the
same moment. The table says how long that was.
A slow version fails nothing, so the table has a column for callers who gave up waiting, when there were any, and says which
ones were undone for being slow.

## Left out

Pauses of a different length per step; a pause that waits for a person; judging by anything but errors and time; a warm-up of
the new version as a setting; reports for other faults made by hand.
