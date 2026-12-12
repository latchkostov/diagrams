/** A held pan or card drag keeps a stable target: Chrome need not hit-test every SVG path on each move. */
export function captureCanvasPointer(event: PointerEvent, editGestures: boolean, spaceHeld: boolean) {
  const target = event.target;
  if (event.pointerType !== "mouse" || event.button > 1 || !(target instanceof Element)) return;
  // React Flow marks draggable node wrappers nopan, but controls inside them keep their own gestures.
  if (
    !target.closest(".react-flow__pane, .react-flow__viewport") ||
    target.closest("button,input,textarea,a,[contenteditable],.nopan:not(.react-flow__node)")
  )
    return;
  const card = target.closest(".dn");
  // A plain primary press in edit mode can also start a selection box or a connection.
  if (event.button === 0 && editGestures && !spaceHeld && (!card || target.closest(".nodrag"))) return;
  try {
    // A card's caption/icon can be replaced when its lazy low-zoom renderer arrives mid-gesture.
    // Its body stays mounted and owns the same click/double-click handlers.
    (card ?? target).setPointerCapture(event.pointerId);
  } catch {
    // A synthetic event (or a pointer cancelled before this handler) has no active pointer to capture.
  }
}
