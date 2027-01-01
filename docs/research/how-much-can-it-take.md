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

An answer needs proof, and everything else is **couldn't tell**, with the reason. When the traffic is over, the run plays on
for up to 10 s without any, so that what is still under way can finish.

- **Holds** is proven when the books balance: every message that was sent got done. That's counted as what each component
  finished, against all it was given with nobody else to answer for it. (A caller answers for its calls, and a broker for its
  deliveries: an attempt that failed and was tried again with success is no loss.) So whatever becomes of a message, also in a
  way this judge has never heard of, it's missing there, and the run doesn't hold. With the diagram's own rates, which go on
  for ever, some may still be under way, but no more than in the middle of the run, and nothing may be left waiting.
- **Doesn't hold** is proven by something that happened: an expectation that wasn't met, messages that were lost for good
  because of the traffic, or work that kept piling up and was still there a second after the traffic, or had begun to shrink
  and was still there after all 10 s.

The first row that fits decides.

| What the run shows                                                                                           | It says         |
| ------------------------------------------------------------------------------------------------------------ | --------------- |
| It took more than 250,000 messages, as the engine counts them (loops and retries too)                        | Couldn't tell ¹ |
| A source sent nothing, or under 100 dots where a dot is several messages                                     | Couldn't tell ² |
| A rate limit that takes less than three dots at once refused something: it takes whole dots, or none         | Couldn't tell   |
| **With expectations:** one plainly isn't met                                                                 | Doesn't hold    |
| … one couldn't be judged: what it's about is gone, or there was nothing to measure yet when it was due       | Couldn't tell   |
| … one is within three dots of its limit (12% for times and shares), where a dot is several messages          | Couldn't tell   |
| … all are met                                                                                                | Holds           |
| **Without:** over 1% of a component's messages were lost because of the traffic, or work kept piling up      | Doesn't hold ³  |
| … any other loss: fewer than that, or one that little traffic has too (a failure rate, no route), or unknown | Couldn't tell   |
| … nothing was lost, but a caller answered with a fallback                                                    | Couldn't tell   |
| … work piled up for a while, or something was still waiting in the end                                       | Couldn't tell   |
| … everything got done                                                                                        | Holds           |

¹ What it had found by then isn't shown. In the other rows, the answer does say what went wrong in the run.
² Unless each dot is one message and something did give way: that happened, however little another source sent.
³ Couldn't tell, when replicas were still being added at the end, or the simulation takes something down or changes it itself.

- **Because of the traffic** is a full queue, a quota, no free slot, an answer that came too late, or a delivery or call that
  was given up in a diagram where nothing fails by itself. It takes three dots and 1% of what reached that component. Where
  something has a failure rate, or is refused for what it is, only limits and late answers count, and it can't be proven to hold.
- **Piling up:** the time that is judged has four parts. The least that waited has to be higher in each than in the one
  before. Each group of consumers is judged by itself. Queues nobody reads, dead-letter queues and monitoring don't count.
- **Expectations** are read by themselves at every step, each by its own number, by their place in the list. A share or a time
  that is 0 counts, when there was something to take it from.
- **First to give way** is measured to the 10 ms step, and for a backlog to the reading. Of components at the same moment, one
  that called another only followed it. If more than one is left, all are named.

If all expectations are met but something was lost or piled up all the same, the answer says that too.

**Expectations about exact amounts are left out, and named.** "Exactly 300 handled" or "at most 30 failed" is about the
traffic it was saved with. At twice the traffic it fails though nothing gave way.

**"At least 150 handled" can need more traffic.** Where only expectations like that aren't met, the search goes up first, and
down only when no traffic above meets them.

### How the judge is checked

Three reviews found wrong answers, and each rule against one of them left room for the next, until an answer needed proof.
`src/test/plainTraffic.ts` is a second, plain judge, for tests only. It plays one message per dot, reads every 10 ms, and plays
on for a minute. It follows each message's own journey and looks for the end it should have come to, and takes no counter of
losses from the engine. It chooses and judges the expectations by itself. Where a simulation takes something down or has
failure rates, it plays once more without them, to see whose fault it was.

`judge.property.test.ts` plays random small diagrams with random timelines (batches at the first and the last moment, work sent
straight to a service, shutdowns, quotas, queues, retries, topics with groups, expectations due at any time). **Not one single
run may say the opposite of the plain judge.** "Couldn't tell" is counted too: how often it's said, and how often although the
plain judge has no doubt. Both have a limit, and the test report shows them.

Against the judge as it was at its third review, it finds a wrong verdict in 34 of 452 random diagrams (without those that take
something down and have no expectations). With the rules above, none of the same 452 is wrong, and fewer can't be told: 57
instead of 63. Over 2,500 more diagrams of one message per dot, and 680 with coarser dots, no single run was wrong; the plain
judge could follow nineteen in twenty of the small ones, and two in three of those with more traffic. Of 2,200 small ones 19%
couldn't be told. Without the outages it's 12%, and nearly half of those have a failure rate.

Of the built-in examples' 155 workloads with traffic, 12 get no answer at all: nine have a tiny source beside a big one, one a
small rate limit, and two take something down. Of their single runs, 8 in 100 couldn't be told.

What it can't check: runs of more messages than a thousand at once (it can't follow them all), autoscaling, caches, and
whether the time that is played is long enough. With dots of several messages, a loss of less than three dots and 1% can't
show; How it was measured says so.

## The search

The levels are the Traffic slider's own settings up to 10×, and the one in use now. A setting that reads the same as the one
in use (1× for 1.001×) isn't played.

1. Play today's level. If it holds, double the traffic until it doesn't; if it doesn't hold, halve it until it does.
2. Play the settings in between, always the middle one, until the two are neighbours.
3. Play both again with the next seed, and with smaller dots where a dot was several messages. If they agree, that is the
   answer. If not, or if one can't tell, go one setting further out, up to three times, until one setting held in both runs
   and a higher one in neither.
   The answer names what lies between: settings the runs disagreed about, or why one couldn't be judged.

A level that couldn't be judged counts as too much while searching: less traffic means smaller dots and shorter queues, so that
can often be told. Only where a source sent next to nothing although each dot is one message, or something fails at any
traffic, more traffic is tried.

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

A run may make 250,000 messages, copies included. By an estimate beforehand, of what the simulation really sends and how far
it spreads, each dot is **one message** as long as the run stays under 50,000. Above that a dot stands for several, so that the
first run of a level comes to about 50,000 and the second to 150,000: three times finer. The engine has the budget as well and
stops at it, since no estimate sees how often a loop goes round. Such a run is too big to play here, and says nothing.

## What could fool it

| What                | How it's handled                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warm-up             | The diagram's own rates climb from today's level for 10 s and settle for 5 s. Nothing in that time counts as too much traffic; what gave way is judged in the 45 s after it. What is lost for good then is still missing from the books. A saved simulation is judged from its first message, as its expectations are.                                                                                                                                                                                                          |
| Autoscaling         | It scales as in Live. With it, traffic climbs for 60 s, settles for 30 s and is judged for 60 s. If something gave way while replicas were still being added at the end, that level couldn't be told: a longer run might hold.                                                                                                                                                                                                                                                                                                  |
| Sampling            | Small limits only count right when a dot is one message, so most runs are played that way. Above the budget a dot is several messages, which can fill a small queue at once, or hide a small pile-up. The second run has smaller dots than the first, so what only the size decides shows as a range. An expectation within three dots of its limit can't be told. Beside 1,000,000/s a source of 5/s can't show at any size that fits the budget: the answer names it.                                                         |
| Saved stages        | Traffic is multiplied as the Traffic slider does it: every stage and peak keeps its time and length. A simulation is always played whole, with its timeline, until the last message has arrived or its own length is over, and then for up to 10 s more without traffic. What was sent at the very end gets there before anything is judged. One that doesn't fit in the time gives no answer, rather than an answer without its peak. Whether work piles up is judged in the last half of the time in which something is sent. |
| The same seed twice | The second seed is counted in the 32 bits that the engine takes of one, so the largest differ as well.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Several sources     | One multiplier for all of them, so they keep their proportions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A slow pile-up      | 60 s can be too short for it. What grew all the time, but so little that a second without traffic is enough to work it off, can't be told. Every answer says how long the runs lasted.                                                                                                                                                                                                                                                                                                                                          |
| Very short work     | The engine moves in steps of 10 ms. Work shorter than 50 ms loses more than a tenth of its pace to them, up to a third. When the first to give way does such work, the answer says that it may really hold more.                                                                                                                                                                                                                                                                                                                |
| Nothing finishes    | A response time without a single finished request reads as 0 ms, and so do cache shares without a request. Then it can't be judged. What counts is the moment the expectation was due: one about a response time at 0.5 s isn't judged by requests that finished later.                                                                                                                                                                                                                                                         |
| Already broken      | If no setting that was played holds, the answer says so, with the lowest and the highest of them. Less traffic than that may still hold.                                                                                                                                                                                                                                                                                                                                                                                        |
| Down by hand        | Every run starts fresh: what someone took down in Live is up again. A simulation that itself takes something down is played. If everything still gets done, it holds. Otherwise it needs an expectation that says what should still work; without one there's no telling the traffic's doing from its own.                                                                                                                                                                                                                      |
| The first to fail   | The component where trouble was first measured, to the 10 ms step. Of those at the same moment, the one the others call; if that leaves more than one, all of them. It's where it shows first, which isn't always the cause: for one that mostly waits for another, and for a queue, the answer names who it waits for.                                                                                                                                                                                                         |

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
