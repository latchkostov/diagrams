## useEditor split 4: the transaction core

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples. The chrome
budget, progressive disclosure and editing behaviour are unchanged. The plan and the audit are in
[split 1](2026-12-24-use-editor-split-1.md).

### Invariants

Written down from the code before anything moved. `src/editor/transactions.test.ts` checks each of them on the editor
as commands use it.

**The three copies of the document**

- _Staged_ is what this editor wrote since the last handover of props. _State_ is the canvas's controlled React state.
  _Store_ is React Flow's own copy, which can be a render behind.
- A write starts from staged, else from state. So do the checks before it, `getSelection`, the
  save after naming and the document an Auto-layout remembers.
- `getDiagram` and the element reads show the state's cards and lines, not staged ones. Metadata is the exception:
  `getDiagram` shows it as soon as it is written, also inside the write.
- Four commands write cards built from the store instead: grouping, both conversions between a boundary and a zone, and
  settling a boundary's membership.
- Placement, ids and "what is selected or around here" read the store, as each command chose.
- A write is staged before the canvas's setter is called. The setter gets the resulting cards or lines, but metadata as
  the update itself, so edits React still has queued survive.
- Every handover drops all staged cards, lines and metadata. Nothing else does, a refusal included.

**The version**

- Every document write of cards, of lines or of metadata adds one revision, before the setter is called. A commit of
  cards and lines adds two; with metadata, three. A replacement adds one, before the history is called.
- A selection, a refused edit and a replacement by an equal document add none, and the version stays the same object.
- A version that was read is never changed afterwards.
- A handover adds exactly one revision when the slug, document id or document key changed, and none otherwise. Another
  slug or document id also makes a new identity; another key alone keeps it.

**The order of the calls**

| Edit                                                               | Calls, in order                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Cards (with lines) that name a history step                        | metadata if it changed, `history.hint`, cards, lines                |
| Insertions and deletions                                           | metadata if it changed, cards, lines; no history call               |
| A new card or annotation                                           | cancel the layout, `history.begin` (else `hint`), as above          |
| Lines                                                              | `history.hint`, lines                                               |
| Boundary, annotation and metadata edits, conversions, nudges, Tidy | cancel the layout, `history.hint`, lines that move along, the write |
| Aligning, stacking, grouping, a new line                           | lines that move along, the write; no history call                   |
| A selection                                                        | cards, lines; not a document edit                                   |
| Undo                                                               | cancel the layout, or `history.undo` if none waits                  |
| Redo                                                               | cancel the layout, `history.redo`                                   |
| A replacement                                                      | validate, cancel the layout, compare, `history.replace`             |
| End of naming                                                      | `history.end`, save                                                 |

**A waiting layout**

- Cancelling forgets it first, then calls its cancel callback, then tells the canvas that Undo and Redo changed.
- Every write of cards or lines cancels it. For a card or line edit that is after `history.hint`; for the rest the
  table's explicit cancel comes first. Writing metadata alone doesn't cancel it: a paste that brings routes cancels it
  with its cards.
- A replacement cancels it even when it changes nothing, but not when it is invalid.
- A selection, a refused edit and another document id or key leave it waiting. Another slug cancels it, while the
  editor still has the old props.
- Asking again cancels the first and starts over. A late answer for a layout that no longer waits does nothing.
- When the sizes arrive, the layout runs only if the document is the one it was asked for, edits staged at the time
  included. Otherwise it is dropped silently.
- While it waits, Undo is available, Redo isn't, and there is no undo target.

**Refusals and the repair**

- Resources are checked before routing, and only the first problem is shown.
- A refused edit writes nothing, makes no history call, adds no revision, cancels nothing and keeps what is staged.
  A step opened before it (a new card's) stays open; a new annotation ends its own.
- A connection that a route table needs is refused with an offer to remove it from the table. The offer runs the edit
  again on the document at the click, repairs its tables and saved simulations, and keeps the edit's own history step
  and metadata. A repaired edit offers no second repair.
- Exception, kept as it was: a card edit (stencil, label, group) runs again with the cards and lines computed at the
  refusal, so the repair undoes edits made in between.
- Metadata that is refused has no such offer.
- Resources the model doesn't allow lead to the model's upgrade, which clears the selection first.

**A handover of props**

- In this order: count the revision, cancel the layout for another slug, take the new store, props and state, drop
  staged edits. Without a new state, the editor keeps the one it has.
- The `api` object and its members are the same for the editor's whole life. They always read the newest props.
