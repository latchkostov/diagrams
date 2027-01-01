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
recovery. It needs nothing from the engine but its counters and what it reports as lost, every half second:

- **What.** A message is lost, turned away by a limit or set aside in a dead-letter queue, or a call is given up on or
  answered from a fallback. Only what goes beyond normal counts. The run with nothing down sends the same messages with the
  same luck, so at each component what goes wrong in one run is paired with what goes wrong in the other at most a second
  sooner or later. What is left over is trouble.
- **Whose.** The component's where it goes wrong. What is lost at something that is down, or along a cut, is the trouble of
  whoever sent it, also when that component fails some on a normal day. If the sender is down too, it is only counted as lost.
- **Since when.** The first half second with more than can be paired. What failed before the outage and was only lost because
  of it counts from when it was lost, so nothing before the outage is its trouble.
- **Back to normal.** The end of the last half second in which somebody had trouble, a message was more than a second behind
  the other run, or more waited at a component than it normally does within a second of then ("more" is over three, and over
  a tenth). Only when the calm after that is at least a second, and at least as long as any pause before it, and no more than
  three messages are held up at the end. Otherwise the sheet says "Not back to normal in the time simulated": where trouble
  comes and goes around it, the last one in the simulation isn't a recovery.
- **How much.** Lost, set aside and turned away are differences between the totals of the two runs. What only moved from one
  component to another is "no more than the usual 146".

What can't be told is left out: how long answers took when there are fewer than 20 before the outage or in it, when a single
queue was normal again, and a share to stop at when nearly all of the traffic is missing already.

A second count checks all of this (`src/test/plainCount.ts`). It plays both runs itself, reads the engine's state every half
second, works out the same things in another way, and reads the finished sheet back. It uses nothing the sheet is made with.
It doesn't judge the share that didn't arrive, which `outageSweep.heavy.test.ts` compares with ordinary runs, nor how many
messages are held up. `drillSheet.count.test.ts` runs it on small systems, and `drillSheet.count.heavy.test.ts` on every
example, on random systems, and on random systems where a lot goes wrong with nothing down too
(`src/test/troubledSystems.ts`).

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
