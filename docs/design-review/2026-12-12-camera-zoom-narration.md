## Zoom while moving between cards

The camera checks readability at the zoom it is moving toward. It already uses that
destination to decide whether to pan. Manual moves clear a queued automatic Focus request while
preserving the pending check for content covered by a panel. Zoom to Selection keeps
its existing priority. A command palette jump from low zoom has a 90% destination.

Starting at 35% in Chromium, pressing Shift+0 and moving to the next card before the
first animation frame selected the right card but ended at 125%. The browser test checks
the focused card, selection, 100% zoom and Custom view together. The controller tests
also cover a delayed Live reveal with a 90% fit target, cancellation and Edit edge
navigation on either side of the 50% threshold.

## Call labels on phones

A 210-pixel call label aligned with a card at x = 167 left only 13 pixels on the right
of a 390-pixel pane. Focus and Follow now use the same 28-pixel horizontal inset for
call labels on phones as on larger screens. The frame allows for fractional zoom when
there is space and keeps exact fits visible. Cards and pins still have an 8-pixel inset.

The frame tests supply measured rectangles for both edges, fractional zoom, exact fits
and overflow. The Retry Storm browser test requires a visible Payments label before
checking the margins and opening the matching service. In a separate Chromium probe,
widening the label to 259.47 screen pixels left 28.5 pixels to its right in a 390-pixel
pane. These cases do not establish the cause of the earlier macOS reports.
