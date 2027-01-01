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
   first has trouble, where work piles up, how much, and when that is gone. The numbers are the row's own, as the run is the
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

Everything the sheet says about trouble goes by one definition, written down in `src/checks/outageTrouble.ts`:

- **What.** A message is lost, turned away by a limit or set aside in a dead-letter queue, or a call about it is given up on
  or answered from a fallback. Only what goes beyond normal counts: each message is compared with itself in the run with
  nothing down. Where that run has trouble of its own, the sheet says "3 more than the usual 37".
- **Whose.** The component's where it goes wrong. While something is down nobody is there to notice it, so then it is the
  trouble of whoever sent the message, also when that component fails some on a normal day. A caller that sent nothing
  during the outage isn't named. Once the component is back, what goes wrong there is its own again.
- **When.** At the reading that first shows it, twice a second.
- **Back to normal.** Once nobody has trouble any more, nothing is late or held up, and no queue is longer than usual. When
  the last message is through before the last queue is, the sheet has a line for each.

What can't be told is left out: how long answers took when there are fewer than 20 before the outage or in it, and a share to
stop at when nearly all of the traffic is missing already.

A second count checks it (`src/test/plainCount.ts`): it subtracts the engine's own counters of the two runs, component by
component, follows no message, and reads the finished sheet back. `drillSheet.count.test.ts` runs it on small systems, and
`drillSheet.count.heavy.test.ts` on every example and on random systems.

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
