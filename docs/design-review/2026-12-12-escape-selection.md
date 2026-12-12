## Finish clearing a selection before the next click

React Flow handles Escape on the focused item. It can select a previously
unselected node, so the canvas must finish clearing after that handler runs.
A timer used to do this even when a new click had already selected a child
boundary. Keyboard focus stayed on the child while its Inspector disappeared.

The editor now finishes the clear as the same keypress bubbles to the window.
If another handler stops that event, the next pointer press or keydown
finishes the clear before handling new input. A timer covers the case where
no more input arrives. Unmounting the shortcut handler also cancels its
pending timer. Presentation and keyboard focus keep their
existing Escape handlers. No new control or shortcut is needed.

In Chromium with the clock paused, clicking a child immediately after
Escape selected it. Advancing the clock then cleared it on the old build.
The child now stays selected and the Inspector shows its parent. The
separate drag test still checks nested positions and membership through
Undo and Redo. This isolates a timing problem without changing history.
