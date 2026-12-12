## Manual camera choices during keyboard navigation

A keyboard step can select a card before React Flow has measured it. From 35% zoom, a
subsequent pan or Zoom In was followed by a jump to 125% as soon as the measurement
arrived. Chromium reproduced both jumps with the clock held between the two actions.

A delayed reveal may still pan to a covered card at the requested zoom. A newer Fit, view
choice or mode change supersedes the earlier keyboard destination. New keyboard steps can
still enter automatic Focus. The Edit connection threshold remains 50%. Other keyboard
navigation keeps its 60% threshold. Pointer input cancels deferred keyboard focus on a
node or connection. The selection and its tab stop stay available.

### Wide selections

With two selected cards 3,200 units apart, Shift+2 could lose the first card to automatic
Focus. A second problem was that centring the selection at 90% could put both cards
outside the pane. A keyboard focus event could also stop the new fit before its first frame.

Zoom to Selection tries the existing neighbourhood first. If that would require zooming out
below 90%, it fits the selected items alone, respecting the minimum canvas zoom, overlays
and frame insets. A selection that includes connections still uses the route-aware fit.
The browser regression checks focus, both selected cards and their positions within the pane.
A drag test checks that automatic Focus waits until the pointer is released.

### Shift-drag selection

The 1,280 px Kafka fixture settled at 52.96% with compact connections and no label element.
The test now clicks the exposed stroke after the canvas settles. At 1,440 px the diagram
settled at 60.37% and the test retains the label click. Both widths cover default and
672 px Inspectors. The test verifies the drag starts on the pane after Fit. Local runs did
not reproduce the separate historical negative start coordinate on macOS.

There are no new controls, settings or keyboard shortcuts.
