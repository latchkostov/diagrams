# Compare how they run: plan

[Compare versions](compare-versions.md) says what differs in the drawing and the settings. A design review also asks: does
the new version lose less, and what does it cost? **Compare how they run** plays both versions with the same traffic and
puts what was measured side by side, without cause or advice.

The worker of What breaks first? already plays runs in which each
message has the same luck. What can't be held equal isn't played.

## What a person gets

One button above the list of differences. It starts at once and shows a table in place of the list:

> 1,200 messages, played 8 times with each version.
> Didn't get through: 120 (10%) → 0 (0%). **Better**

(Invented.) Then Monthly use, what wasn't compared and why, and **Copy as Markdown**.

## The same traffic

Things are the same in both versions when the comparison says so: by id, or by its marked guess while that switch is on.

- **Free play** (the default): each source that both versions have sends at the rate it has in the **older** version, for 60 s, or
  for a shorter time (10 s at least) when a dot would otherwise stand for several messages. What is under way then may finish. A source that only one has sends nothing, in either, and is named. So is one whose rate differs.
- **A saved simulation** of either version. If both have it with the same content it is offered once, else once per version.
  Its traffic, timeline, settings and expectations are played on both.

| On one side only                                      | What happens                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| Something the simulation sends from                   | The simulation isn't offered, with the reason                |
| What it takes down, slows, cuts, changes or sends out | The same: one version would have less trouble than the other |
| What an expectation measures                          | That expectation isn't compared, and is named                |
| A component that the simulation has settings for      | It's played. The settings apply where the component is       |
| A source in both, with another mix of requests        | Not the same traffic: not offered, or not sent in Free play  |
| A change on the timeline to what a source sends       | Not offered, unless it's the same change in both             |

A simulation's own settings replace those of both versions, which can hide the change under review. So they are named.

## Same scale, same luck

Both versions are played with the same seed and the same messages per dot, worked out from the larger of the two. Each message
draws its luck from its own number and the place. The worker also compares what was sent, message by message: when that differs, nothing
is shown.

The messages of one run depend on each other: one open breaker decides about hundreds. So **a run counts once**, and each version is
played **8 times**, each time with another seed. If each pair of runs is as likely to differ one way as the other, all eight differ
the same way in at most 2 of 2⁸ cases: 0.8%. That is for one row; a table has several. A dot is one message up to 20,000
messages with copies. Beyond that every second run has twice as many messages per dot, so what only the size of the dots decides
shows as a disagreement.

## What is measured

Every message is in exactly one of the first three rows. They and **Arrived per second** are shown only when it's certain what became of
every message in all 16 runs. It isn't when a limit let in a part of a dot, a deny rule stopped something, or messages went where
arriving isn't followed: to monitoring, or on from a dead-letter queue. Then one sentence under Not compared says so.
`accountOfRuns.test.ts` checks this on random designs against the engine's own counters. With each version of the built-in examples
against itself, the rows are left out in 9 of 44 in Free play and in 36 of 114 saved simulations.

| Row                     | What                                                                                 | Verdict when the averages differ by                  |
| ----------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Arrived                 | All of it, as What breaks first? sees it (`src/checks/arrivals.ts`)                  | None                                                 |
| Didn't get through      | A part was lost, turned away or set aside as a dead letter                           | Over 3 dots                                          |
| Still under way         | Anything else, also what waits where nobody reads. Nothing of it is lost so far      | None: it grows when less is lost                     |
| Arrived per second      | While messages are sent, if that is without a break. Notes and idle time don't count | Over 3 dots and 5%                                   |
| Largest backlog         | The most that waited in one component, named if it's the same one in all runs        | Over 3 dots and 10%                                  |
| Response time           | p50 and p95 of each source that waits for an answer                                  | Over 25% (two of the recorder's 12% steps) and 20 ms |
| Expectations            | Met or not, in all runs                                                              | None: one can be met because messages were lost      |
| Dead letters, fallbacks | Shown if there are any                                                               | None                                                 |
| Monthly use             | [COST.md](../COST.md)'s quantities, by kind of component, where they differ          | None: calculated, not played                         |

**Better** and **worse** also need every run of one version beyond every run of the other. **About the same** needs each pair within
those limits (one percentage point for shares). Anything else is **couldn't tell**. The lowest and the highest run are shown.

## What it refuses to say

- **Why**, what to do, or which version is better overall.
- **That less was lost**, if that could change once what is still under way is done.
- **That response times differ**, or what an expectation about one is worth, unless all that the source sent got through in every run, without a fallback.
- **That a backlog is better or worse**, if anything was lost, turned away or failed in any run: what is gone no longer waits.
- **p50 from under 20 answers, p95 from under 100**, or times counted from different moments after a fault.
- **An expectation** without data when it's checked, not due before the end, or about what can't be told here (cache ratios, threads).
- **Monthly use** unless all sources send at one steady rate over the same time and nothing else happens; nor where COST.md can't say it, or more arrives than
  is handled. A cost needs both versions priced in full, at the newer version's prices.

## Limits

One worker, started by the button: nothing at startup, in Live or on the canvas. 60 s for everything, with a watchdog. A run
lasts until the simulation is over, or up to 30 s after its traffic, and 120 s at most; a longer one is cut, and that is
said. A run aims for 10,000 or 20,000 messages with copies and stops at 200,000 (a loop); then there is
no table. All 16 runs of a built-in example take 9 s at most on a busy Mac mini, and mostly 1 to 4 s.

## Stopping

Compare versions works on copies taken when it opens, so nobody can change them meanwhile. **Cancel**, closing the view, going back
to the list and another traffic stop the worker at once. Swap plays again: the older version's rates then are the other one's.

## Where it sits

In Compare versions, so also in Version history and See what changed. The results take the list's place; the drawing stays. Nothing is saved.

## In the code

`src/compare/runs/plan.ts` decides what can be played, without the engine. `play.ts` plays it in the existing outage worker, with
`watch` of `src/checks/outageDamage.ts`: no second engine or runner. `judge.ts` holds every limit above, and `RunsPanel.tsx`
loads when asked for.

## Left out

One component or message type, other outages, longer runs, charts, more than two versions, opening a run in Live, simulations
with parts missing on one side, and agents.
