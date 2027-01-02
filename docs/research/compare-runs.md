# Compare how they run: plan

[Compare versions](compare-versions.md) says what differs in the drawing and the settings. **Compare how they run** plays both
versions with the same traffic and puts their numbers side by side. It doesn't say which version is better: that is for the reader.

## What a person gets

One button above the list of differences. It starts at once and shows a table in place of the list:

> 1,200 messages, played 4 times with each version.
> Requests from the website: 1,054 to 1,069 answered (88% to 89%) and 131 to 146 failed → 1,200 answered (100%)

(Invented.) Then Monthly use, what is good to know, how it was measured, and **Copy as Markdown**.

## The same traffic

Things are the same in both versions when the comparison says so: by id, or by its marked guess while that switch is on.

- **Free play** (the default): each source that both versions have sends at the rate it has in the **older** version, for 60 s, or for a
  shorter time (10 s at least) when a dot would otherwise stand for several messages. What is under way then may finish. A source that
  only one has sends nothing, in either, and is named. So is one whose rate differs.
- **A saved simulation** of either version. If both have it with the same content it is offered once, else once per version. Its
  traffic, timeline, settings and expectations are played on both.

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

Both versions are played with the same seed and the same messages per dot, worked out from the larger of the two. Each message draws
its luck from its own number and the place. The worker also compares what was sent, message by message: when that differs, nothing is
shown.

Each version is played **4 times**, each time with other luck. Where the runs differ, the lowest and the highest number are shown, so a
reader sees how much chance matters. A dot is one message up to 20,000 messages with copies.

## What is shown

**Every number is a counter of the engine that Live shows too**, or the rest of what was sent.

| Row                       | What                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Requests, by source       | Answered, answered by a fallback, failed, lost at the source, still waiting: together they are all that it sent    |
| Response time             | p50 and p95 of each of these sources, and of how many requests. Those that failed are among them, and that is said |
| Component                 | Processed, failed, turned away, blocked, lost. Every delivery counts                                               |
| Largest backlog           | The most that waited in one component, named if it's the same one in all runs                                      |
| Expectations              | In how many of the runs it was met                                                                                 |
| Monthly use, and its cost | [COST.md](../COST.md)'s quantities by kind of component, where they differ: calculated, not played                 |

- **Every component that turned away, blocked or lost something has a row.** A router whose deny rule blocks everything answers each
  request, so "100% answered" has to stand beside "120 blocked".
- Of the other components, those have one where messages end: the four that differ most. Of the sources, the three that differ most.
  The notes say how many more there are.

### When requests are counted

- **A dot is one message in every run.** When a queue or a limit lets in a part of a larger dot, the source counts all of it as
  answered: 52% read as 100%.
- **Each message goes out as a request over each of its source's connections and waits for the answer**: no asynchronous connection,
  type or request filter, share or deny rule there. A source also counts a message as processed that no connection took.

Otherwise the notes say so, and those rows aren't there.

## Why there are no verdicts

The first version said Better, Worse, About the same or Couldn't tell. Five reviews found setups where that was false, although the
numbers were right for the last three of them: a queue is short because nothing reaches it, answers are quick because calls fail at once
or a rule blocks them, two versions look alike while all requests still wait. Whether a number is good depends on the others, and that
takes a person. To say more, the engine would have to keep the result of each source's requests
([follow-ups](../backlog/2027-01-01-compare-runs-followups.md)).

## What isn't shown

- **How many messages arrived or were lost in all.** The engine doesn't count that.
- **An expectation** without data when it's checked, not due before the end, or about what can't be told here (cache ratios, threads).
- **Monthly use** unless all sources send at one steady rate over the same time and nothing else happens; nor where COST.md can't say
  it, or more arrives than is handled. A cost needs both versions priced in full, at the newer version's prices.

## Limits

One worker, started by the button: nothing at startup, in Live or on the canvas. 60 s for everything, with a watchdog. A run lasts
until the simulation is over, or up to 30 s after its traffic, and 120 s at most; a longer one is cut, and that is said. A run stops at
200,000 messages (a loop); then there is no table. All 8 runs of a built-in example take under 1 s mostly, and 4 s at most.

## Stopping

Compare versions works on copies taken when it opens, so nobody can change them meanwhile. **Cancel**, closing the view, going back
to the list and another traffic stop the worker at once. Swap plays again: the older version's rates then are the other one's.

## Where it sits

In Compare versions, so also in Version history and See what changed. The results take the list's place; the drawing stays. Nothing is saved.

## In the code

`src/compare/runs/plan.ts` decides what can be played, without the engine. `play.ts` plays it in the existing outage worker, with the
same luck for both (`src/checks/commonLuck.ts`), and reads the engine's counters: no second engine or runner, and no hook in it.
`table.ts` puts them side by side, `words.ts` says them, and `RunsPanel.tsx` loads when asked for. `accountOfRuns.test.ts` compares
each number on random designs with what Live reads at the end of the same run, and checks that what became of the requests adds up to
what was sent.

## Left out

Verdicts, one component or message type, other outages, longer runs, charts, more than two versions, opening a run in Live, simulations
with parts missing on one side, and agents.
