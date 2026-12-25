## Version history

Tried in light and dark at 1280×720, on a phone (390×844, touch), in the pseudo-language and right to left, with a small
shop and more than 50 versions. The plan is `docs/research/version-history.md`.

### What was decided

- **No new control on screen.** The File menu was full, so its Compare versions… became **Versions ▸**, with the history,
  Save a version… and the comparison. All three are in Ctrl+K.
- **The rule is on the dialog.** One sentence says when a version is kept, so nobody has to guess what will be there.
- **A row answers "is this the one?"** When, why, and how it differs from now. The difference is worked out when the row
  is on screen, so a long list opens at once.
- **Looking comes before restoring.** A row opens the comparison, and Restore is there. No row has a Restore button of its
  own: a wrong one would be a click away from Delete.
- **No confirmations.** A restore is one Undo step and keeps what you had. Deleting has Undo, Delete all included.
- **An empty list explains itself**, and so do the diagrams without a history: private, blank, opened from a link, an
  example not changed yet.

### What was fixed after looking

- Three lines a row showed five versions at a time. The cause and the difference now share a line.
- Coming back from a comparison put the keyboard on Close. It returns to the row it left.
- On a phone, the comparison's buttons pushed Close to a second row, before the names. Restore and Open as a copy now have
  a row of their own below the names.
- Restoring a version that is the same as now offered an Undo for some earlier edit. There is no Restore button then.
- "Show older" was squashed to half its height by a long list.
- On a phone the message after a restore was half the window wide and broke its words. Every long message did: they now
  use the width there is.
- "Older others are thinned out" read like a riddle. It's "The others are thinned out over time".

### Known limits

- The comparison keeps its heading, "Compare versions", when it's opened from the history.
- The list shows how a version differs from now, not from the one before it.
