## useEditor split 2: arrangement, movement and layout

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples. The chrome
budget, progressive disclosure and editing behaviour are unchanged. The plan and the audit are in
[split 1](2026-12-24-use-editor-split-1.md).

### What moved

`src/editor/useEditor.ts` goes from 1,697 to 1,541 lines. The new module is `src/editor/arrangeNodes.ts` (231 lines).

| From `src/editor/useEditor.ts` (`385b2c36`)       | Now in `arrangeNodes.ts`                                  |
| ------------------------------------------------- | --------------------------------------------------------- |
| `box`, `arrangementBoxes`, `positionDeltas`       | `boxOf`, `arrangementOperands`, `positionDeltas`          |
| Planning and per-node bodies of `movePositions`   | `withContents`, `placeNodes`                              |
| Bodies of `carryRoutes`, `moveSelection`, `nudge` | `movedSince`, `shiftNodes`, `gridNudge`                   |
| Planning and result of `tidy`                     | `planTidy`, `placeTidied`                                 |
| Refitting after `autoLayout`                      | `refitsOf`, `resized` (also used by `transferBoundary`)   |
| Decisions of `keepTextClear`                      | `changedText`, `stepClear`                                |
| Bodies of `bringToFront`, `sendToBack`            | `toFront`, `toBack`                                       |
| Repeated node tests and id lists                  | `isBackdrop`, `isSolid`, `selectionOf` (selection by ids) |

The geometry was already in `arrange.ts`, `tidy.ts`, `layout.ts`, `boundaryFit.ts` and `routeCarry.ts`, which work on
plain boxes and don't know canvas nodes. The new module is the layer between them and the canvas.

As in split 1, the functions are plain and the editor keeps the sequence. Operands are read from React Flow's store
and moves are measured from the staged nodes, as before. The node size is passed on each call.

### What stayed

- **`moveRoutes`:** it reads and commits the staged edges; its two rules are already in `routeCarry.ts`.
- **`align`, `distribute` and `keepClear`:** two or three calls each. `keepClear` also uses the obstacle search, which
  belongs to split 3. It now shares one `moveTogether` with `moveSelection`.
- **The waiting layout and its cancellation:** split 4, with the transaction core.

### Rejected alternatives

- **Passing the edge marks as a callback to one `keepTextClear` planner:** the marks are read only after the text is
  known to have changed. Two functions keep that order with values alone.
- **One function placing tidied, aligned and refitted nodes:** they differ in whether a boundary may be moved by its
  canvas id.
- **Sharing the "couldn't find room" toast or the two delta loops:** both made the gzipped canvas larger.

### Guards

- `arrangeNodes.test.ts` covers every function and call site: store and staged reads, untouched-item identity, order of
  history, edges and nodes, refused and empty commands, and the current node size. It passes on the old editor too.
- 197 one-line mutations of the moved code and its call sites: 194 fail a test. The other three change nothing: a
  shortcut when no boundary moves, a card name the layout ignores once sizes are given, and a check for growth that
  the search has already accepted.
- A temporary differential run drove the old and new editors through 528,822 random operations on 37,773 diagrams,
  with staged edits and a lagging store. Nodes, edges, identity, the order of history calls, commits and toasts,
  revisions and return values were identical.
- Node parity: 3,280 goldens, 0 changed.

### Sizes

The canvas closure goes from 370,633 to 370,681 B gzip under its unchanged 370,712 B budget. The first version was
52 B over; sharing `selectionOf`, `isSolid`, `resized` and `memberBoxes` brought it back. The viewer bundle and skill ZIP are
unchanged.
