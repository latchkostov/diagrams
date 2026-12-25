/**
 * Whether the pointer came to a toast, or the toast came to the pointer: one that shows where somebody just clicked (a
 * menu item over the bottom of the page) isn't being read, and must not keep the answer to that click waiting.
 */
export const pointer = {
  at: undefined as { x: number; y: number } | undefined,
  moved: true,
  isAt: (e: { clientX: number; clientY: number }) => pointer.at?.x === e.clientX && pointer.at.y === e.clientY,
  /** Browsers also send a move without one, when what's under a resting pointer changes. */
  track(e: PointerEvent) {
    pointer.moved = !pointer.isAt(e);
    pointer.at = { x: e.clientX, y: e.clientY };
  },
};
// A tap comes without a move. Not in Node, where tests and tools load this file.
for (const type of ["pointermove", "pointerdown"] as const) globalThis.addEventListener?.(type, pointer.track, true);
