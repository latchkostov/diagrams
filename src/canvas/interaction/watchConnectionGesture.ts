import type { InteractionController } from "./controller";
import type { GesturePreview } from "./types";
import type { Point } from "../geometry/rect";
import { onDots } from "./connectDots";

type GestureApi = Pick<InteractionController, "updateGesture" | "endGesture" | "subscribe" | "gesture">;

/** React Flow's store, as far as a held gesture needs it: whether the viewport moved. */
export interface ViewportSource {
  subscribe(listener: (state: { transform: unknown }, previous: { transform: unknown }) => void): () => void;
}

/**
 * The viewport moving under a still pointer (auto-pan at the canvas edge, a zoom) moves what's under it: the preview
 * is resolved again from the pointer's last screen position, so its feedback and its commit stay where the pointer is.
 */
export function onViewportMove(viewport: ViewportSource, run: () => void) {
  return viewport.subscribe((state, previous) => {
    if (state.transform !== previous.transform) run();
  });
}

/** React Flow owns its connection capture. Observe its pointer in the same adapter as our captured drags. */
export function watchConnectionGesture(
  controller: GestureApi,
  seq: number,
  move: (at: Point, hit?: Element) => GesturePreview,
  clean: () => void,
  viewport?: ViewportSource,
  start?: MouseEvent | TouchEvent,
) {
  const press = start && "touches" in start ? start.touches[0] : start;
  let last = press && { x: press.clientX, y: press.clientY };
  const touchId = press && "identifier" in press ? press.identifier : undefined;
  const again = () => {
    // A queued notification can outlive the gesture. Even move alone writes the target marks.
    if (last && controller.gesture?.seq === seq) controller.updateGesture(seq, move(last));
  };

  // XYHandle starts at document bubble with the original press, after the activating pointermove.
  // Catch that same mouse/touch move at window bubble. Click-connect has no activating move.
  let stopFirst: (() => void) | undefined;
  const view = document.defaultView;
  if (view && press && (start?.type === "mousedown" || start?.type === "touchstart")) {
    const type = start.type === "mousedown" ? "mousemove" : "touchmove";
    const first = (e: MouseEvent | TouchEvent) => {
      const point = "changedTouches" in e ? [...e.changedTouches].find((t) => t.identifier === touchId) : e;
      if (!point) return;
      stopFirst?.();
      last = { x: point.clientX, y: point.clientY };
      again();
    };
    view.addEventListener(type, first, { passive: true });
    stopFirst = () => {
      view.removeEventListener(type, first);
      stopFirst = undefined;
    };
  }
  const pointer = (e: PointerEvent) => {
    stopFirst?.();
    last = { x: e.clientX, y: e.clientY };
    // An uncaptured mouse move already carries the browser's hit. Captured pointers (including touch),
    // viewport updates and late dots need a fresh hit test at the current screen coordinates.
    const hit =
      e.isTrusted &&
      e.pointerType === "mouse" &&
      e.target instanceof Element &&
      e.target.isConnected &&
      !e.target.hasPointerCapture(e.pointerId)
        ? e.target
        : undefined;
    controller.updateGesture(seq, move(last, hit));
  };
  document.addEventListener("pointermove", pointer, true);
  const cancel = (e: TouchEvent | PointerEvent) => {
    if (
      "changedTouches" in e
        ? [...e.changedTouches].some((touch) => touch.identifier === touchId)
        : touchId === undefined && e.isPrimary
    )
      controller.endGesture(seq, "cancel");
  };
  document.addEventListener("touchcancel", cancel, true);
  document.addEventListener("pointercancel", cancel, true);
  const panned = viewport ? onViewportMove(viewport, again) : null;
  // The dots arriving mid-gesture (connectDots.ts): the preview is resolved again where the pointer is.
  const dotted = onDots(again);
  const unsubscribe = controller.subscribe(() => {
    if (controller.gesture?.seq === seq) return;
    stopFirst?.();
    document.removeEventListener("pointermove", pointer, true);
    document.removeEventListener("touchcancel", cancel, true);
    document.removeEventListener("pointercancel", cancel, true);
    panned?.();
    dotted();
    unsubscribe();
    clean();
  });
}
