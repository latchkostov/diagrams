# What would help?: plan

[What breaks first?](../design-review/2026-12-24-what-breaks-first.md) says that losing the orders database stops a third
of the traffic. The next question is what to do about it. **What would help?** replays that one outage with one setting
changed at a time, says what each did, and offers **Try it**. These are measurements of this simulation, not advice.

## What a person gets

In the open row of a component, under **Play this outage**: **What would help?**. It opens a list, in a fixed order:

> Retries with a limit: 33% → 20%
> Answers from a fallback: 33% → 0%. 240 answers were stand-ins.
> One more replica: no clear difference

(Invented numbers.) Each line also says what the change gives up, and which calls it isn't on, with why (by the caller, and by what it
asks for when the caller makes several). **Try it** makes
exactly the change that was played, and nothing else, as one Undo step. Results that made things worse stay in the list, and the list is never sorted by result: best first would
read as a recommendation.

## Which changes

At most six, each one setting. A change goes on every call into the component that lacks the setting, or on the component
itself. The values are the ones the inspector and the checks already suggest.

| Change        | On            | Value                                           | Tried when                                                         |
| ------------- | ------------- | ----------------------------------------------- | ------------------------------------------------------------------ |
| Timeout       | calls into it | `suggestedDeadlineMs` of the normal answer time | a call has none                                                    |
| Retries       | calls into it | `RECOMMENDED_RETRY`, always with its budget     | a call has none, or has retries without a limit (then only that)   |
| Breaker       | calls into it | the engine's defaults                           | a call has none                                                    |
| Fallback      | calls into it | the engine's defaults                           | a call has none                                                    |
| Replicas      | the component | the fewest with which one more runs             | it is something you deploy, and nothing else decides the number    |
| Limited queue | the component | `recommendedQueue`                              | it is something you deploy, work is pushed to it, and no limit yet |

Settings are read as this simulation plays them: with its own overrides, the method of the endpoint that is called, and the
number of replicas that run. With a saved simulation's **Capacity ×** of a half, one more replica in the diagram can run none
more, so the change sets as many as it takes, and its name gives both numbers. Where the file can't hold that many, it isn't
tried. A queue keeps the order a person chose: only its limits are new.

A change is only offered when the engine plays it: timeouts need the file's revision `p3-w1`, retries, breakers, fallbacks
and queue limits `p3-w2` (`docs/SIMULATION.md`). A setting that isn't tried is named with the reason: it is set already,
the saved simulation sets its own (so an edit of the diagram wouldn't show), the file's model is too old, repeating the
requests isn't safe, or the component adds replicas by itself. A setting a person chose is never replaced.

**Retries.** The preset repeats only refusals when it can't tell whether a request is safe to repeat, and in an outage
nothing is refused. So for those calls the change also repeats failures, and the line says that it takes for granted that
they are safe to repeat. Calls known to be unsafe (marked so, or a POST) are left out. One method that isn't safe is
enough: of the route, or of the called endpoint in the diagram, in the simulation's setup or at any step of its timeline.
Try it changes the diagram, and the change is there for the whole run.

## How a difference is decided

- **The same measure as the ranking.** Every outage is compared, message by message, with the unchanged diagram's own run
  with nothing down. So what a change costs while nothing is down counts against it.
- **Up to eight runs, and a run counts once.** Messages of one run depend on each other (one open breaker decides about
  hundreds). A difference counts only when **every run with the change lies beyond every run without it**. Two designs that do the
  same would show that once in 6,435 times. The first run has the ranking's seed, so "before" is the number in the row. The
  others have the next ones in the 32 bits that the engine takes of a seed, also for a saved simulation that has none.
- **The share** moved when it does so by at least 2 percentage points, by the exact shares: they are rounded only to be shown. Under 20
  messages, nothing is compared. When a run has no percentage, the line says that the share couldn't be measured.
- **Somebody has to get more, and nobody less.** A percentage adds up places, and one can hide another. So each place where
  traffic ends is looked at by itself, over the same run with nothing wrong:
  - a source that waits for answers, by **the engine's own final count** of them, after retries and fallbacks;
  - any other place, by how many messages got there, **once for each way one came**. An order and its shipment put their
    notifications on the same queue two ways, so those are two. What is asked again or delivered again comes the same way as
    before, so it's a copy, and doesn't stand in for the other. The engine tells the way of each message it handles: the
    connections it took.

  Consumers of one queue that take each other's messages, and what only some of them lead to, are one place: what one
  misses, another got. Only where each of them takes every message (no filter, no share of 0) and does the same with it, and
  nothing gets there but through that queue. Nor where a call of theirs passes something on by itself: the job can be lost and
  its record there. In doubt they stay apart.

  Less is missing only when one of them clearly gets more by the rule above, and none gets less on average by as much: 2 in 100
  of the messages that met the trouble, and at least 3. The
  other way round for worse. Where one clearly gains and another loses, the line says so and gives no percentage.

- **"Can't tell: several components shared the same work".** When a consumer of a queue gives up on a message and another one gets
  it, both can have done part of the work, and no count says which part is the copy. Rules for that were wrong in one more setup each
  time. So it's only noticed: one message that came the same way to two components, where that isn't one place at the end of the
  way. With 2 in 100 or more of the messages that met the trouble (and at least 3) like that, in the run with nothing wrong, without the
  change or with it, nothing is said of that change, also not "no clear difference". A gateway that sends a retry to another target does
  the same. A retry to one component doesn't, nor does one consumer with the messages that another had in the other run.
  In a sampled run a queue also divides each dot among its consumers. Where those pass it on, that looks the same, so nothing
  is said there either.
- **"Less arrives", "more arrives".** The percentage is about what ten seconds of traffic bring, and can't get worse than all of it. A breaker
  that stays open afterwards costs more answers all the same. Where only the places show that, by the same rule, the line says it in
  words, without a percentage.

- **No percentage with copies in it.** The ranking's percentage counts every delivery. Where copies are 2 in 100 or more of the
  messages that met the trouble, with the change or without it, it isn't shown as a difference: the line says "less arrives" or "more
  arrives" instead, by the places.
- **Back to normal** moved when it does so by at least 1 s in the same way. Never back to normal counts as later than any.
  When a run can't tell ([the three answers](drill-sheet.md#whose-trouble-since-when-and-until-when)), no difference is claimed
  and the line says "not clear".
- **A saved expectation** is met with the change, or newly missed, when every run says so. It counts also when the run with
  nothing down misses it already.
- Otherwise: "no clear difference". If the runs' percentages are 2 points or more apart, the lowest and highest are shown.
- **In a sampled run**, every second pair has dots twice as big. What only the size of the dots decides then shows as disagreement.
- **It stops as soon as a run rules a difference out**: no place clearly up or down, and nothing else. What one run rules out, more runs
  can't bring back, so two workers that stop at different runs agree. Most changes are done after one run.
- **Stand-ins** are always a line of their own: the answers from a fallback by the callers that gave more of them with the change,
  and how many those gave without it. A net number over all callers was wrong: a new fallback's 102 answers, less the 100
  that another caller no longer needed, read as 2. A fallback counts as an answer, so without that line "33% → 0%" would hide
  what people got.

**Answers and the rest are counted apart**, in the percentage too, also in What breaks first?: 60 more copies in an audit log don't
make up for 30 answers that never came. Only what is missing of both is added, up to all that this kind of message delivers: a
worker that stays stuck after the cut is short of more than its own ten seconds, and that counts. Nothing else of the percentage
changed. It doesn't try to tell a second delivery from a second message: an order that makes two notifications can rightly have both
sent by one sender while the other is down, and that is 0% missing.

## Budget

Played in the sweep's own worker, which is downloaded by then: one, or two that share the runs for a diagram of 16 components
or more on a computer with cores to spare. At most 8 × (1 normal run + 1 outage + 6 changes) = 64 runs, 60 s in all, with
a watchdog. It stops early where the first runs already disagree: the examples take 9 or so, not 64.
Times are [below](#measured-1-january-2027).

All runs of a change come before the next change, so what was tried when time runs out is complete. **Try the rest** goes
on. Traffic too big to play is said; a change that alone makes too many messages says so on its line and the others go on.
Stop, Esc, closing the list or the card, and an edit all stop it at once.

An edit makes the results out of date, with the ranking they belong to. They stay readable, Try it is off, and Undo makes
them current again.

## What could mislead

- **An outage is only one kind of trouble.** In the engine a component that is down refuses calls at once, and all its
  replicas go down together. So timeouts, replicas and queue limits nearly always show no difference here, though they
  matter for a slow or overloaded component. Their lines say so; leaving them out would suggest they had been forgotten.
- **A breaker can look bad.** It keeps turning calls away for some seconds after the component is back. What it spares the
  component isn't in the percentage.
- **A fallback always looks good.** See stand-ins, above.
- **Eight runs aren't proof.** In a diagram that leaves nothing to chance they are all the same.
- **One setting at a time.** Two together can do more, or less, than each alone.
- **The values are one choice.** Another timeout or another number of attempts can do something else.

## Where it shows

- For components and, since the [second version](#slowdowns-and-cut-connections), cut connections, and only with a percentage
  of 1 or more. A whole boundary has no button: several components' settings would be in question.
- A component inside a collapsed boundary works as any other; the row names the boundary, as it does now.
- The Checks card isn't there in Live, while presenting or in read-only views. In a room, somebody who may only view has the
  card: they get the results, without Try it.

## Left out

New components, pairs of changes, overloaded components, cost, agents, and Live's own fix suggestions.

## Slowdowns and cut connections

The second version (January 2027). A timeout, a breaker and a queue limit do little in an outage that refuses calls at once.
They are for a component that is slow, or a connection on which nobody is told that nothing comes.

### What is offered

- **5× slower.** In the list of a component, a choice: **Down** (as before) or **5× slower**. Everything the component does takes
  five times as long for 10 s, at the moment its outage would start. Five is what the retry storm check uses. One line says what
  that does with nothing changed, as no row of the ranking does. The same six changes are tried.
- **A cut connection**, in the ranking's Connections, when its caller waits for the answer. Only settings of that one call are
  tried: timeout, retries, breaker and fallback. Nothing on the component behind it could bridge the cut.

Of 237 components in the built-in examples with up to 25 components, a slowdown to a fifth keeps part of the traffic from
arriving in 21, and is only felt afterwards in 17 more. So "0%, back to normal at once" is a common answer, and a good one to know.

Retries whose safety isn't known also repeat calls that ran out of time here, as nothing else fails. Their line already says what
that takes for granted.

### What counts

The measure and the rule are the same as for an outage, [above](#how-a-difference-is-decided).
[Compare how they run](https://github.com/latchkostov/diagrams/pull/611) came to the same rule by itself. The two share no code yet: its
limits are about two versions of a diagram, these about one change.

### What it refuses to say

- **That answers got faster.** A change that gives up sooner makes times shorter, and less arrives. Times could only be compared when
  everything got through without stand-ins, which is hardly ever so with these changes. So there is no such line, and the
  list says that they aren't compared.
- **That sooner back to normal is better by itself.** Work that was turned away isn't waited for. The share stands above it, and when its
  runs differ, the lowest and highest of them do too.
- **Why**, and which change to take.

Where the share stayed what it was in every run and only the rest changed, the line gives both numbers ("100% → 100%"), as "no clear
difference" over "Back to normal: not within 15 s → after 1 s" would contradict itself.

### Measured (1 January 2027)

- **The same design twice.** Random designs with retries, timeouts, breakers, fallbacks, queues and limits, each against itself by
  other names, which gives it other luck: 0 of 392 comparisons (outage, slowdown, cut) claimed a difference, 286 of them with harm
  done. The rule of two runs that outages had before claimed 13 in 269.
- **One message that makes two or three**, which meet again in one queue or store, after deadlines, retries and redelivery: in
  120 random designs (`helpBranches.heavy.test.ts`) each place's number is what the engine handled in each branch, and no claim
  goes against it. In 60 more, consumers of one queue time out at a service that writes a record of each request. There it mostly can't
  tell, and what it does say is never against the engine's numbers. In the built-in examples no change is like that.
- **"Arrived" against the engine.** In the same designs, 0% never hid more than two answers that a source was short of by
  the engine's own count. In 40 of them every answer was also compared with that count, and they were equal
  (`helpTrouble.heavy.test.ts`).
- **Built-in examples** with up to 25 components: of 18 cuts that did harm, a change helped in 16; of 14 slowdowns, in 7; of 52 outages,
  in 17. With two runs it was 18 outages. Both in Cache stampede went, where later runs said otherwise, and one more replica in
  Serverless burst buffer came: 43 jobs are done instead of 36. In 12 lines only the words "less arrives" say what a breaker costs
  once the trouble is over, mostly at 100%.
- **What breaks first?** All 701 percentages of 43 examples are what they were before.
- **Time.** All outages of these examples together took 483 runs instead of 306, and 44 to 52 s instead of 45 s. The longest took 7 to
  13 s, in one worker on a busy Mac. The price is in the largest example (60 components), at 1 to 1.5 s a run: a change that helps
  there needs all eight. Checkout API down took 48 s in one worker, and on a busier Mac it ran out of its 60 s. In the app, which
  shares the runs between two workers, it took 11.4 s.

### Limits

The same 60 s, worker and watchdog; at most two workers. What was tried when time runs out is complete, and **Try the rest** goes on.

### Left out

Whole boundaries (whose calls? there is no one setting), 2× and 10×, slowdowns of a component whose outage costs nothing, a ranking
of slowdowns, playing the slowdown in Live from here (right-click the component in Live does it), pairs such as a timeout with a
breaker, response times, and agents.
