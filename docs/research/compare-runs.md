# Compare how they run: plan

[Compare versions](compare-versions.md) says what differs in the drawing and the settings. A design review also asks: does
do more requests succeed, and what does it cost? **Compare how they run** plays both versions with the same traffic and
puts what was measured side by side, without cause or advice.

The worker of What breaks first? already plays runs in which each
message has the same luck. What can't be held equal isn't played.

## What a person gets

One button above the list of differences. It starts at once and shows a table in place of the list:

> 1,200 messages, played 8 times with each version.
> Requests from the website that succeeded: 1,080 (90%) → 1,200 (100%). **Better**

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

**Every number is a counter of the engine that Live shows too.** An earlier version worked out itself what became of each message.
Three reviews each found designs where that account was wrong (a request that succeeds on another try, a failed branch beside a
working one, split dots), so it's gone. A fourth found where even a counter says too much, so the table claims less still: **only
requests and their times can have a verdict. The rest are numbers side by side.** `accountOfRuns.test.ts` compares each number on
random designs with what Live reads at the end of the same run, and requests also with the counters of their connections and of what
was called.

| Row                            | What                                                                                                                                             | Verdict when the averages differ by                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Requests, by source that waits | Succeeded in the end, after other tries and with fallbacks, and the share of what each run sent. Beside it: by a fallback, failed, still waiting | Over 3 dots, whatever becomes of those still waiting |
| Response time                  | p50 and p95 of each of these sources                                                                                                             | Over 25% (two of the recorder's 12% steps) and 20 ms |
| Processed, where messages end  | In stores, and in components that send nothing on. Beside it: failed, turned away, blocked, lost                                                 | None: a second delivery counts again                 |
| Largest backlog                | The most that waited in one component, named if it's the same one in all runs                                                                    | None: a queue is also short when less gets to it     |
| Expectations                   | Met or not, in all runs                                                                                                                          | None: one can be met because messages were lost      |
| Monthly use                    | [COST.md](../COST.md)'s quantities, by kind of component, where they differ                                                                      | None: calculated, not played                         |

### When requests are counted

A source has rows for requests and response times only where its counter is surely the number of requests that succeeded:

- **A dot is one message in every run.** When a queue or a limit lets in a part of a larger dot, the source counts all of it as
  succeeded: 52% read as 100%. Free play is shortened first, to 10 s at least.
- **Each message goes out as a request over each of its connections and waits for the answer**: no asynchronous connection, type or
  request filter, share or deny rule there. A source also counts a message as processed that no connection took.

Otherwise the list of what wasn't compared says so. The counters of the connections themselves are no better source: they count tries
where there are rules for calls and requests where there are none, and with two connections neither says how many requests got both
answers. So they serve as the check in the tests.

At most three sources and four components have rows, those that differ most; the table says how many more there are. A component has
one only if messages end there in both versions. Where they end in one version only is said below the table.

**Better** and **worse** also need every run of one version beyond every run of the other. **About the same** needs each pair within
those limits (one percentage point for requests). Anything else is **couldn't tell**. The lowest and the highest run are shown.

## What it refuses to say

- **Why**, what to do, or which version is better overall.
- **How many messages arrived or were lost in all.** The engine doesn't count that, so neither does the table.
- **That more requests succeeded**, if that could change once those still waiting are done, or where they can't be counted (above).
- **That response times differ**, unless every request of the source succeeded in every run, without a fallback.
- **That a backlog is better or worse.** What doesn't get there doesn't wait: after a filter, a failure or a removed connection.
- **p50 from under 20 answers, p95 from under 100**, or times counted from different moments after a fault.
- **An expectation** without data when it's checked, not due before the end, or about what can't be told here (cache ratios, threads).
- **Monthly use** unless all sources send at one steady rate over the same time and nothing else happens; nor where COST.md can't say it, or more arrives than
  is handled. A cost needs both versions priced in full, at the newer version's prices.

## Limits

One worker, started by the button: nothing at startup, in Live or on the canvas. 60 s for everything, with a watchdog. A run
lasts until the simulation is over, or up to 30 s after its traffic, and 120 s at most; a longer one is cut, and that is
said. A run aims for 10,000 or 20,000 messages with copies and stops at 200,000 (a loop); then there is
no table. All 16 runs of a built-in example take 10 s at most on a busy Mac mini, and mostly 1 to 4 s.

## Stopping

Compare versions works on copies taken when it opens, so nobody can change them meanwhile. **Cancel**, closing the view, going back
to the list and another traffic stop the worker at once. Swap plays again: the older version's rates then are the other one's.

## Where it sits

In Compare versions, so also in Version history and See what changed. The results take the list's place; the drawing stays. Nothing is saved.

## In the code

`src/compare/runs/plan.ts` decides what can be played, without the engine. `play.ts` plays it in the existing outage worker, with
the same luck for both (`src/checks/commonLuck.ts`), and reads the engine's counters: no second engine or runner, and no hook in it. `judge.ts` holds every limit above, and `RunsPanel.tsx`
loads when asked for.

## Left out

One component or message type, other outages, longer runs, charts, more than two versions, opening a run in Live, simulations
with parts missing on one side, and agents.
