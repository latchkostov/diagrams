## useEditor split 4: the transaction core

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples. The chrome
budget, progressive disclosure and editing behaviour are unchanged. The plan and the audit are in
[split 1](2026-12-24-use-editor-split-1.md). Two old bugs it found in refused edits were fixed right after it, and the
invariants below describe the fixed code: see "Refused edits, fixed" at the end.

### Invariants

Written down from the code before anything moved. `src/editor/transactions.test.ts` checks each of them on the editor
as commands use it, and `src/editor/routingRepair.test.ts` the repair.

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
  An equal replacement with `resetHistory: true` does add one: the history starts over.
- A version that was read is never changed afterwards.
- A handover adds exactly one revision when the slug, document id or document key changed, and none otherwise. Another
  slug or document id also makes a new identity; another key alone keeps it.

**The order of the calls**

| Edit                                                               | Calls, in order                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Cards (with lines) that name a history step                        | metadata if it changed, `history.hint`, cards, lines                |
| Pastes, copies, deletions, moves into a boundary                   | metadata if it changed, cards, lines; no history call               |
| A new card or annotation                                           | `history.begin` (else `hint`), cards, lines                         |
| A refused edit, once its repair is accepted                        | the same with a step of its own, `repair:<revision>`                |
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
- Every write of cards or lines cancels it. For a card or line edit and a new card that is after the history call; for
  the rest the table's explicit cancel comes first. `updateMeta` cancels it too, before its history call. Only the
  core's own metadata write doesn't: a paste that brings routes cancels it with its cards.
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
  That includes new cards and annotations: their step opens once they are accepted. One exception, since it isn't
  checked here: `convertGroupToZone` cancels the layout and names its step before it finds out that the boundary can't
  become a zone.
- A connection that a route table needs is refused with an offer to remove it from the table.
- **The rule for that offer: a repair works from the document as it is at the click.** The whole command runs again,
  from reading the document to allocating ids, and its first commit takes the lost targets out of the tables and saved
  simulations. Nothing computed at the refusal is written. The rule lives in one place: a command that computes
  anything from the document before it commits is wrapped in `command` (`transactions.ts`), and `commitNodes` runs
  the outermost command again. A bare `commitNodes(update, ...)` with functional updates needs no wrapper.
- Refused again at the click, it is still the whole command that the next offer runs.
- What a command has written is never written again, which is decided at the click. Once anything in it changed the
  document, before or after the refusal, only the refused edit runs. When the first edit of a rerun is overtaken, the
  commits after it aren't made either.
- An accepted repair is an Undo step of its own, or the new card's step.
- **A repair never undoes what was done since the refusal.** It deletes a card, a line or a boundary only if every
  field is exactly as it was then, so a card that was only renamed or moved isn't deleted either. It changes a field
  only if nobody else did. It neither deletes something new nor takes it out of its boundary. Otherwise it makes no
  change and says so, as it does when nothing is left to do: trying again costs a keypress, a deleted card costs work.
  A new card equal to the deleted one in every field, with the same lines, can't be told apart.
- It takes targets only out of the very tables the offer was made from: in the same place, with the same content, and
  with the same result. Any other table that would lose something is refused again, with a new offer. The message names
  a saved simulation after its router, and says when a Default would become Reject 404.
- An offer is good for one click. Once the canvas is gone for another diagram, it does nothing. It isn't shown at all
  if the canvas went, or another edit was refused, before its code had loaded.
- Metadata that is refused has no such offer.
- Resources the model doesn't allow lead to the model's upgrade, which clears the selection first.

**A handover of props**

- In this order: count the revision, cancel the layout for another slug, take the new store, props and state, drop
  staged edits. Without a new state, the editor keeps the one it has.
- The `api` object and its members are the same for the editor's whole life. They always read the newest props.

### What moved

`src/editor/useEditor.ts` goes from 1,343 to 1,147 lines. The new module is `src/editor/transactions.ts` (279 lines):
`createTransactions` holds the state, as `HistoryController` does for history, and the editor's commands drive it.

| From `src/editor/useEditor.ts` (`2d1dc871`)                           | Now in `transactions.ts`                                    |
| --------------------------------------------------------------------- | ----------------------------------------------------------- |
| `latest`, `version`, staged cards and lines, the state's reads        | private; read with `latest()`, `state()` and the rest below |
| `currentNodes`, `currentEdges`, `deps`, `diagram`, `documentEdited`   | the same names; `diagram` is `getDiagram` outside           |
| `setNodes`, `setEdges`, `setMeta`                                     | private; commands reach them through `deps()`               |
| `setSelected`                                                         | the same name                                               |
| Validators, `acceptNodes`, `explainRouting`, `routingDoc`, `repaired` | private; `repaired` is inside `commitNodes`, its one caller |
| `commitNodes`, `commitEdges`, `hint`, `beginCreation`                 | the same names                                              |
| The check, step and write of `updateMeta`                             | `commitMeta`                                                |
| `waitingLayout`, `cancelLayout`, and the waiting part of `autoLayout` | `cancelLayout`, `layoutWaiting`, `layoutWhenMeasured`       |
| The body of `updateDeps`                                              | `handover`                                                  |
| The document saved after naming and the one an Auto-layout remembers  | `currentDiagram`                                            |

- **No stale copies.** The props, state and version change during the editor's life, so the factory returns functions
  for them, never values. Destructuring them is safe. The two arguments of `createEditor` that are only right at the
  start are called `initialDeps` and `initialState`.
- **A selection can't pass for an edit.** The flag that makes a write "not a document edit" is now private to the
  factory, with `setSelected` as its only user.

### What stayed

- **`rf`, React Flow's store:** the core never reads it. Only commands do, so `updateDeps` replaces it after the
  handover, and it can't be mistaken for the state.
- **`applyDiagram`, `undo`, `redo`, `canUndo` and `canRedo`:** each is one short sequence of the core's functions and
  a history call.
- **`moveRoutes`, `movePositions`, `insert`, `insertAnnotation`, `commitNodeEdit`:** sequences of a command: which
  toast, which step, what happens on a refusal.
- **`lastDuplicate`, the clipboard and the "explained once" flags:** state of single commands, not of the document.

### Rejected alternatives

- **A class like `HistoryController`:** its methods would need binding before a command could pass them on, and their
  names can't be shortened in the bundle, which had 151 B left.
- **A getter for `latest`:** `const { latest } = core` would silently keep the first props.
- **One `replace` in the core for `applyDiagram`:** it would need the history, the diff and `flushSync` for one caller.

### Guards

- 67 of 106 one-line mutations of the core passed every unit test before this split. The first test commit adds
  `transactions.test.ts` (52 tests), which passes on the old editor too. Afterwards four mutations pass.
- Invariants that no unit test covered: the order of cancelling, announcing and writing; one revision per write; that
  the setter gets the result; what a refused edit leaves alone; the whole route-table repair and the upgrade offer; the
  order of metadata, history step, cards and lines; that naming ends before the save; an Auto-layout asked for twice,
  staged just before, or overtaken by another change; and most of the handover.
- 125 one-line mutations of the new module and its call sites: 121 fail a test. The other four change nothing: a card's
  second line is passed to checks that can't refuse because of it, two pure updates can run in either order, a
  repaired edit has nothing left to repair, and no command passes the metadata that is already there.
- A temporary differential run drove the old and new editors through 267,840 random commands on 11,160 diagrams, with
  staged edits, a lagging state and store, peers' edits, late and repeated layout answers, clicks on old toasts,
  replacements, commands inside setters and callbacks, and handovers of every kind. Documents, identity, versions,
  toasts, history calls and their order, and return values were identical. The run of split 3 (150,626 creations,
  copies, pastes and moves) was identical too.

### Sizes

The canvas closure goes from 370,561 to 370,692 B gzip, and to 370,681 B with the cleanup below, under its unchanged
370,712 B budget. The interface between the two files costs more than the move saves: `commitMeta`, `currentDiagram` and
the inlined `repaired` won part of it back. The viewer bundle and skill ZIP are unchanged.

### Cleanup and follow-up

- `lastDuplicate` no longer stores where the copy went: nothing ever read it. `useEditor.ts` ends at 1,146 lines.

### Refused edits, fixed

- **The repair undid later edits.** After a refusal, "Remove from route table" ran a card edit again with the cards and
  lines of the refusal, so everything done in between was lost. The same was true of reconnecting a line, inserting a
  card into one, putting a loose card on one, and moving cards into a boundary. Copies and pastes brought back old
  metadata, and a new card could take an id that another card had by then. All of them now follow the rule above.
- **A refused card still had an id.** `addNode` returned it, so the Capacity panel named, connected and announced a
  card that didn't exist. `addNode`, `addNamed` and `addStencil` now return `null`, and their callers stop there. A
  stencil dropped on a card or a line that is refused is no longer added loose instead.
- **What it loads.** The offer and the repair are in `src/editor/routingRepair.ts`, which loads with the first such
  refusal, as the toasts themselves do. If it can't be loaded, the refusal still says what is wrong, without the offer.
  The canvas closure is 370,173 B.
