# How much can it take?: plan

"At what traffic does this stop working?" **Check traffic limits** answers from formulas
([release note](../release-notes/2026-12-12-traffic-headroom.md)): it compares peak rates with each component's capacity.
Retry storms, full queues, timeouts and work that is caught up later only show when the traffic is played. **Try it in the
simulation** plays it, step by step, and says at which traffic it stopped holding, which component gave way first, and how
that was seen.

## What a person gets

In **Inputs & capacity**, beside **Check traffic limits**: **Try it in the simulation**, and one line that tells them apart:
"The check calculates. Trying plays rising traffic and measures." The answer stays under the two buttons, for example:

> **Measured: holds at 3×, not at 4×**
> First to give way: Payments. What waited there kept growing, to 1,200 messages by the end.
> In between wasn't played. Each run lasted 60 s; something that piles up slowly can need longer.
> **Play 4×** · How it was measured

(Invented numbers.) When the calculation found another setting, a line says why the two can differ. No new panel, dialog or
top-bar control, and nothing goes in the file.

## How a run is judged

Each run says one of three things. It **holds** or **doesn't hold** only when it was played to its end with enough of every
source's messages in it. Anything else is **couldn't tell**, and the answer says why. The first row that fits decides.

| What the run shows                                                                                       | It says        |
| -------------------------------------------------------------------------------------------------------- | -------------- |
| It took more than 250,000 messages, as the engine counts them (loops and retries too)                    | Couldn't tell  |
| The simulation has expectations, and one isn't met                                                       | Doesn't hold   |
| … one was never decided (what it's about is gone), or is about response times with no request finished   | Couldn't tell  |
| … all are met, as the engine judged them at the end                                                      | Holds ¹        |
| Without expectations: a component lost or turned away over 1% of what reached it, or work kept piling up | Doesn't hold ² |
| … that came after the simulation itself took down, slowed or changed that component, or one it waits for | Couldn't tell  |
| … what waited somewhere only began to grow near the end, and never came down                             | Couldn't tell  |
| … none of this                                                                                           | Holds ¹        |

¹ Couldn't tell, when one of the sources has fewer than 100 dots in the run while a dot is several messages, or when nothing
was sent at all.
² Couldn't tell, when replicas were still being added at the end.

- **Turned away** is by one of the component's own limits: a full queue, a quota, no free slot. Not a request without a
  route, or one it can't read.
- **Lost** is because an answer came too late, or because deliveries ran out after that.
- **The share** is of everything that arrived meanwhile, finished or not, and needs at least three dots.
- **Piling up** goes back from the end. The judged time has four parts, and the least that waited from each part on has to
  have grown by more than 2% of what was handled meanwhile, in every part and still in the last half of the last one. It
  began where that growth began. A flat backlog, a peak that is worked off, and a level that goes up and down don't count.
  Each group of consumers is judged by itself, and only the one that falls behind is named.

If all expectations are met but something was lost or piled up all the same, the answer says that too.

**What isn't the traffic's doing doesn't count:** failures set on a component (a failure rate fails as many of a hundred at
any traffic), what the simulation breaks on purpose, requests that no route takes, queues nobody reads, dead-letter queues
and monitoring.

**Expectations about exact amounts are left out, and named.** "Exactly 300 handled" or "at most 30 failed" is about the
traffic it was saved with. At twice the traffic it fails though nothing gave way.

**"At least 150 handled" can need more traffic.** Where only expectations like that aren't met, the search goes up first, and
down only when no traffic above meets them.

## The search

The levels are the Traffic slider's own settings up to 10×, and the one in use now.

1. Play today's level. If it holds, double the traffic until it doesn't; if it doesn't hold, halve it until it does.
2. Play the settings in between, always the middle one, until the two are neighbours.
3. Play both again with the next seed and dots a quarter of the size. If they agree, that is the answer. If not, or if one
   can't tell, go one setting further out, up to three times, until one setting held in both runs and a higher one in neither.
   The answer names what lies between: settings the runs disagreed about, or why one couldn't be judged.

A level that couldn't be judged counts as too much while searching, with one exception. Where nothing went wrong but a source
hardly showed, the search goes on up: a failure above it is still one. It never says that such a level holds.

Until the search has got to its end, the headline says "So far", and the answer that not everything was played twice. That
goes for Stop, for running out of time, and for anything else that ends it early.

Only settings that were played are ever named, never a limit between two of them. The search takes for granted that what
fails at one setting also fails higher up. That isn't always so, and **How it was measured** says it: traffic between the
settings played, or beyond them, can do differently. The settings that were played are listed there.

## Budgets

One worker, off the main thread, downloaded when asked for. 60 s for everything, with a watchdog, as in What breaks first?
When time runs out, or someone presses Stop or Esc, or closes the panel, what was found so far stays, and says that it's
unfinished. Measured over the built-in examples on a busy Mac: under 10 s for nearly all, 16 s for the longest. With the same
Mac overloaded it took up to five times as long, so the time limit does matter.

A run may make 250,000 messages, copies included. Above that, by an estimate beforehand, each dot stands for more messages.
The engine has the same budget and stops at it, since no estimate sees how often a loop goes round. Such a run is too big to
play here, and says nothing.

## What could fool it

| What                | How it's handled                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warm-up             | The diagram's own rates climb from today's level for 10 s and settle for 5 s. Only the 45 s after that are judged. A saved simulation is judged from its first message, as its expectations are.                                                                                                                                                                                                                                                                                 |
| Autoscaling         | It scales as in Live. With it, traffic climbs for 60 s, settles for 30 s and is judged for 60 s. If something gave way while replicas were still being added at the end, that level couldn't be told: a longer run might hold.                                                                                                                                                                                                                                                   |
| Sampling            | At high traffic a dot is several messages, which can fill a small queue at once. The first runs use the size Live would use, or smaller, so that the smallest source gets 200 dots; the second runs use dots a quarter of that. What only the size decides shows as a range, and shares are taken from the smaller dots. Beside 1,000,000/s a source of 5/s can't show at any size that fits the budget: the answer names it, and says that too few of its messages were played. |
| Saved stages        | Traffic is multiplied as the Traffic slider does it: every stage and peak keeps its time and length. A simulation is always played whole, with its timeline, until the last message has arrived or its own length is over. One that doesn't fit in the time gives no answer, rather than an answer without its peak. Whether work piles up is judged in the last half of the time in which something is sent.                                                                    |
| The same seed twice | The second seed is counted in the 32 bits that the engine takes of one, so the largest differ as well.                                                                                                                                                                                                                                                                                                                                                                           |
| Several sources     | One multiplier for all of them, so they keep their proportions.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A slow pile-up      | 60 s can be too short for it. Every answer says how long a run lasted.                                                                                                                                                                                                                                                                                                                                                                                                           |
| Very short work     | The engine moves in steps of 10 ms. Work shorter than 50 ms loses more than a tenth of its pace to them, up to a third. When the first to give way does such work, the answer says that it may really hold more.                                                                                                                                                                                                                                                                 |
| Nothing finishes    | A response time without a single finished request reads as 0 ms. An expectation about it couldn't be judged.                                                                                                                                                                                                                                                                                                                                                                     |
| Already broken      | If no setting that was played holds, the answer says so, with the lowest and the highest of them. Less traffic than that may still hold.                                                                                                                                                                                                                                                                                                                                         |
| Down by hand        | Every run starts fresh: what someone took down in Live is up again. What the simulation takes down stays part of it, and trouble that came after that isn't called a traffic limit.                                                                                                                                                                                                                                                                                              |
| The first to fail   | The component where trouble was first seen, read every half second. Of two at the same moment, the one the other calls. It's where it shows first, which isn't always the cause: for one that mostly waits for another, and for a queue, the answer names who it waits for.                                                                                                                                                                                                      |

## When the two answers differ

The calculation compares peak rates with capacity, one setting at a time. It says "over" for a short peak that a queue works
off, and it can't see retries, timeouts or caches that go cold. Neither is wrong. When they name different settings, one line
says which is which and why.

## Where it shows

- **Stale:** the result belongs to the diagram and inputs it was measured with. After a change it stays readable, marked, with
  Play off; undoing the change makes it current. A change during a run stops it. A reason why there was no answer goes away.
- **Play** opens exactly the run whose numbers are shown, with its seed and dot size, as an unsaved simulation. If the file's
  saved simulations leave no room for it, there is a sentence instead of the button.
- **Shared Live:** whoever follows can measure, in their own browser, and the shared run doesn't notice. Play answers as every
  control of the run does there: who is driving, Ask to drive, Watch on my own.
- **Read-only:** measuring works; Play needs an editor, as other unsaved simulations do.
- **Collapsed boundaries:** a component that can't be seen is named with the boundary it's in.
- **Exported files** have Inputs & capacity with Check traffic limits, but not this: a file has no worker to download, and
  its size is limited.

## Left out

Exact limits between settings, more than 10×, advice on replicas, cost, agents, and the review report.
