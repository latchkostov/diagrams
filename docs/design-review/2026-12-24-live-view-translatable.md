## Live view and Checks in the reader's language

**Chrome budget:** no new controls, panels or settings. English wording, order and layout are the same.

**Checked** in the pseudo-language (accented text about 40% longer than English) at 1280 × 800, on the Kafka order
pipeline and the retry storm: the control bar and its menus, badges, event log, Inputs & capacity, the simulation list
and editor, inject, a traced message, its sequence diagram, slow motion, recording, and the Checks card before and after
running simulations. The only plain English left was the diagram's own text, units and file formats.

**Changed for longer words**

- The simulation editor's shape tabs (Burst, Constant, Ramp, Spike) share the row equally while the words fit. A longer
  word used to wrap onto the fields below; now its tab takes the room it needs, and on a phone the tabs go two by two.
- A line in the event log was cut with no way to read the rest. It now wraps, so the keyboard and touch can read it too.
  When every line wraps the list shows about eight messages at a time instead of thirteen; it scrolls, and the filter narrows it to one node.
- In Arabic and Hebrew the event log reads right to left. It stays on the canvas's left, since a traced message's card
  is on the right.

**Kept**

- A finding's rows, the callouts and the menus wrap; none of them hides an action.
- Slow motion keeps its place and timing when the language changes; only the words are replaced.
- The event log keeps a line it doesn't recognise as the engine wrote it, rather than guess.

- A trouble notice isn't announced again when only the language changes, and a dismissed one stays dismissed.
- "Record video…" opens a dialog at once: it says that the recorder is loading, or that it couldn't be loaded, with Retry.

**Left:** the traced message's card and the notices over the canvas still read left to right in Arabic and Hebrew
([backlog](../backlog/2026-12-24-live-cards-right-to-left.md)); some errors from files and the AI panel are English
([backlog](../backlog/2026-12-24-untranslated-errors.md)); what a screen reader hears about the canvas itself is still English
([backlog](../backlog/2026-12-24-canvas-spoken-names.md)).
