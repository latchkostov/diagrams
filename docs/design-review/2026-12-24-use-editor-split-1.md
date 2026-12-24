## useEditor split 1: boundary edits and element patches

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples. The chrome
budget, progressive disclosure and editing behaviour are unchanged.

### What moved

`src/editor/useEditor.ts` goes from 2,056 to 1,697 lines.

| From `src/editor/useEditor.ts` (`c6fccca6`)               | Now in                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------- |
| `groupRects`, `settled`, `withGroup`                      | `boundaryEdits.ts`: `groupRects`, `settleInto`, `withGroup`          |
| Bodies of `updateGroup`, `adoptAfterResize`               | `patchBoundary`, `membersAfterResize`, `regroup`                     |
| Bodies of `settleBoundaryMembership`, `groupNodes`        | `regroupBoundaries`, `namedBy`, `wrapInBoundary`                     |
| Bodies of `ungroup` and the two boundary/zone conversions | `dissolveBoundary`, `boundaryToZone`, `zoneToBoundary`               |
| `patchAnnotation`, `withoutUndefined`                     | `elementPatches.ts`: `patchAnnotation`; the second is private        |
| Per-item bodies of `updateNode`, `setNodesProps`          | `patchNode`, `patchNodeProps`                                        |
| Per-item bodies of `updateEdges`, `setEdgeProps`          | `patchEdge`, `patchEdgeProps`                                        |
| `inferEdges`                                              | `edgeEdits.ts`: `reinferEdges`, beside the other edge-list functions |

Every moved function is plain: canvas items in, next items out. The new modules import no React, React Flow
runtime, toast or editor code, and hold no state.

The editor method still does everything that has an order: open the history step, read React Flow's store, allocate
an id, commit through the staged setters, then toast, rename or focus. A change planned on the store but applied to
newer staged edits is returned as a function of the current nodes, so the two reads stay where they were. The node
size is passed on each call and is never captured.

### What the hook holds

`useEditor` itself is eight lines: one `useState` for the editor, one for a command counter, and a layout effect that
hands over the latest props. There are no React refs. The rest is `createEditor`, a closure whose object identity
never changes. Hook order, the effect and the returned object are untouched.

A free-variable audit of that closure (functions of `createEditor` used from outside each group):

| Group                                        | Lines | Free variables | State written                                     | API members |
| -------------------------------------------- | ----: | -------------: | ------------------------------------------------- | ----------: |
| Boundary membership, wrapping and conversion |   237 |              7 | none                                              |           8 |
| Element patches and re-inference             |   214 |              7 | none                                              |          10 |
| Boundary transfer (async)                    |    85 |             12 | none                                              |           2 |
| Clipboard and duplicate                      |   158 |             13 | `lastDuplicate`                                   |           7 |
| Placement and creation                       |   355 |             15 | none                                              |          10 |
| Arrangement, movement and layout             |   293 |             19 | `waitingLayout`                                   |          12 |
| Transaction core (staging, checks, revision) |   150 |              5 | `version`, `latest`, `waitingLayout`, staged data |           0 |

The transaction core has few inputs, but nearly every other group calls it, and it decides when a document changes.
In the first two groups the free variables are all sequencing (`hint`, `deps`, `allocateId`), so leaving the sequence
behind reduces the boundary to values.

### Rejected alternatives

- **Moving whole API members behind a context object:** it needs 7 to 19 callbacks per group, their property names
  are not minified, and a stale `latest` becomes easy to capture.
- **New hooks per group:** nothing here uses React state, and more effects would change the order of prop handover.
- **Starting with the transaction core:** it owns undo grouping, revision counting and staged edits. It goes last.
- **Moving `transferBoundary` too:** its planner is already in `boundaryTransfer.ts`; what is left is sequencing.
- **Sharing the "changed, with Undo" toast and the layout-direction default:** both made the gzipped canvas larger.

### Remaining PRs

1. **Arrangement and movement:** plan moved boundaries' members, tidy, keep-clear and stacking order as functions of
   nodes. The waiting layout stays in the editor.
2. **Placement, creation and clipboard:** obstacles, free spots, connected plans and pasted payloads. Creation
   transactions, `lastDuplicate` and privacy checks stay in the editor.
3. **Transaction core:** staged nodes and edges, resource and route checks, route repair, revision and layout
   cancellation in one factory, as `historyController.ts` does for history. This is the riskiest step.

### Guards

- `boundaryEdits.test.ts` covers membership, wrapping and conversion, untouched-item identity, refused conversions
  committing nothing, plans applied to staged edits, one history step per conversion, and the current node size.
- `elementPatches.test.ts` and `edgeEdits.test.ts` cover cleared and omitted fields, position identity, chosen
  relationships, copied bends and re-inference in both directions.
- 28 one-line mutations of the moved code and its call sites each fail a test.
- A temporary differential run drove the old and new editors through 600,000 random operations on 24,000 diagrams,
  with staged edits and a lagging store. Nodes, edges, item identity, history calls, toasts, revisions and return
  values were identical.
- Node parity: 3,280 goldens, 0 changed.

### Sizes

The canvas closure goes from 370,662 to 370,633 B gzip under its unchanged 370,712 B budget. The moved code first
cost 77 B; one `deselect`, one `rectOf` and one `withRect` replace ten, four and four written-out copies. All app JS
changes by less than 0.1 kB gzip. The viewer bundle and the 804,631 B skill ZIP are unchanged.
