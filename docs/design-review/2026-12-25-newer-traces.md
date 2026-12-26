## Checking a comparison again

A change to the diagram while the comparison is open asks the reader to reopen the file. This protects edits from
someone else in the room, including a new component with an id the comparison planned to use. An uncertain rate
and a change to a traffic multiplier still require a tick when the same file is opened again.

## Newer traces on the same diagram

### What was decided

- **One question, only when it means something.** Two services in common, or one of at most two, and the file asks:
  **Update this diagram** or **New diagram**. Any other file, and any file on an empty canvas, opens as before.
- **One new row in the File menu**, under **Import from**, and one command in Ctrl+K. Nothing in the bars.
- **One way to read a difference.** The view is Compare versions' own: drawing, marks, list, N and P, copy and PNG. New
  are the boxes to tick and the fifth status, **Not in these traces**, with its own sign (?) and a coarse dotted outline.
- **Groups say what to do with them.** New and measured changes are ticked. What someone set by hand, what the file
  doesn't mention and what chance explains are not.
- **"Not in these traces", never "removed".** A file of ten minutes misses what runs at night. The hint says so, and that
  a tick removes the component.
- **A removal says what it does before it's ticked.** Which route table it leaves, how many simulations use it, or why it
  can't go now, with the box disabled. Those are the canvas's own rules, so nothing here removes more than Delete does.
- **A tick is never reused.** Correct a match, and the ticks on the rows it replaced are gone with them.
- **A corrected match is a change you can see and untick**, not something saved in silence.
- **It closes with its diagram.** Back to the gallery, or another diagram, closes the comparison.
- **Counts on every row**: "From 2,400 requests, 1,200 last time".
- **Noise stays off the drawing.** What is too close to call is in the list. It gets a mark once it's ticked or looked at.
- **Nothing is guessed silently.** A name that fits two components is left out and said so. A likely rename is a question
  with **Same component** and **Not the same**.
- **New components line up** with the column they land in, and never cover a card, a note, a boundary or a line bent by
  hand.

### Checked

In the running app at 1280 × 720 and 390 × 844, light and dark, in Arabic and in `en-XA`. By keyboard: the command, the
list, the boxes, the matches, Escape. Every button, box and menu is at least 44 px on a touch screen. axe finds nothing
in the question, the list or the matches.

### Not solved

- On a phone the drawing gets a third of the window. The list matters more here, but large diagrams are hard to read.
- With 300 names, **Matches** is a long list without a search.
