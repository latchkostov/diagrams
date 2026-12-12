## Preview a connection as soon as the drag starts

React Flow starts the drag during the mouse or touch move that crosses its
threshold. Its callback supplies the original press. By then the pointer
event for that move has already passed, so the preview could stay at the
source until the next move. Release resolves its own coordinates, which
could let a drop work even when its preview was missing.

The watcher now takes the activating move as it bubbles to the window and
checks the target at those screen coordinates. For touch it matches the
finger that started the drag. It retires the listener after that sample,
on a newer pointer move or when the gesture ends. Later mouse moves keep
reusing the browser hit where safe. Auto-pan and newly loaded dot targets
use the latest position. Click connections keep their existing behavior.

In Chromium, a single mouse or touch move failed to highlight the target
before release. Holding at the scrolling edge also missed the plus button,
and loading the dot resolver under a still pointer missed the dot. All four
cases passed with the change. The direct drags check both saved sides and
one Undo. Existing multi-step drag and Escape checks still pass. The fix
adds no controls and leaves the snap distance and drop rules unchanged.
