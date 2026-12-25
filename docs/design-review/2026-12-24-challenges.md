## Challenges

A puzzle is the opposite of a tutorial: nobody says what to press. So the panel says what's wrong, what has to be true,
and what the test measured, and stays out of the way of the editor. The plan and its reasons are in
`docs/research/challenges.md`.

### Where it lives

A section after the last chapter of Tutorials, in the same look, with a **Challenges** button in that page's header and
an entry per challenge in Ctrl+K. Nothing is added to the canvas, the top bar or the rail. A challenge opens in the
tutorials' shell: the same bar, sandbox and way out.

### The panel

- **Beside the canvas, not over it.** A card that floats would cover a part, and these diagrams are small enough to need
  all of them in view. At 1280 px the panel, the canvas and the inspector fit side by side. **Goals** in the bar folds
  the panel and shows the count, so a test's result is still there when it's folded.
- **On a phone** it's a sheet under the canvas. Watching a run folds it, because there's room for one of the two.
- **One primary button at a time.** First **Watch it fail**. Once you've seen it or changed something, **Test my fix**.
  Once it's solved, **Next challenge**, until you change something again.
- **Goals say what happened**, not "failed": "Only 306 orders were packed by then, of about 700." The replica goal
  counts as you go, because it needs no test.
- **A limit is a goal, never a hidden rule.** "News API is asked no more than 30 times in the whole run" stands in the
  list from the start, because a fix that spreads the flood out looks right until someone counts.
- **A design in which nobody gets an answer says that**: "Only 40 visitors of 1,000 got a page", and "Nobody got an answer,
  so there was nothing to time" instead of a time of 0 seconds.
- **A Redis dropped into a line gets its own sentence.** It answers by itself until it has cache rules, which the drawing
  doesn't show: "Redis answers by itself, so News API is never asked." For a database it stops there; for a cache it says what to add.
- **A result stays readable after an edit** and says it's from before. Moving or naming a part doesn't make it old, and
  undoing the edit makes it current again.
- **Hints come one at a time**, from a question to the exact setting, and name it as the inspector does. The second is the
  same everywhere: which of the app's tools say what's wrong.
- **The keyboard keeps its place.** After **Put it back**, whose button goes, it's on **Test my fix**. After leaving, it's
  on the challenge's row in the list. A challenge opened from Ctrl+K takes the place of the one that was open, so leaving
  still goes back to the list.

### What can't change

Nothing is disabled. A field that looks normal but doesn't work is worse than one that works and says why it won't
count. So the panel names what was changed as soon as it is, with **Put it back**. A test puts it back too, on the
canvas and as one step in Undo: what you see, what's tested and what Live plays are always the same diagram. The
selection stays, so the field you changed shows its old value where you're looking.

**What can't change** also says what a second copy doesn't escape: a part that breaks down breaks its copies too, and a
release makes every cache out of date, also one you add.

Live's callouts, the capacity view in Edit, Checks and the inspector's estimate still name the trouble ("Retries are overloading Payments"), without
their one-press fix or the sentence that spells it out: that would be the answer.

### Checked

Light and dark, 1280×720 and 390×844, by keyboard from start to solution, in the longest pseudo-language and right to
left. Names, contrast and live regions were checked with axe and in the markup, not with a real screen reader. The
panel's buttons are 44 px on a phone. Nothing in it moves, so reduced motion changes nothing.

### Open

- Six replicas and "at most 7" is a budget people can work out, but the word "replicas" has to be learned from the
  inspector.
- On a phone the opening view shows two of five parts. **Overview** shows them all.
