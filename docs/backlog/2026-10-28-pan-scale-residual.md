## Remaining large-diagram pan and drag cost

The pan-scale measurements on the 1,500-node public pipeline still miss the 30 ms/step target. The
[paired Edit pan measurements](../design-review/2026-12-12-pan-graph-updates.md) cleared the 10% improvement
criterion in both runs. Application graph-only subscriptions now skip translation. React Flow's own subscribers
still wake, and Chrome still paints and updates layers proportional to retained drawing complexity.
Watch normalized offscreen Live drag time in future comparisons.
The measurements and rejected prototypes are in `docs/design-review/2026-10-28-pan-scale.md`.

Investigate filtering viewport-only notifications to graph-only subscribers through supported React Flow APIs,
and browser paint/display-list retention. Preserve the complete DOM, off-screen accessible names, first-frame
identity, moving zone labels, low-zoom chips, Follow and keyboard navigation. Whole-viewport compositing and
per-part promotion regressed in the local prototypes and should not be adopted without new evidence.

Node drag at 1,500 also remains open. Its trace points to decoration/grow-chip geometry on release, routing and
per-node subscriptions. A session-metadata cache and chip-wrapper shortcut did not clear the 10% threshold and
were removed. Keep output goldens, entry budgets and canvas/Live reserves fixed.
