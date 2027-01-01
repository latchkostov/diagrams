# What would help?: plan

[What breaks first?](../design-review/2026-12-24-what-breaks-first.md) says that losing the orders database stops a third
of the traffic. The next question is what to do about it. **What would help?** replays that one outage with one setting
changed at a time, says what each did, and offers **Try it**. These are measurements of this simulation, not advice.

## What a person gets

In the open row of a component, under **Play this outage**: **What would help?**. It opens a list, in a fixed order:

> Retries with a limit: 33% → 20%
> Answers from a fallback: 33% → 0%. 240 answers were stand-ins.
> One more replica: no clear difference

(Invented numbers.) Each line also says what the change gives up, and which calls it is on when it isn't all of them. **Try it** makes the change as
one Undo step. Results that made things worse stay in the list, and the list is never sorted by result: best first would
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
| Replicas      | the component | one more                                        | it is something you deploy, and nothing else decides the number    |
| Limited queue | the component | `recommendedQueue`                              | it is something you deploy, work is pushed to it, and no limit yet |

A change is only offered when the engine plays it: timeouts need the file's revision `p3-w1`, retries, breakers, fallbacks
and queue limits `p3-w2` (`docs/SIMULATION.md`). A setting that isn't tried is named with the reason: it is set already,
the saved simulation sets its own (so an edit of the diagram wouldn't show), the file's model is too old, repeating the
requests isn't safe, or the component adds replicas by itself. A setting a person chose is never replaced.

**Retries.** The preset repeats only refusals when it can't tell whether a request is safe to repeat, and in an outage
nothing is refused. So for those calls the change also repeats failures, and the line says that it takes for granted that
they are safe to repeat. Calls known to be unsafe (a POST, or marked so) are left out.

## How a difference is decided

- **The same measure as the ranking.** Every outage is compared, message by message, with the unchanged diagram's own run
  with nothing down. So what a change costs while nothing is down counts against it.
- **Two runs.** The first has the ranking's seed, so "before" is the number in the row. The second has the next seed.
- **The share** moved when both runs move the same way by at least 2 percentage points.
- **Back to normal** moved when both runs move the same way by at least 1 s. Never back to normal counts as later than any.
- **A saved expectation** is met again, or newly missed, when both runs say so.
- Otherwise: "no clear difference". If the second run's percentages are 2 points or more from the first's, both are shown.
- **Stand-ins** are always a line of their own. A fallback counts as an answer, so without that line "33% → 0%" would hide
  what people got.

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

- Only for components, and only with a percentage of 1 or more. A whole boundary or a cut connection has no button: several
  components' settings, or none, would be in question.
- A component inside a collapsed boundary works as any other; the row names the boundary, as it does now.
- The Checks card isn't there in Live, while presenting or in read-only views. In a room, somebody who may only view has the
  card: they get the results, without Try it.

## Left out

New components, pairs of changes, slow or overloaded components, cost, agents, and Live's own fix suggestions.
