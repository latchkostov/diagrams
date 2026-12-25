## Live on a summary: UX review

This is PR 3 of the [C4 views plan](2026-12-24-c4-views-plan.md#3-the-simulation).

**Chrome budget.** No new button, menu item or setting. Collapse, Expand, Collapse all and Expand all, which were in Edit
only, are now in Live's menus and palette too. The message that Live shows the whole diagram is gone, with its text.

**One run.** The run is always over the whole diagram. The canvas asks for what to draw, and gets the same snapshot with each
message on its drawn line. A test plays two examples with and without cards, through collapsing, pausing, seeking and
restarting, and compares every number, event and note.

**Trouble on a card.**

- Worst first: down, losing messages, failing calls (red); falling behind, refusing calls, paused, recovering (amber).
  Between equals, the diagram's own order, so nothing swaps places.
- One sentence, then "+2". A column of badges would repeat what opening the card shows.
- It uses the rolling ten seconds that Live's badges use, so a card never claims what the open boundary doesn't. Failing
  and refusing are said from 10% of attempts: below that, retries are doing their job. The attempts are counted over the same
  ten seconds, so traffic that stops never looks like a failure.
- Getting worse shows at once, and so does what a person does: pausing, taking down, restoring. Getting better waits two
  seconds, so words don't flicker.
- **Recovering** is a state of its own, amber, for twelve seconds after something was down. Without it the card said
  "losing messages" right after a restore, because the outage was still in the ten seconds. Opening the boundary and closing
  it again doesn't forget it.
- A boundary taken down says "Fulfilment is down" where its name was, in the name's size. It names the card already.
- The border's colour is never alone: a × or ! on the corner, and words. A screen reader hears the words as the card's
  description. They aren't announced as they change; Live's own callout already does that.
- Under 42% zoom there's no room for a sentence. The tile keeps its name, border and mark, and counts: "2 failing". It's
  the same wording as Live's zoomed-out boundaries.

**Many messages on one line.** Live already thins a crowded line to what fits. It now counts all the connections on the line
together, so five busy ones look like one busy line. Under 60% zoom Live normally draws no messages. On a summary it
does: a summary is mostly seen whole, and has few lines.

**The number on a line** reads "14.2/s on these connections, every attempt counted". It's a ten-second average. The card has
no in or out rate: four readers of one topic made "in" four times what came in (the plan has the example).

**What points at a component inside a card.** The rule: what the run says by itself highlights the card, and the picture
stays. What a person asks for opens the boundary.

| In Live                                                     | Inside a card                                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Narration, and the callout beside what it's about           | Highlights the card                                                                       |
| "… is down" and other trouble callouts                      | Highlights the card. Restore, Add replicas and other fixes work                           |
| **Details** on a note or callout                            | Opens the boundary and selects the component                                              |
| Ctrl+K to a component, Checks, Properties                   | Opens the boundary                                                                        |
| Timeline events and the event log                           | No change: a click goes to a time, not to a component                                     |
| The run's results and the drill report                      | No change: words, with no links to a component                                            |
| Take down and Restore in a card's menu                      | Works on the boundary                                                                     |
| A cut connection                                            | The line shows cut only when all its connections are. Cutting one needs its boundary open |
| Tracing a message, and clicking a dot                       | Highlights its path of lines and cards. The list of hops is complete                      |
| Slow motion (frame by frame)                                | Follows the lines. A hop inside a card is said at the card                                |
| Choosing a component on the canvas in the simulation editor | A click on a card opens it, to choose from                                                |
| Badges, call results, hover card, capacity colours          | Not shown: they belong to a component that isn't on screen                                |
| Fixes that add or connect something                         | "Expand all to move, add or connect things", as in Edit                                   |
| Recording a video or GIF                                    | Records the summary. The + is left out, the trouble stays                                 |
| Present, embeds, Interactive HTML                           | The same as Live, and the + opens a card                                                  |
| Watch together                                              | The run is shared. The view isn't sent or followed by whoever has something collapsed     |

`src/canvas/summary/liveDecisions.test.ts` lists each file of Live's that finds something on the canvas, with its
decision. A new one fails the test until someone decides.

**Speed.** Main-thread time per frame in Chromium, the whole diagram in view, two rounds of four seconds each on a shared
computer. A trend, not a benchmark.

| Diagram                      | Traffic | Open          | Collapsed   |
| ---------------------------- | ------- | ------------- | ----------- |
| Black Friday (60)            | ×1      | 6.1, 8.5 ms   | 3.5, 2.9 ms |
| Black Friday                 | ×10     | 8.6, 6.6 ms   | 6.9, 6.2 ms |
| Generated service mesh (300) | ×1      | 56.5, 76.3 ms | 4.4, 3.9 ms |
| Generated service mesh       | ×10     | 48.4, 33.2 ms | 4.3, 4.4 ms |

Working out what to draw is under 0.1 ms of that. The two views have different zooms, as each fits the screen, and the
open one draws no messages there.

**Size.** Live's download grows by about 150 bytes, to 125,879 of 126,300. The summary's own code grows from 6.9 to 9.9 kB, and
loads only once something is collapsed.

**Left out.** A card doesn't show capacity colours or name its limiting component (Show capacity). The callout says it when a
breaker opens, a cache stampedes or threads run out, but the card doesn't.
