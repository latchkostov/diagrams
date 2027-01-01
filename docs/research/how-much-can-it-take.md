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

An answer needs proof, and everything else is **couldn't tell**, with the reason. When the traffic is over, and
every batch that is still planned was sent, the run plays on for up to 30 s, so that what is under way can finish.

- **Holds** is proven when the books balance: every message that was sent got done. With the diagram's own rates, which go on
  for ever, some may still be under way, but no more than in the middle of the run, and nothing may be left waiting. A saved
  simulation comes to an end, so there everything has to be finished, however long it waited in between.
- **Doesn't hold** is proven by something that happened: an expectation that wasn't met, messages that were lost for good
  because of the traffic, or work that kept piling up and was still there a second after the traffic, or had begun to shrink
  and was still there after all 30 s.

**Who answers for a message** decides what is known about it. These are the cases it judges:

| How a component gets its messages                                      | Who answers                             | What counts as lost                                                                                            |
| ---------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| A source sends them, a service pushes them, or they're put straight in | It does                                 | Whatever it was given and didn't finish                                                                        |
| By calls that wait for an answer (from planning revision `p3-w1`)      | The caller, which may try again         | Nothing here: the caller finished its own message, or didn't                                                   |
| From a queue or a topic                                                | The broker, which may deliver once more | What the broker gave up. Anything refused here rules "holds" out as well, since older revisions forget it then |
| In more than one of these ways                                         | Can't be told for each                  | Anything unfinished rules "holds" out. Only what its full queue dropped proves "doesn't hold"                  |

So whatever becomes of a message, also in a way this judge has never heard of, it's missing somewhere, and the run doesn't hold.

The first row that fits decides.

| What the run shows                                                                                      | It says         |
| ------------------------------------------------------------------------------------------------------- | --------------- |
| It took more than 250,000 messages, as the engine counts them (loops and retries too)                   | Couldn't tell ¹ |
| A source sent nothing, or under 100 dots where a dot is several messages                                | Couldn't tell ² |
| A rate limit that takes less than three dots at once refused something: it takes whole dots, or none    | Couldn't tell   |
| **With expectations:** one plainly isn't met                                                            | Doesn't hold    |
| … one couldn't be judged: what it's about is gone, or there was nothing to measure yet when it was due  | Couldn't tell   |
| … one is within three dots of its limit (12% for times and shares), where a dot is several messages     | Couldn't tell   |
| … all are met                                                                                           | Holds           |
| **Without:** over 1% of a component's messages were lost because of the traffic, or work kept piling up | Doesn't hold ³  |
| … any other loss: fewer than that, or about as many as when they are sent one at a time, or unknown     | Couldn't tell   |
| … nothing was lost, but too few were sent to show what is lost at any traffic                           | Couldn't tell   |
| … nothing was lost, but a caller answered with a fallback                                               | Couldn't tell   |
| … work piled up for a while, or something was still waiting in the end                                  | Couldn't tell   |
| … everything got done                                                                                   | Holds           |

¹ What it had found by then isn't shown. In the other rows, the answer does say what went wrong in the run.
² Unless each dot is one message and something did give way: that happened, however little another source sent.
³ Couldn't tell, when replicas were still being added at the end, or the simulation takes something down or changes it itself.

- **Because of the traffic:** three things have to be true. It's at least three dots and 1% of what reached that component.
  Something was asked too much just then, there or at what it depends on: work waited for a slot, a connection or the
  processor (for more than one 10 ms step: the engine shows whatever has just come as waiting, with free slots too), a limit turned some away, or a breaker was open. (Just then: up to the longest deadline and a second before.) And
  it's clearly more than at the lightest load. For that, a separate run sends up to 400 messages **one at a time**, in the
  proportions of the simulation and with its seed, and gives rate limits time to fill up again (a minute at most). If one is still under way after 30 s, that run ends there, and it counts only where it was lost already. Both shares
  have a range that the true one is in, 99 times in a hundred; the ranges mustn't overlap. Where the separate run gets to only a
  few messages, its range is wide, and it can't be told. Ranges aren't needed when over 1% was turned away by a full queue or
  another limit, and the separate run lost none of at least 20: alone, nothing meets a full queue. What an open breaker cancelled isn't counted there. Where something has a failure rate, or refuses a message for what it is, only limits and late answers count.
- **Lost anyway.** Where some are lost one at a time too, the answer says just that. It names no culprit: which step made a
  message get lost can't always be told. Any other loss that isn't proof is just not clear at that traffic, and less is tried.
- **"14 of 1,200 messages"** is only said where both are counted in messages: for a component that answers for them itself, and
  for a queue or topic with one group of readers. Behind a topic each group loses copies of its own, so there the answer counts
  the deliveries that were given up. What is called or delivered again can fail more than once and still get done: there it only
  says that attempts failed, and that this doesn't tell whether messages were lost.
- **"Couldn't tell" never says that it isn't holding.** It says what was seen, and what that leaves open.
- **Caches** are warm for the next message when they're sent one at a time, but may have expired when little traffic reaches
  them. So with a cache, the 400 messages are also sent each to a fresh diagram with empty caches, and the worse of both counts.
- **Nothing lost may be luck.** Where one at a time some are lost, a run that lost none only holds if it had enough messages to
  show it, by the same ranges. Of twenty messages none may be late although one in ten usually is.
- **Piling up:** the time that is judged has four parts. The least that waited has to be higher in each than in the one
  before. Each group of consumers is judged by itself. Queues nobody reads, dead-letter queues and monitoring don't count.
- **Expectations** are read by themselves at every step, each by its own number, by their place in the list. A share or a time
  that is 0 counts, when there was something to take it from.
- **First to give way** is measured to the 10 ms step. What piled up began when it first grew, also before the time that is judged. And how much waited is read just as the traffic ends. Only what lost something in the end is
  named, and what made it: an API that refused calls which all succeeded at the next try isn't. What is seen after the run was
  over is given as the time since the traffic ended. Of components at the same moment, one
  that called another only followed it. If more than one is left, all are named.

If all expectations are met but something was lost or piled up all the same, the answer says that too.

**Expectations about exact amounts are left out, and named.** "Exactly 300 handled" or "at most 30 failed" is about the
traffic it was saved with. At twice the traffic it fails though nothing gave way.

**"At least 150 handled" can need more traffic.** Where only expectations like that aren't met, the search goes up first, and
down only when no traffic above meets them.

### How the judge is checked

Four reviews found wrong answers, and each rule against one of them left room for the next, until an answer needed proof.
`src/test/plainTraffic.ts` is a second, plain judge, for tests only. It plays one message per dot, reads every 10 ms, and plays
on for a minute after the last planned message. It follows each message's own journey and looks for the end it should have
come to, behind a topic in each group of consumers, and takes no counter of losses from the engine. It chooses and judges the
expectations by itself. Where a simulation takes something down or has failure rates, it plays once more without them, to see
whose fault it was; where messages were lost without that, it sends about a hundred, far apart, to see whether as many are lost then. If nothing
ever waited and nothing was turned away, it doesn't accept "doesn't hold" at all.

`judge.property.heavy.test.ts` plays random small diagrams with random timelines (batches at the first and the last moment, work sent
straight to a service, shutdowns, quotas, queues, retries, topics with groups, expectations due at any time). A second kind has
what got past both judges once: APIs that fail by themselves or take a few requests a minute, called, pushed to, or behind a
broker, or several of these at once; batches planned after a quiet time or beyond the end; and planning revisions back to
`p2`. A third kind has a call that some answers are too late for by chance, for a short or a long time. **Not one single run may say the opposite of the plain judge.** "Couldn't tell" is counted too: how often it's said, and how
often although the plain judge has no doubt. Both have a limit, and the test report shows them. The slow tests play some 130
runs (`FC_RUN_MULTIPLIER=20` plays twenty times as many); `judge.property.test.ts` has each that once went wrong, and a few
more, for every change.

`everyday.heavy.test.ts` has the systems people will mostly ask about, each at 50, 90, 103 and 150% of what it can take by
plain arithmetic. All four answers have to be right, clear and well worded. It holds and doesn't hold at:

| System                           | 50%          | 90%           | 103%               | 150%            |
| -------------------------------- | ------------ | ------------- | ------------------ | --------------- |
| A service with a short queue     | 2×, not 2.5× | 1×, not 1.25× | 0.75×, not 1×      | 0.6×, not 0.75× |
| … with an endless queue          | 2×, not 2.5× | 1×, not 1.25× | 0.75×, not 1.25× ¹ | 0.6×, not 0.75× |
| … that is called with a deadline | 2×, not 2.5× | 1×, not 1.25× | 0.75×, not 1×      | 0.6×, not 0.75× |
| … whose times vary               | 1.5×, not 2× | 1×, not 1.25× | 0.75×, not 1×      | 0.6×, not 0.75× |
| A service with a database        | 2×, not 2.5× | 1×, not 1.25× | 0.75×, not 1×      | 0.6×, not 0.75× |
| A queue with a worker            | 2×, not 2.5× | 1×, not 1.25× | 0.75×, not 1.25× ¹ | 0.6×, not 0.75× |
| An API with a quota              | 2×, not 2.5× | 1×, not 1.25× | 0.75×, not 1×      | 0.6×, not 0.75× |
| A cache in front of a database   | 1.5×, not 2× | 1×, not 1.25× | 0.75×, not 1×      | 0.6×, not 0.75× |

¹ At 1×, work had begun to pile up, but not enough to be sure: 3% too much for 20 s is worked off within a second. The answer
says so, and that a longer run might tell.

Against the judge as it was at its fourth review, the second kind finds a wrong verdict in 9 of 298 single runs. Against the one
at the fifth, the third kind finds three in 150: one of each mistake that review was about. With the rules above, no single run
was wrong over 1,000 small diagrams of the three kinds. Under the rules before, which were less strict, it was none of 6,800
of the first two and of those with more traffic or coarser dots; in four of them the plain judge itself had been too strict
about a pile-up, and now leaves those open. It could follow 96 in 100 of the small ones.

"Couldn't tell" was the answer for 23% of the first kind (15% without those that take something down and have no expectations),
for 34% of the second, and for 38% of the third, mostly because something fails by itself.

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

| What                | How it's handled                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warm-up             | The diagram's own rates climb from today's level for 10 s and settle for 5 s. Nothing in that time counts as too much traffic; what gave way is judged in the 45 s after it. What is lost for good then is still missing from the books. A saved simulation is judged from its first message, as its expectations are.                                                                                                                                                                       |
| Autoscaling         | It scales as in Live. With it, traffic climbs for 60 s, settles for 30 s and is judged for 60 s. If something gave way while replicas were still being added at the end, that level couldn't be told: a longer run might hold.                                                                                                                                                                                                                                                               |
| Sampling            | Small limits only count right when a dot is one message, so most runs are played that way. Above the budget a dot is several messages, which can fill a small queue at once, or hide a small pile-up. The second run has smaller dots than the first, so what only the size decides shows as a range. An expectation within three dots of its limit can't be told. Beside 1,000,000/s a source of 5/s can't show at any size that fits the budget: the answer names it.                      |
| Saved stages        | Traffic is multiplied as the Traffic slider does it: every stage and peak keeps its time and length. A simulation is always played whole, with its timeline, until the last message has arrived or its own length is over, with every batch it has planned, and then for up to 30 s more without traffic. One that doesn't fit in the time gives no answer, rather than an answer without its peak. Whether work piles up is judged in the last half of the time in which something is sent. |
| The same seed twice | The second seed is counted in the 32 bits that the engine takes of one, so the largest differ as well.                                                                                                                                                                                                                                                                                                                                                                                       |
| Several sources     | One multiplier for all of them, so they keep their proportions.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A slow pile-up      | 60 s can be too short for it. What grew all the time, but so little that a second without traffic is enough to work it off, can't be told. Every answer says how long the runs lasted.                                                                                                                                                                                                                                                                                                       |
| Very short work     | The engine moves in steps of 10 ms. Work shorter than 50 ms loses more than a tenth of its pace to them, up to a third. When the first to give way does such work, the answer says that it may really hold more.                                                                                                                                                                                                                                                                             |
| Nothing finishes    | A response time without a single finished request reads as 0 ms, and so do cache shares without a request. Then it can't be judged. What counts is the moment the expectation was due: one about a response time at 0.5 s isn't judged by requests that finished later.                                                                                                                                                                                                                      |
| Already broken      | If no setting that was played holds, the answer says so, with the lowest and the highest of them. Less traffic than that may still hold.                                                                                                                                                                                                                                                                                                                                                     |
| Down by hand        | Every run starts fresh: what someone took down in Live is up again. A simulation that itself takes something down is played. If everything still gets done, it holds. Otherwise it needs an expectation that says what should still work; without one there's no telling the traffic's doing from its own.                                                                                                                                                                                   |
| The first to fail   | The component where trouble was first measured, to the 10 ms step. Of those at the same moment, the one the others call; if that leaves more than one, all of them. It's where it shows first, which isn't always the cause: for one that mostly waits for another, and for a queue, the answer names who it waits for.                                                                                                                                                                      |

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
