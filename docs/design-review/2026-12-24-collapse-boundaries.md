## Collapsing boundaries: UX review

The plan is in [C4 views](2026-12-24-c4-views-plan.md). This is what building it changed or settled.

**Chrome budget.** No new button in the top bar, the rail or on an ordinary canvas. A boundary's menu has one more item
(11 of 12), Properties has one more button, and the menu under the zoom controls gets **Collapse all** and **Expand
all**, each only where it does something. A selected boundary shows one small button on its top edge.
The palette finds both commands when you type; its list for browsing already shows all the 60 rows it can.

**Names.** The plan's 280 × 116 card cut long names at 37%, the zoom at which Payments ledger fits a laptop. A card is now
340 × 150. Its name is at least 11 px on screen, on up to three lines, and the row with icons and the count gives
its room to the name below 42%. "EKS · fulfilment and messaging" fits at 27%.

**The way in** sits on the card's corner and stays 24 px on screen, with a 44 px target reaching outwards, so it never covers the name.

**Lines.** At the zoom of a whole picture, ordinary lines fade to 1 px grey. A summary has few lines and they are its
point, so there they keep their strength, and rolled-up ones are thicker. Two parts that depend on each other get one
line, not two, which halved the crossings in Payments ledger (14 to 7) and shortened Black Friday's lines by 16%. It
has an arrowhead at both ends, and its hover text and accessible name say "“Mail” and “Orders” depend on each other".
Hovering a rolled-up line lists the names it stands for, at every zoom. The plates that make a card look like a stack are
drawn inside its box, where lines end, so they never cover an arrowhead.

**Nothing you can't see.** Every command of the editor is on one of two lists (`src/canvas/summary/lock.ts` and its test):
works on the document, or refuses with "Expand all to move, add or connect things" and that button. A new command
fails the test until someone decides.

- Refused: dragging, nudging, paste, duplicate, dropping or adding a stencil, connecting, Tidy up, Auto-layout, align,
  distribute, Fit to contents, a typed size or position.
- Works: selecting, naming, colours, settings, grouping, deleting, copying, Undo.
- An agent's edit works on the whole diagram, then opens the parts it touched.
- Others' edits in a room arrive without opening anything. Their pointers are hidden while your view is collapsed, since a
  place in the whole diagram isn't a place in the summary; their selection rings the card.

**Deleting a card.** Deleting an open boundary keeps what's inside it, and still does. Deleting a card has to delete its
contents, or they would appear from nowhere. The message names the boundary and counts what went, with Undo. A
confirmation first would be the only one on the canvas.

**Finding something hidden** (Ctrl+K, Undo, a finding) opens its card and brings it into view.

**Live** says once: "Live shows the whole diagram. Your collapsed view comes back when you leave Live."

**Keyboard and screen readers.** A card is one stop: "Reconciliation, collapsed boundary, 2 components". Its actions are
in its menu and Properties. Collapsing and expanding are announced, and focus stays on the boundary.
