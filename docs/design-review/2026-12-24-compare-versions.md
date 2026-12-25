## Compare two versions

Tried in light and dark at 1280×720, on a phone (390×844, touch), in the pseudo-language and right to left, with a small
shop and with 300 components and 93 changes. The plan is `docs/research/compare-versions.md`.

### What was decided

- **No new control on screen.** One item in the File menu, the same command in Ctrl+K, and a button on an AI change.
- **A closed room.** The comparison covers the window and is its own drawing, so there is nothing to undo or save, and
  closing it gives back the same view, selection and mode.
- **The sign carries the meaning.** Plus, minus, wave and arrow, each with its own outline (solid, dashed, double,
  dotted). Checked in the exported picture too.
- **What didn't change steps back.** At full strength, 90 changes among 300 cards couldn't be found.
- **Moves are quiet.** Neither a component that only moved nor the position of one that also changed is told until
  **Show moves** is on. Then the old place is outlined, with a line to the new one.
- **A guess is called one**, on its row, with one switch to turn guessing off.

### What was fixed after looking

- Zoomed far out, a sign on every connection of an added component hid the component. Connections now show only their
  line there.
- Stepping dipped out and in between two components at the same zoom, which stuttered with 300 cards. It's now a pan.
- "0 of 10" before the first step read like a fault: it says "10 changes".
- "Compare with another version" pushed Close to a second row on a phone: it's "Another version…".
- "Service 28" came before "Service 5": names sort by their numbers.
- A new expectation repeated its own name as a setting. The format's number is no longer listed either: it follows from
  what the file uses.

### After the code review

- Swapping two files with the same name left the old drawing under the new list. The drawing now follows its data.
- A changed connection far out looked like an added one: each kind of change has its own line pattern.
- A removed card under its replacement comes forward, at full strength, while it's the one being looked at.
- Rows, step buttons and the signs on the canvas are at least 44 px to touch.
- With nothing on the canvas in either version there is no picture to export, so there's no button for it.
- In Arabic and Hebrew "3 → 5" read as "5 → 3". The whole now runs right to left.
- Stepping to a removed boundary or zone no longer lifts it over the components inside it.
- Going Back to the stencil library closes the comparison with the diagram.
- An error in the comparison closes it with a message. The canvas and its undo history stay.
- The close button of every dialog is 44 px on touch screens; its extra size takes no room from the title.

### Known limits

- Two files laid out differently (a Mermaid sketch against the finished diagram) put ghosts over other components.
- A connection whose end moved is drawn in its new place only; the list says where it went before.
