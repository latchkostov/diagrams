# Compare how they run: plan

[Compare versions](compare-versions.md) says what differs in the drawing and the settings. A design review also asks: does
the new version lose less, and what does it cost? **Compare how they run** plays both versions with the same traffic and
puts what was measured side by side. It names no cause and gives no advice.

An honest comparison is possible in a small version: the worker of What breaks first? already plays two runs in which each
message has the same luck. What can't be held equal isn't played.

## What a person gets

One button above the list of differences. It starts at once and shows a table in place of the list:

> 1,200 messages in 60 s, played twice with each version.
> Didn't get through: 120 (10%) → 0 (0%). **Better**
> Response time of Shop website, slowest 5%: 2,050 ms → 240 ms. **Better**
> Largest backlog: 40 at Orders → 42 at Orders. **About the same**

(Invented numbers.) Then Monthly use, what wasn't compared and why, and **Copy as Markdown**.

## The same traffic

Things are the same in both versions when the comparison says so: by id, or by its marked guess while that switch is on.

- **Free play** (the default): each source that both versions have sends at the rate it has in the **older** version, for 60 s.
  A source that only one has sends nothing, in either, and is named. So is one whose rate differs.
- **A saved simulation** of either version. If both have it with the same content it is offered once, else once per version.
  Its traffic, timeline, settings and expectations are played on both.

| On one side only                                      | What happens                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| Something the simulation sends from                   | The simulation isn't offered, with the reason                |
| What it takes down, slows, cuts, changes or sends out | The same: one version would have less trouble than the other |
| What an expectation measures                          | That expectation isn't compared, and is named                |
| A component that the simulation has settings for      | It's played. The settings apply where the component is       |
| A source in both, with another mix of requests        | Not the same traffic: not offered, or not sent in Free play  |

A simulation's own settings replace those of both versions, which can hide the very change under review. So those components
are named.

## Same scale, same luck

Both versions are played with the same seed and the same messages per dot, worked out from the larger of the two. Each message
draws its luck from its own number and the place, so it has the same in both. If a run reports another scale than its
counterpart, nothing is shown.

Each version is played **twice**. The second pair has the next seed and up to three times smaller dots, so what only chance
or the size of the dots decided shows as a disagreement.

## What is measured

| Row                     | How                                                                                                  | Differs when, in both runs                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Didn't get through      | Messages sent of which a part was lost, or that ended without arriving: refused, dead-lettered       | Over 3 dots, and the 99% ranges of the shares are apart |
| Still under way         | Not finished when the run ended. Shown if there are any: a version that only queues hasn't lost less | The same                                                |
| Finished per second     | Messages that arrived with nothing lost while traffic was sent                                       | Over 3 dots and 5%                                      |
| Largest backlog         | The most that waited in one component, and which                                                     | Over 3 dots and 10%                                     |
| Response time           | p50 and p95 of each source that waits for an answer                                                  | Over 25% (two of the recorder's 12% steps) and 20 ms    |
| Expectations            | Met or not                                                                                           | The result differs                                      |
| Dead letters, stand-ins | Shown if there are any, without a verdict: copies set aside, and calls a fallback answered           | No verdict                                              |
| Monthly use             | [COST.md](../COST.md)'s quantities, by kind of component, where they differ                          | No verdict: calculated, not played                      |

What counts as arrived is What breaks first?'s own definition (`src/checks/arrivals.ts`).

**Better** and **worse** need both runs, in the same direction. **About the same** needs both within the limits (for shares: within
one percentage point). Anything else is **couldn't tell**. Where the two runs gave different numbers, both are shown.

## What it refuses to say

- **Why**, what to do, or which version is better overall.
- **That quicker is better when more didn't get through**, or slower worse when more did. A call that fails at once counts as a
  quick answer. Then the times are shown without a verdict.
- **p50 from under 20 answers, p95 from under 100**, or times counted from different moments after a fault.
- **An expectation with nothing to measure**, one the two runs disagree about, or one that wasn't due before the end.
- **Monthly use** for a kind of component where COST.md can't say it, or warns that more arrives than it can handle. A
  cost only when both versions are priced in full, at the newer version's prices.
- **Anything from one run.** Out of time or stopped means no table.

## Limits

One worker, started by the button: nothing at startup, in Live or on the canvas. 60 s for everything, with a watchdog. A run
lasts until the simulation is over, or up to 30 s after its traffic, and 120 s at most; a longer one is cut, and that is
said. The first runs aim for 30,000 messages with copies, the second for 90,000; a run stops at 400,000 (a loop), and then there
is no table. Measured on the built-in examples: one run takes 0.1 to 4 s.

## Edits, and stopping

The worker gets a copy of both versions when it starts. **Cancel**, closing the view and going back to the list stop it at once.
Results belong to the two versions they were played with. If one changes meanwhile (somebody else edits in a room),
the run stops, the table goes, and it says so. Swap plays again, because the older version's rates then are the other one's.

## Where it sits

In Compare versions, so also in Version history and See what changed. The button is above the list; the results take the list's
place, and the drawing stays beside them. No new menu item, top-bar control or setting. **Traffic** is a choice only when there
is more than one. Nothing is saved in the file.

## In the code

`src/compare/runs/plan.ts` decides what can be played, without the engine. `play.ts` plays it in the existing outage worker, with
`watch` of `src/checks/outageDamage.ts`: no second engine or runner. `judge.ts` holds every limit above, and `RunsPanel.tsx`
loads when asked for.

## Left out

Finer questions (one component, one message type), outages that the simulation doesn't have, longer runs, charts, more than two
versions, playing one of the runs in Live, simulations whose parts are missing on one side, and agents.
