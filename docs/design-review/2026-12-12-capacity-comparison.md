## A reference point for What if

A presenter can keep track of one component while the bottleneck changes. One
secondary button beside **What if** pins the current leader, then becomes
**Clear comparison** in the same keyboard position. The canvas, Live toolbar,
Inspector and panel footer keep their existing controls. The existing Inputs &
capacity Lab preset and the Kafka order pipeline demonstrate this flow.

The estimate is a snapshot taken on request. It can include unsaved changes.
Automatic comparison against saved inputs would make it harder to compare two
drafts and require another planning pass. The pin stores only the ID, name and
utilization. Each update reads the same ID from the current plan. The panel
owns the pin, so it never changes the document, Undo history or shared run.

The two columns use words and percentages, truncate long names visually and announce changes
together. A settled plan with finite capacity and positive demand offers the pin.
If the component disappears, goes down, pauses, loses its consumer or lacks a
usable estimate, **Now** says **Unavailable**. A valid idle estimate reads 0%.
A feedback loop that fails to settle also suspends comparison.

The UX review found that the callout sometimes leads with an outage or unread
queue. The comparison uses the first usable estimate in the existing ranking.
Without one, the button explains why it is unavailable and keeps keyboard focus.
The readout stays under the header while the service rows scroll.

The pin tracks one component for the life of the open panel. It does not compare
recorded runs, attribute changes to a specific input or predict future traffic.

At 375 px the docked narration intercepted Reset. Anchoring the Inputs panel to
the canvas on small screens keeps its footer above the note and transport.
The browser test uses Reset with the note present, then opens Inputs again
through the playback menu.

At 375 × 667 px, leaving room for a message trace above the pinned panel left
only 59 px for editing. Inputs covers the trace at phone widths, so closing it
reveals the same trace again. Desktop keeps the trace above the panel.
