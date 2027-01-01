## Add a consumer, and the run goes on

The plan and its reasons are in [the research note](../research/live-additions.md).

- **No new control.** The same button, the same "Added a consumer of Orders." with Undo. What changes is that the numbers
  go on.
- **Nothing is said when it works.** The run going on is what was expected.
- **Undo says what it did**, because the counters jump: "The run is back where it was just before the addition."
- **A restart says why**, once, in the notice that was there already. Each reason is a fact about this run, not a guess.

### UX review

Tried at 1440×900 and 390×800.

- The sentences about a restart are longer than the old one, and went away after 3 seconds. A notice now stays longer the more
  words it has, about 7 seconds for the longest.
- On a phone the notice has three lines, and its round ends cut into the text. Its corners are smaller now; a notice of one line looks
  as before.
- Naming the consumer is the first thing people do, and it restarted the run with every pause in typing. The browser test
  types slowly for that reason.
- Undo first said a time. Free play shows no clock on the bar to compare it with, so the sentence has none.
