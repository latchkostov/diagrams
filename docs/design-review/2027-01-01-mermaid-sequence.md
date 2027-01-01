## Open a Mermaid sequence diagram

- **No new control.** It opens by the doors that were there: Paste text, Open…, a drop, and the cloud pickers. Paste text says
  **Detected: Mermaid** for both kinds, the same in every language.
- **One line, once.** The usual message after an import says what was left out. What couldn't be read comes first in
  it. The message shows only one warning, so everything is in that one.
- **Counted, not listed.** "2 loops, 1 note", without their words. The file still has them.
- **A reply isn't a connection**, because a Request already has one. A solid arrow back is drawn as its own call: some
  people write replies like that, but the file doesn't say so. Both are easy to see and delete.
- **A Request and a Message between the same two stay apart.** They behave differently in Live.
- **The same as in Mermaid, or said.** Where Mermaid takes a step for a title, a loop or a comment, the message names the
  line. Each such line was compared with Mermaid's own parsers.
- **Steps inside one component are left out.** A connection from a component to itself carries nothing in Live.
- **Boxes aren't boundaries yet.** The message says they were left out. See the backlog.

## Found while looking at it, and fixed

- **A long URL as a message made one gap 440 px wide**, and the view went to 57%, where the connections' names are hidden.
  A connection's name now ends at 60 characters with "…".
- **`%%{init}%%` over several lines** wasn't recognised as Mermaid at all.

## Checked

At 1440 × 900 in light: a checkout with boxes, a loop and a condition, a sign-in with five participants and fifteen steps,
and a file with solid replies, an unreadable line and a loop that is never closed.

## Left as it is

- The new sentences are English in every other language until they are translated.
- The rest is in `docs/backlog/2027-01-01-mermaid-sequence.md`.
