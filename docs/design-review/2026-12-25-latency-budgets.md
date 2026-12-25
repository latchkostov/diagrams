## Latency budgets, second round: UX review

**Chrome budget.** No new permanent control. The right-click menu has one entry, **Latency budget…**, for a component that can
have a budget. Where a component also has a traffic mix, both are under Simulation, so no component's menu is longer than
12 rows, in Edit or Live (`src/editor/menuBudget.test.ts`). A connection has it under Simulation, Ctrl+K finds it by "latency", "p95" and "p50", and Live's Latency section has one
button inside it. All of them have the same name.

**Setting a budget.**

- It's a dialog with three fields: which percentile, the limit and the simulation that checks it. It becomes an ordinary
  expectation, so everything else about it (when it applies, deleting it) stays in the simulation's editor.
- The limit starts about 10% above what is measured, rounded up, and the dialog says both. Without a measurement the
  field is empty and says why: a made-up number would look like advice.
- The simulation that plays is chosen. In free play, a new simulation from the diagram's own traffic comes first, because
  changing one that isn't on screen would surprise. Any other can be picked.
- A budget that is there already opens with its own value. A second one for the same thing would only disagree with it.
- A connection's budget is about the calls to the component it leads to. The dialog names that component.
- Not offered where nobody waits for an answer: topics, queues, streams, and connections from a sender that doesn't wait.

**Where the time went.**

- One sentence first: the biggest part, and how many calls it is from. The table opens on request.
- The parts are averages over the real calls in the percentile's own bucket, and the last row says "on average". They are
  never presented as a p95 of each part, because percentiles don't add up.
- Small parts are one row, so the table stays short enough to read next to the diagram.
- Of calls made at the same time, only the one that answered last counts. The table says so when it applies,
  and only then.
- Time a component stood paused is a row of its own that names it. It is never part of that component's work.
- When single calls couldn't be followed, a short muted sentence says so. Otherwise the breakdown would be missing one
  time and there the next, without a reason.
- The run is played again in the background to follow its calls. When that would take too long, the averages from before
  are shown and called averages.
- Beside a deployment's report, the budget comes second: what happened first, then what it cost in time. Both versions
  of a component are one row, because the design has one component.

**The Inspector holds still.** What arrives late no longer moves a field that is pressed, focused or being read. At the
top, with nothing pressed or focused, findings still come first and push the fields down, because that is where they are
looked for. Scroll snapping is gone from the Inspector, in Edit and in Live: it moved the panel by itself when its
height changed, and in Live it opened the panel at the chart, with the status and the four figures above it out of view.

**Fixed after looking at it.**

- On a phone, the "Latency budgets" heading touched the drill report above it.
- Cancel and Save are 44 px high on a touch screen, like the fields.
- A simulation deleted by a colleague while the dialog was open came back when the budget was saved. Now the dialog
  says that it's gone, keeps the number and lets you choose another.
- The three simulations of "A page without its reviews" now end with a note that says what happened to the budget. One
  of them meets it by failing almost half of the page views, and says so.

**Known limits.** With "Where the time went" open on a small laptop, the report takes about half of the canvas, and the
component it names can be out of view. The chips at the edge lead back to it. The rest is in the
[backlog](../backlog/2026-12-25-latency-budgets.md).
