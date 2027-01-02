# Compare two versions

Roadmap feature 7. Open two versions of a diagram and see what was added, removed or changed: on the canvas and as a
list, settings included. For design reviews, and for checking what an AI agent did.

## What people get

- **File ▸ Versions ▸ Compare versions…** (also in Ctrl+K). It asks what to compare the open diagram with: a file on this device
  (any format the app opens), one of Your diagrams, the file as it was last saved, the diagram as it was first opened,
  or as it was before the last AI edit. Choices the app doesn't have at hand aren't shown.
- **See what changed** on a change in the AI panel opens the same view on that change's before and after.
- A full-screen, read-only view. The heading names the older and the newer version, and Swap turns them round.
- **On the canvas**: the newer version, plus what was removed as faded ghosts where they were. Each difference has an
  outline and a badge: `+` solid (added), `−` dashed (removed), `~` double (changed), `→` dotted (moved, when shown). The sign and the line style carry
  the meaning; colour repeats it.
- **As a list**: grouped in plain words ("Orders API: Max deliveries 3 → 5"), with the inspector's labels and units.
  Choosing a row goes there; N and P (or the Next and Previous buttons) step through the changes.
- **Copy** as text or Markdown, for a pull request. **Export PNG** of the comparison.

## Decisions

1. **A layer over the canvas, not a canvas mode.** The view is a modal with its own React Flow, built from the canvas's
   node and edge renderers. The editor stays mounted and untouched below it. So nothing can be edited, nothing reaches
   Undo or storage, and closing it returns to the same camera, selection and mode. A Live run below keeps running.
2. **One engine.** `diagramDiff` still decides what was added, removed, updated or moved. `src/compare/` adds what a
   reader needs on top of it, and loads only with the view: matching, words and the merged drawing.
3. **Compare like with like.** Both sides are first put in the form the canvas gives them (absent = default, whole
   pixels), so a file from an older release or an agent doesn't show dozens of changes nobody made. A default written
   out equals one left out: `src/compare/standards.ts` takes the defaults from the code that applies them, and the few
   that have no such place are listed there, with a test that fails when one changes. A simulation's scale isn't one of
   them: left out, Live chooses it.
4. **Layout isn't a change.** Position, size, connection bends, attachment sides and stacking order are "moves", off by
   default behind one switch. If most of the diagram moved by the same distance (another origin), ghosts shift with it.
   The front-to-back order is compared as it is drawn and said once. Which boundaries open collapsed, whether this copy is private, review comments and the format's number aren't differences in what a
   diagram holds, so they are left out; the view shows everything expanded.
5. **Same thing = same id; otherwise a marked guess.** What's left unmatched is paired only when it's unambiguous:
   the same name and kind, then the same name, then the same kind with the same neighbours; connections by their
   ends. An id both files use for something plainly different (another name and kind, when the real counterpart exists)
   is not trusted. A guess says so in its row, and one switch turns guessing off.
6. **Every setting has words.** A table maps each path in the file's settings to the label the inspector uses. A test
   walks the settings' JSON schemas and fails when a new one has no words. A field the table doesn't know is still
   listed, under "Other data", with its raw name.
   Nothing is listed without saying what differs: a difference without words for it counts as none.
7. **Older and newer.** Saved, opened and before-AI versions are older by definition. One of Your diagrams is ordered by
   its last edit. A file's date says when it was downloaded, not made, so a file counts as the older one until swapped.
   Swapping says the exact opposite, guesses included: matching prefers neither side, and a test over the examples with
   random edits (`compare.properties.test.ts`) holds it to that.
8. **Read in the language's direction.** `fromTo.ts` writes "3 → 5", in Arabic and Hebrew right to left as a whole with
   the arrow pointing left, also in a copied list.
9. **Stepping leaves the drawing alone.** The mark of the change being looked at is drawn over the others, so a step
   draws two rows and one mark, not a thousand components.

## File format

Nothing changes. The comparison is never saved.

## Edge cases

| Case                                          | What happens                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| No differences                                | It says so, and says when only the layout differs                        |
| A connection's end moved                      | "To: Orders API → Billing API"; the connection is drawn in its new place |
| Changed stencil                               | "Stencil: Service → Function"                                            |
| A setting's object appears (a breaker)        | "Circuit breaker: Off → On" and its own settings                         |
| List items (rules, quotas, traffic)           | Matched by id, or by content where they have none                        |
| A removed connection to something still there | Drawn as a ghost between the two                                         |
| A ghost under a component in the same place   | Its badge stays on top; stepping to it brings it forward                 |
| Multi-page draw.io file                       | The page picker, as in Open                                              |
| Unreadable file                               | The reason, in the chooser; nothing else changes                         |
| Settings with odd names or values             | Shown by name and value, whatever they are called or hold                |
| An error in the comparison itself             | It closes with a message; the canvas and its undo history stay           |
| Private diagrams                              | Work as usual: nothing leaves the device                                 |

## Left out

- Merging, or taking single changes from one version into the other.
- A saved history of versions; three-way comparison.
- Live results side by side: [Compare how they run](compare-runs.md) plays both versions with the same traffic.
- Exporting the comparison as SVG or interactive HTML.

What may come next is in `docs/backlog/2026-12-24-compare-versions-followups.md`.
