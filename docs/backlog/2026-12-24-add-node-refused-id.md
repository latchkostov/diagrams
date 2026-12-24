## A refused new card still returns an id

`addNode` in `src/editor/useEditor.ts` returns the new card's id even when the commit refuses the card, and leaves the
card's undo step open. `createConnected`, `insertNode` and `addAnnotation` return `null` instead, and `addAnnotation`
also ends its step. The behaviour is old; the split of `useEditor.ts` kept it.

**When a new card is refused.** Every commit checks the whole document, so any card is refused while the document
already breaks a rule. Commands can't bring that about by themselves. Two people in a room can: one deletes a
connection while the other sends a route to it, and the merged document has a table with a lost target.

**Reproduce it in a unit test.** Take `routingFixture()`, remove the `kong-orders` connection, open it with
`editorHarness` and call `addNode("service.go", { x: 0, y: 900 })`:

- it returns `go-1`, but `getNode("go-1")` is undefined;
- `history.begin("new:go-1")` was called and `history.end` never is;
- `connect("go-1", "kong")` then adds a line from a card that doesn't exist.

**What a person sees.** The toast says that the router needs the connection, and no card appears. After that it depends
on where they added it:

- Double-click on the canvas (`addNamed`): the name they type is lost, and the same toast shows again.
- Adding an entry point in the Capacity panel (`useCapacityInputs.ts`): a message says it was added, and the document
  gets a line that starts nowhere.
- The palette and Ctrl+K: only the toast.

**Fix.** Return `null` and end the step, as `insertAnnotation` does, then handle `null` in `addNamed`, `addStencil`,
`useRailPlacement.ts`, `useCapacityInputs.ts`, `builtinActions.ts` and `tutorials/runner.ts`. `nameNew` already
accepts `null`.
