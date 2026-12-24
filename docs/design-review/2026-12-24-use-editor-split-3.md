## useEditor split 3: creation, placement and clipboard

This internal extraction adds no controls, terminology, inspector fields, UI messages or examples. The chrome
budget, progressive disclosure and editing behaviour are unchanged. The plan and the audit are in
[split 1](2026-12-24-use-editor-split-1.md).

### What moved

`src/editor/useEditor.ts` goes from 1,541 to 1,343 lines. The new module is `src/editor/createNodes.ts` (244 lines).

| From `src/editor/useEditor.ts` (`ba956ff1`)              | Now in `createNodes.ts`                             |
| -------------------------------------------------------- | --------------------------------------------------- |
| `obstacles`, `snappedClear`                              | `obstaclesOf`, `clearMove`                          |
| `spotBeside` and the body of `connectedPlan`             | `connectedSpot`                                     |
| Offsets of `duplicate` and `pastePayload`                | `duplicateMove`, `pasteMove`                        |
| New cards in `addNode`, `createConnected`, `insertNode`  | `stencilData`, `copiedData`, `newCard`, `centredOn` |
| Middle of a line in `insertNode`                         | `midpoint`                                          |
| New annotations in `addAnnotation` and `createConnected` | `newAnnotation`, `selectedAnnotation`               |
| `sizeOf`, `payloadBoxes`                                 | `payloadBoxes`                                      |
| The payload's canvas nodes and the id map in `insert`    | `pastedNodes`, `pastedIds`                          |
| `selectionKey`, `copiedSelection`, `snap10`              | the same names                                      |

As before, the functions are plain and the editor keeps the sequence: which nodes are read from React Flow's store
and which are staged, the order in which ids are allocated, history steps, commits, toasts and focus.

### What stayed

- **`takenIds` and `newEdge`:** they read the staged document and allocate an id; what is left is one object.
- **`insertAnnotation`:** two refusals with their toasts around a creation step.
- **`insertIntoEdge`, `addStencil`, `duplicateInPlace`:** two or three calls each. Splitting a line is already in
  `edgeEdits.ts`.
- **`copy`, `cut`, `paste` and the privacy checks:** a few lines each, and their order is what matters. What a payload
  holds is already in `clipboard.ts`.
- **Request routes in `insert`:** the merge is already in `clipboard.ts`; the rest decides whether to refuse.
- **`lastDuplicate`, staging, commits and creation steps:** state of the editor, for split 4.

### Rejected alternatives

- **Passing the obstacles as a callback to `connectedSpot`:** every path needs them exactly once, so they are a value.
- **Adding the paste functions to `clipboard.ts`:** it works on the saved file and doesn't know canvas nodes.
- **One function for all three kinds of new card:** they differ in whether the boundary around them comes from the
  store or the staged nodes, which the editor has to choose.

### Guards

- The first commit closes the gaps that the review of split 2 found: store and staged reads, text as
  an obstacle, and the edges of the search. Each new test fails on its mutation.
- `createNodes.test.ts` covers every function and call site: places, ids and their order, history steps, refusals,
  store and staged reads, private content, a system clipboard that answers after the document changed, and repeated
  duplicates. It passes on the old editor too.
- 248 one-line mutations of the moved code and its call sites: 235 fail a test. The other 13 change nothing. Six
  change the boundary a new card or cloned shape is given, which settling it on commit works out again; the rest are
  guards for cases the callers can't reach or calls without an effect. The differential run found no difference for any of the 13.
- A temporary differential run drove the old and new editors through 953,078 random creations, copies, cuts, pastes
  and moves on 68,077 diagrams, with staged edits, a lagging store, private diagrams, slow and refused clipboard
  reads, request routes and invalid places. Nodes, edges, metadata, the saved file, clipboard text, identity, the
  order of ids, history calls, commits and toasts, revisions and return values were identical. Only the order of
  two keys inside a new card's data in memory differs; the saved file doesn't.
- Node parity: 3,280 goldens, 0 changed.

### Sizes

The canvas closure goes from 370,681 to 370,561 B gzip under its unchanged 370,712 B budget. Three written-out cards and
two written-out annotations became one of each. The viewer bundle and skill ZIP are unchanged.
