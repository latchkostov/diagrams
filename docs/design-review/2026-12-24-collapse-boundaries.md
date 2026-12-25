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
Resting the pointer on a rolled-up line, at every zoom, says how many connections it stands for and lists them: by
label, or as "API → Sender" without one, the same words once with "×3", and "and 4 more" when they need over eight lines.
The line itself takes no presses: a box selection, a pan or a click there does what it does beside it. The plates that
make a card look like a stack are drawn inside its box, where lines end, so they never cover an arrowhead.

**Nothing you can't see.** Every command of the editor is on one of two lists (`src/canvas/summary/lock.ts` and its test):
works on the document, or refuses with "Expand all to move, add or connect things" and that button. A new command
fails the test until someone decides, and so does a new field that a command can change.

- Refused: dragging, nudging, paste, duplicate, dropping or adding a stencil, connecting, Tidy up, Auto-layout, align,
  distribute, Fit to contents, a typed size or position. Also choosing another boundary in Properties, grouping, and
  turning a boundary into a zone or back: each would hide something, or take in what's really there, unseen. Removing the
  boundary is refused only on a card, whose contents would spill out. The sides a connection leaves and arrives on are
  refused too, as they aren't drawn at a card.
- Works: selecting, naming, colours, settings, deleting, copying, Undo. Also Reverse direction, which shows at once and
  moves nothing.
- Words are never refused or lost. A note grows with them, as its size is its own even here. A text that grows over
  something isn't moved off it: that would be judged by the summary's places.
- An agent's edit works on the whole diagram, then opens the parts it touched, also those it only took something from.
- Others' edits in a room arrive without opening anything. Their pointers are hidden while your view is collapsed, since a
  place in the whole diagram isn't a place in the summary; their selection rings the card.

**Deleting a card.** Deleting an open boundary keeps what's inside it, and still does. Deleting a card has to delete its
contents, or they would appear from nowhere. The message names the boundary and counts what went, with Undo. A
confirmation first would be the only one on the canvas.

**Finding something hidden** (Ctrl+K, Undo, a finding or its component, a row of "What breaks first?") opens every card
it's in and no other, selects it and brings it into view. After Ctrl+K the keyboard is on the component, not on the boundary
that opened. "Extend selection…" lists what's drawn, cards included, and "Inside this area…" needs a component on screen.

**A boundary without a component** (empty, or with only notes) offers no Collapse anywhere: there's nothing to sum up.

**Live** says once: "Live shows the whole diagram. Your collapsed view comes back when you leave Live."
It does, and what was selected in Live is then selected as its card.

**Keyboard and screen readers.** A card is one stop: "Reconciliation, collapsed boundary, 2 components". Its actions are
in its menu and Properties. Collapsing and expanding are announced, and focus stays on the boundary. An embed, an
Interactive HTML file and Present have neither menu nor Properties, so there the + is a Tab stop of its own.
Ctrl+Alt+] and [ follow a rolled-up line, which is announced and highlighted but never selected, and Ctrl+Alt+arrow goes
on to the card at its other end. A line that goes both ways counts as out and in at both ends.

**Right to left.** A card's text and its + follow the page's direction. The diagram isn't mirrored.
