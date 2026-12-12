## Connection previews on large diagrams

Drawing a wire and moving its endpoint share the same target feedback. The whole card stays highlighted
as the pointer crosses it. Moving between ports changes the chosen dot, and leaving the target or
cancelling clears the highlight. The existing crosshair and invalid cursor rules are unchanged.

React Flow retains capture. An uncaptured mouse move supplies the element under the pointer. Touch,
captured pointers, auto-pan, late loading of port data and final drops get a fresh hit test.
The spatial lookup uses the current zoom and screen position on each move. Direct handles still have
priority and ties keep the original node order. No new controls, document fields or export changes.

In the 1,500-card unit fixture, 100 moves at two zoom levels returned the same targets and coordinates
as a full scan. After indexing 1,500 bounds once, the resolver visited 189 candidates across those
moves. A separate DOM test recorded zero selector calls and zero class mutations over 100 more moves
on one highlighted card, down from 100 and 500 in happy-dom. These counts measure the preview code
alone. The edit survey measures the full drag through edge creation.
