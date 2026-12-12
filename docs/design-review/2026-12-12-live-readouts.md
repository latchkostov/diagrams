## Live readouts on large diagrams

Running a simulation and looking around the diagram should leave the same controls, colors,
edge activity, hover details and keyboard focus in place. The optimization changes how the app
finds elements. It adds no settings and keeps every node available to the accessibility tree.

- At Overview zoom, React already updates the visible badges. The viewport watcher keeps a set of
  off-screen badges and handles only those on each publication. Panning reconciles the badges that
  enter or leave. A change to one fault or capacity label updates that badge even while paused.
- During capture the watcher drains pending changes and restores the visual badges synchronously.
  On return, screen reader summaries resume for off-screen nodes.
- Live decorations follow nodes, boundaries, edges, shared paths and trouble counts through subtree
  replacements. The observer disconnects on exit. Edge holds and the large-diagram fade threshold
  are unchanged.

### Work count

Run `pnpm exec vitest run src/live/liveWork.test.ts` for the repeatable work budget. With 500 nodes
in view, eight publications after setup and one unrelated selection change, the old badge watcher
made nine canvas searches and 4,500 badge queries. Eight decoration passes added 16 canvas searches.
The indexed paths make zero of those searches after setup. These counts measure selector work only.
Rendering, simulation, layout and paint still cost time.

### Import report styles

Load the report styles with the editor dialog so a canvas session that never imports a file
does not download them. The shared viewer build excludes report styles already. Its test
checks that they stay out, and the editor test checks that guess rows wrap when the dialog opens.

### Caption placement

After Tidy, a horizontal caption shift could include a vertical offset of about
`-1.26e-13px` in the saved style. Frame labels now treat movement below one billionth of a
screen pixel on either axis as zero. This keeps the original placement and preserves visible
subpixel adjustments. Only the Stream label in the cell-based bookings layout changed its
serialized style. The parity checks still compare exact strings.
