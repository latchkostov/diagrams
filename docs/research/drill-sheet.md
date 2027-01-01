# Drill sheet: plan

Proposal 5 of the [next round](next-round-2027.md). Somebody planning a game day needs one page per failure. Today they copy
it out of the app by hand.

## What a person gets

In the open row of an outage in What breaks first?, beside **Play this outage**: **Drill sheet…**. It is there for components,
whole boundaries and cut connections. A dialog shows the exact page, which can be printed or saved as a PDF, saved as HTML or
Markdown, or copied as Markdown.

| Part, in order             | Where it comes from                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The first lines            | That it is a simulation, its date, length and traffic, and what is taken down: the component, the boundary with what goes down and what keeps going, or the connection |
| Before you start           | Lines to fill in: where, when, who runs it, who can stop it, whom to tell, how it goes down and comes back                                                             |
| Step by step               | The same six steps for every drill. They point at those lines and never name a command                                                                                 |
| When to stop               | Where it gets worse than in the simulation, and lines for a limit of your own and whom to call                                                                         |
| What should happen         | The moments of the simulated outage, in seconds from its start, with an empty column for the drill                                                                     |
| What to watch              | What the outage changed in the simulation, with an empty column for the drill                                                                                          |
| What really happened       | Lines to fill in                                                                                                                                                       |
| What these numbers rest on | What the words mean, what the simulation leaves out, build, seed and model                                                                                             |

When to stop comes before the measurements, as it is what somebody looks for in a hurry. On paper it is beside the steps.

## Decisions

1. **Another document, not another exporter.** The sheet is a `ReportDocument` (`src/report/document.ts`), so the review
   report's writers, cleaning, escaping, print styles and preview make it. The document model gets two things it lacked: a
   line to fill in, and a list to tick off.
2. **The outage is played again when the dialog opens**, in the sweep's own worker, with the same seed and traffic: one run
   with nothing down and one with the outage. The ranking keeps only totals, and a drill needs to know when: when each caller
   first has trouble, where work piles up, how much, and when everything is back to normal. The numbers are the row's own, as the run is the
   same. The date on the sheet is then also the date of the simulation.
3. **Out of date means no sheet.** The button is off while the ranking is from before an edit, as Play this outage is. When
   somebody in a room edits while the dialog is open, the dialog and the sheet itself say that the diagram has changed since.
4. **The app never invents a step.** Who, where, which command and whom to call are empty lines. The place where the drill
   runs is the first of them, and the steps say to take something down only there.
5. **Stop conditions are comparisons with the simulation**, as that is all it measured: more traffic missing than it showed,
   more trouble than normally at a component where it showed none, something that doesn't recover the way it did. Every name
   somebody needs to judge one is on the sheet, in full. They aren't safe limits for a
   real system, so there are lines for your own, and the sheet says so.
6. **The simulated outage lasts 10 s.** The sheet gives shares and times, and says that a longer outage can lose more and pile
   up more.
7. **Private diagrams** as in the review report: nothing leaves the device, and the sheet says at the top that it is private.

## Whose trouble, since when, and until when

The sheet, the ranking and What would help? go by one definition, in `src/checks/outageTrouble.ts`, so they give one
recovery. It needs nothing from the engine but its counters and what it reports as lost, after each of its steps of 10 ms:

- **What.** A message is lost, turned away by a limit or set aside in a dead-letter queue, or a call is given up on or
  answered from a fallback. Only what goes beyond normal counts. The run with nothing down sends the same messages with the
  same luck, so at each component each thing that only goes wrong in the outage is made up for by one that only goes wrong in
  the other run at most a second sooner or later: in order of time, each one once. What is left over is trouble.
- **Whose.** The component's where it goes wrong. What is lost at something that is down, or along a cut, is the trouble of
  whoever sent it, also when that component fails some on a normal day. If the sender is down too, it is only counted as lost.
- **First and last.** What makes up for what is decided once, and both the first and the last trouble are read off it. What
  failed before the outage and was only lost because of it counts from when it was lost. So the outage, the first trouble, the
  last trouble and the recovery are always in that order. The sheet checks that they are: if they ever weren't, it would give
  none of these times.
- **Not normal at a moment**: somebody has trouble, a message is more than a second behind the other run, or more waits at a
  component than it normally does within a second of then ("more" is over three, and over a tenth).
- **Back to normal.** The simulation ends, so there are three answers:
  1. _Back to normal_, at the last moment that isn't normal, when the calm after it is at least a second and at least as long
     as any pause before it.
  2. _Not back to normal in the time simulated_, when it is seen at the end: in each of the last two seconds, or more messages
     are late than early, or over three more are held up than normally.
  3. _The simulation can't tell_, for the rest: trouble that comes and goes, or some just before the end. Too little to go by
     isn't a failure, and isn't a recovery either. What would help? claims no difference in recovery then, and the ranking
     doesn't list the outage among those that caught up.

## How each number is measured

| On the sheet                                       | Measured                                                                                                                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First trouble, last trouble, back to normal        | At the engine's step, and rounded up to a tenth of a second: by then it has happened                                                                                                    |
| Lost, set aside, turned away, and the usual number | The engine's own totals at the end of both runs, and the difference                                                                                                                     |
| Messages still on their way at the end             | Counted one by one in both runs. Only when it isn't back to normal, as some always are                                                                                                  |
| Most waiting at a component, and when              | The most after any step since the outage began                                                                                                                                          |
| How long 95 of 100 answers took                    | All answers up to and with the step in which the outage ends, and the same for before it, in the engine's own classes of up to 12% wide: so "at most". Not when there are fewer than 20 |
| Who answers from a fallback, and how many          | The engine's own totals                                                                                                                                                                 |
| Messages a simulation starts by itself             | Counted from its timeline, up to and with the last moment simulated                                                                                                                     |
| Traffic that didn't arrive                         | **An estimate**, the ranking's own. Each message is compared with itself, but what those still on their way would deliver is worked out from others of their kind (`damage()`)          |

Nothing on the sheet comes from a sample taken now and then.

A queue that was a little longer for a moment is left out when another got over ten times as much longer, unless it still is
at the end. What can't be told is left out too: when a single queue was normal again, and a share to stop at when nearly all of the traffic is
missing already.

A second count checks all of this but the share, which `outageSweep.heavy.test.ts` compares with ordinary runs
(`src/test/plainCount.ts`). It plays both runs itself, reads the engine's state after every step, works out the same things in
another way, and reads the finished sheet back. It uses nothing the sheet is made with. It also judges the order of the
moments and which of the three answers it is. `drillSheet.count.test.ts` runs it on small systems, and
`drillSheet.count.heavy.test.ts` on every example, on random systems, and on random systems where a lot goes wrong with nothing
down too (`src/test/troubledSystems.ts`).

## Left out

Commands and scripts, files for chaos tools, storing what happened in a drill, several outages on one sheet, and a sheet for
outages that did no harm (they have no row to open).

## Paper

On A4 and Letter most sheets are one page; a diagram with long names or many of them can run onto a second. Everything is
text and lines, with no meaning in a colour and no backgrounds, as printers leave those out. The boxes to tick and the lines
to write on are borders for the same reason.

## What could mislead

- A printed number looks certain. So the first line says it is a simulation, each table says "In the simulation" over its
  numbers, and nothing says "will".
- In the simulation everything that goes down does so at once and refuses calls at once. A real failure is often slow or
  partial first. The last section says it.
- A diagram whose traffic piles up or loses messages with nothing down gives rough numbers. The sheet repeats the ranking's
  own warning.
