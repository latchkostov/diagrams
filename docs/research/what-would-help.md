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
- **Two runs.** The first has the ranking's seed, so "before" is the number in the row. The second has the next
  one in the 32 bits that the engine takes of a seed, so the two always differ. Both take the seed from the sweep, also for a saved simulation that has none.
- **The share** moved when both runs move the same way by at least 2 percentage points, by the exact shares: they are rounded
  only to be shown. When one of the four has no percentage, the line says that the share couldn't be measured.
- **Back to normal** moved when both runs move the same way by at least 1 s. Never back to normal counts as later than any.
  When a run can't tell ([the three answers](drill-sheet.md#whose-trouble-since-when-and-until-when)), no difference is claimed
  and the line says "not clear".
- **A saved expectation** is met with the change, or newly missed, when both runs say so. It counts also when the run with
  nothing down misses it already.
- Otherwise: "no clear difference". If the second run's percentages are 2 points or more from the first's, both are shown.
- **Stand-ins** are always a line of their own: every answer a fallback gave, also in a caller that had another one. A
  fallback counts as an answer, so without that line "33% → 0%" would hide what people got.

## Budget

Played in the sweep's own worker, which is downloaded by then: one, or two (one per run) for a diagram of 16 components
or more on a computer with cores to spare. At most 2 × (1 normal run + 1 outage + 6 changes) = 16 runs, 60 s in all, with
a watchdog. Measured on a busy Mac, one worker: 1 to 6 s for the small examples, 7 to 20 s for the largest (60 components).

Both runs of a change come before the next change, so what was tried when time runs out is complete. **Try the rest** goes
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
- **Two runs aren't proof.** In a diagram that leaves nothing to chance both runs are the same. The notes say so.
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

The measure is the same: the traffic that hadn't arrived by the end of the run, when everything is back to normal, saved expectations and
stand-ins, always against the unchanged diagram with nothing wrong. The rule is stricter. Messages of one run depend on
each other (one open breaker decides about hundreds), so **a run counts once**:

- Up to **8 runs** with the change and 8 without. A difference counts only when **every run with the change lies beyond every run
  without it**, by 2 points of the traffic or 1 s in getting back to normal. Two designs that do the same would show that once in
  6,435 times. [Compare how they run](https://github.com/latchkostov/diagrams/pull/611) came to the same rule by itself. The two
  share no code yet: its limits are about two versions of a diagram, these about one change.
- A difference of fewer than 3 simulated messages isn't one, so with few messages it takes more points. Under 20 messages, nothing is compared.
- In a sampled run, every second pair has dots twice as big. What only the size of the dots decides then shows as disagreement.
- **The engine's own count has the last word.** It counts the requests that were answered in the end, after retries and fallbacks,
  at each source that waits. If that moves the other way in any run, no better or worse is claimed. A test on random designs
  holds "arrived" to that count for slowdowns and cuts.
- **It stops as soon as a run rules a difference out.** Most changes are done after one run.
- An outage keeps its two runs, and every number it had.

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
  other names, which gives it other luck: 0 of 146 comparisons claimed a difference, about 109 of them with harm done. The rule of two
  runs would have claimed 7.
- **"Arrived" against the engine.** 262 slowdowns and cuts in 91 random designs: in the 64 of designs with only requests, as many arrived
  as the engine counted as answered, and 0% never hid fewer answers.
- **Built-in examples** with up to 25 components: of 18 cuts that did harm, a change helped in 16; of 19 slowdowns, in 8, and something
  was clearly worse in 3 of each.
- **Time.** Half of the targets take next to none, as there is nothing to try or the first run settles it. The longest took 7 s, and a slowdown in
  the largest example 16 to 23 s, in one worker on a busy Mac.

### Limits

The same 60 s, worker and watchdog; at most two workers. What was tried when time runs out is complete, and **Try the rest** goes on.

### Left out

Whole boundaries (whose calls? there is no one setting), 2× and 10×, slowdowns of a component whose outage costs nothing, a ranking
of slowdowns, playing the slowdown in Live from here (right-click the component in Live does it), pairs such as a timeout with a
breaker, response times, and agents.
