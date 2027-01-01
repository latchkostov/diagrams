// Toasts share the bottom centre of the canvas pane (`data-toast-area`) with its bars (the first-run
// hint, the live bar, the minimap): a toast stacks above any of them it would cover, never on top. Bars
// opt in with `data-toast-avoid`.

const GAP = 10;
/** The toast's resting distance from the bottom of the window (matches `.ix-toast`). */
export const TOAST_BOTTOM = 24;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The bottom offset that keeps `toast` (its horizontal extent, and its height) clear of every bar below it. */
export function toastBottom(
  toast: Pick<Box, "left" | "right"> & { height: number },
  bars: readonly Box[],
  viewportHeight: number,
): number {
  let bottom = TOAST_BOTTOM;
  // From the lowest up: one that stands on others can be in the way only once those have raised the toast.
  for (const b of [...bars].sort((a, b) => b.bottom - a.bottom)) {
    if (b.right <= toast.left || b.left >= toast.right) continue;
    // A bar above the bottom band matters only where the toast would reach it.
    if (b.bottom < viewportHeight - 200 && b.bottom + GAP <= viewportHeight - bottom - toast.height) continue;
    bottom = Math.max(bottom, viewportHeight - b.top + GAP);
  }
  return Math.round(bottom);
}

/** Measures the bars on screen now. */
export function avoidedBars(doc: Document = document): Box[] {
  return [...doc.querySelectorAll<HTMLElement>("[data-toast-avoid]")]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
}
