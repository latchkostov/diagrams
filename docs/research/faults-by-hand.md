# Faults applied by hand in the drill report

Plan, December 2026. The run-end drill report told only what the timeline did. A component taken down, slowed or cut off from
the **Fault** menu during a saved simulation cost messages too, and the report didn't say so.

## What it does

When a saved simulation ends and something was broken or restored by hand, the report has a window for that as well: what it was,
when and for how long, what was lost, which callers it hit, and how the system came back. The words and the place are the
timeline's. A deployment made by hand is among them, with its story and **Compare strategies**.

## How

As for [a deployment by hand in Free play](more-rollouts.md#the-report-in-free-play), the run is played once more, unseen, from
what Live keeps for Checks (`verificationContext`). One recorder (`src/sim/drillReport.ts`) watches every fault of it, the
timeline's and those made by hand, so that one which ends the other's window is told right.

- **Nothing in Live's own run changes**: no work, no checkpoint and no size. A run that nobody touched isn't played again, and has
  exactly the report it had.
- **The timeline's windows are there at once.** Those made by hand join them when the replay is done, in slices that let the page
  answer.
- **Take down** in the menu sets a component's status rather than a fault. In the report it is an outage.
- **Response times** are measured since the fault, as in a drill. An outage by status doesn't reset them, so its window has none.
- **Too long to play again** (a million messages): the report says that faults applied by hand are missing.

## Left out

Free play has no end, so nothing but a deployment has a report there. A purge by hand has its own words. A property changed by hand
(fewer replicas, a longer latency) is a setting, not a fault.
