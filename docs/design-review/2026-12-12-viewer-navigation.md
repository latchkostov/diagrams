## Keyboard navigation and export consistency

The editor and Live mode in the viewer share the rules for moving between caption links, nodes,
edges and Live readouts. The editor still owns editing commands. Inputs and overlays retain
keyboard focus, and navigation can leave the canvas in both directions. No new controls or
shortcuts are required.

Tests exercise both keyboard adapters and check that viewer downloads replace stale chunks
without disturbing other files. The SVG comparison uses the public Black Friday diagram to
check computed paint against a separate native capture. It normalizes generated pseudo-element
names and retains the direct clone comparison.
