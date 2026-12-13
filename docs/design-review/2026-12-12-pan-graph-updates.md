## Avoid graph work during a pan

Edit and Live keep the same canvas, DOM and React Flow viewport. Moving the
drawing still publishes every transform, including intermediate positions.
A prototype that deferred publication left the selection frame behind and
missed wheel and touch gestures in source review. This version uses the
ordinary store for pointer geometry, view indicators and the minimap.

Selectors that only depend on the graph or zoom share one store listener per
canvas. It skips a notification only when x or y changes and all other state
keys, values and zoom are unchanged. Empty updates remain significant because
React Flow publishes in-place measurements that way. A selection summary follows
the node array. The Overview button still checks current screen positions for a
single selected card.

In Edit, a settled low-zoom drawing can move without laying out every label
again when no offscreen natural card needs measuring. Changing the graph or
zoom, returning to natural cards, cropping the view or capturing the frame
restores full layout. Focus, Follow and Live retain their placement work.

The tests count chip reads, graph scans and routing calls during twenty pan
steps at 64 and 512 cards. A separate 140-card case pans a distant card into
view with and without its compact drawing, then zooms in to check the full
card, subtitle and fitted title. The operation counts establish which work
was skipped. Browser measurements are needed to quantify the effect on time.
