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
was skipped.

## Paired browser measurements

The [AMD](https://github.com/latchkostov/diagrams/actions/runs/49043812475)
and [Intel](https://github.com/latchkostov/diagrams/actions/runs/49043814652)
comparisons ran the same 1,500-node pipeline in a fitted Edit view. Each
compared `83aef88c` with `7823ad7e` on the same runner, base first. They used
Chromium 156, 2× CPU throttling, 1440 × 900 and three samples per revision.
The ten canvas files match the benchmarked revision. After integration the
first canvas download exceeded its reserve by 11 bytes. The app build now
also drops five unused D3 transition methods for selecting descendants,
filtering, merging and removing elements. React Flow starts its transition
on a selection and d3-zoom uses the transition's selection, events and zoom
tween. Both paths stay intact. The pan measurements predate this build trim.
The production canvas now measures 370,334 bytes gzip against the unchanged
370,712-byte reserve threshold.

| Main-thread task time per pan step | Base median (range), ms | Candidate median (range), ms | Reduction |
| ---------------------------------- | ----------------------- | ---------------------------- | --------- |
| AMD                                | 162.40 (161.27–164.65)  | 130.09 (127.61–140.15)       | 19.9%     |
| Intel                              | 128.48 (128.41–129.52)  | 112.01 (111.94–113.50)       | 12.8%     |

The raw median improved by at least 10% in both comparisons. Script time
fell by 47.9% and 28.5%. All four benchmark gates passed on each revision.
None of the other eleven scenarios had higher raw task medians in both
comparisons. Live offscreen drag script time and offscreen pan layout time
rose by at most 2.3% in both, with overlapping sample ranges.

Normalized offscreen Live drag task time rose by 5.8% and 6.4%. The Intel
candidate's stored normalized results imply 28.9 ms calibration, while the
metadata reports 28.6 ms. The primary criterion uses raw time. The sample
size and fixed run order limit generalization. Both medians remain above
the 30 ms per step goal.

## Inspector memory measurements

The [first CI run](https://github.com/latchkostov/diagrams/actions/runs/49050863462/job/150879356144)
reported 42.2 extra DOM nodes per cycle in the second five-cycle window,
with zero extra listeners. Three local Chromium runs on the 500-node
pipeline measured 13,376 nodes during the closing fit and 13,587 after
the camera settled, with 4,964 listeners in both states. The difference
of 211 nodes matches the entire CI delta. The CI artifact records counts
only, so it cannot confirm the camera state of that particular run.

A smooth fit can pass the long-frame quiet check while the canvas is
still moving. The benchmark now checks that the Inspector body appeared
and the dock collapsed on each cycle. Before each Inspector reading it
waits for the pane and camera to settle and the drawing to finish updating.
The two warm-ups, both windows, garbage collections and 0.6 limits stay
the same. A temporary control that kept one detached element per opening
failed at exactly 1.0 retained node per cycle. Five clean repetitions at
2× CPU throttling showed zero growth in nodes and listeners in both windows.
