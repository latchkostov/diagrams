## Fewer crossings: what's left

From [the plan](../research/fewer-crossings.md).

- **Big diagrams in many boundaries still fit small.** Payments ledger fits a laptop at 26 % after Auto-layout, and
  Recommendations at 25 %, where 21 of its 45 names are shortened. Breaking Payments ledger's row in two gives 28 %, but 50
  crossings or more, where it had 39, and no layout may cross more often than the one before.
- **An agent's whole diagram of 100 components** keeps the plain layout, which pushes boundaries far apart: those we made up
  fit at 1 % or less. One boundary at a time is far smaller but crosses more often, so it's never taken. When the first
  layout can't be shown at all, that rule could give way.
- **The skill's `layout.mjs`** keeps the plain layout. Judging a layout takes the router, 12 kB of a download with 2.6 kB
  to spare. Opening the file and choosing Auto-layout gives the better one.
- **More than 150 connections** keep the plain layout: comparing two routes every line twice.
- **Estimated sizes.** Layouts are compared with estimated card sizes, as they're made with. A card with more on it can be a
  little larger on screen.
- **More than 70 lines** between collapsed boundaries keep the router's own sides.
