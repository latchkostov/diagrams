import { flushSync } from "react-dom";

/** What steps aside for a picture and comes back after it. Pictures can overlap: the last one puts it all back. */
interface Aside {
  surfaces: Map<() => () => void, (() => void) | undefined>;
  depth: number;
}
/** Camera detail is temporary screen geometry. Image capture reads the complete authored drawing. */
type Capture = Aside & { zoom?: string };
const aside = (): Aside => ({ surfaces: new Map(), depth: 0 });
const captures = new WeakMap<Element, Capture>();
/** What Live shows on the diagram, for a picture of the diagram alone. The run goes on meanwhile. */
const liveMarks = new WeakMap<Element, Aside>();
function of<T extends Aside>(all: WeakMap<Element, T>, viewport: Element): T {
  let own = all.get(viewport);
  if (!own) all.set(viewport, (own = aside() as T));
  return own;
}
const styleOf = (viewport: Element) => (viewport as Partial<HTMLElement>).style;

function register(own: Aside, suspend: () => () => void) {
  own.surfaces.set(suspend, own.depth ? suspend() : undefined);
  return () => {
    own.surfaces.get(suspend)?.();
    own.surfaces.delete(suspend);
  };
}

function suspendAll(own: Aside, before?: () => void, after?: () => void): () => void {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (--own.depth) return;
    after?.();
    for (const [suspend, resume] of own.surfaces) {
      resume?.();
      own.surfaces.set(suspend, undefined);
    }
  };
  if (!own.depth++)
    try {
      before?.();
      // Capture starts outside React. Flush existing surfaces here; one registering later
      // can be in a mounting effect and must leave its updates to that React commit.
      flushSync(() => {
        for (const suspend of own.surfaces.keys()) own.surfaces.set(suspend, suspend());
      });
    } catch (error) {
      // Nobody gets the release: what has stepped aside comes back now.
      release();
      throw error;
    }
  return release;
}

export const registerFrameCapture = (viewport: Element, suspend: () => () => void) =>
  register(of(captures, viewport), suspend);

/** `takeOff` takes Live's marks off the diagram, and returns what puts them back. */
export const registerLiveMarks = (viewport: Element, takeOff: () => () => void) =>
  register(of(liveMarks, viewport), takeOff);

export const takeOffLiveMarks = (viewport: Element): (() => void) => suspendAll(of(liveMarks, viewport));

/**
 * Capture replaces the viewport transform with scale(1), so the identity ink that counter-scales with
 * `--rf-zoom-exact` must use that scale too. This module is part of the export path itself, so the
 * natural size never waits for, or depends on, a lazily loaded canvas surface.
 */
export function suspendFrameCapture(viewport: Element): () => void {
  const capture = of(captures, viewport);
  const style = styleOf(viewport);
  const flow = typeof viewport.closest === "function" ? viewport.closest(".react-flow") : null;
  return suspendAll(
    capture,
    () => {
      // Marked on the flow container (outside the cloned viewport) so canvas :hover styles never enter exports.
      flow?.setAttribute("data-frame-capture", "");
      if (!style) return;
      capture.zoom = style.getPropertyValue("--rf-zoom-exact");
      style.setProperty("--rf-zoom-exact", "1");
    },
    () => {
      flow?.removeAttribute("data-frame-capture");
      if (!style) return;
      if (capture.zoom) style.setProperty("--rf-zoom-exact", capture.zoom);
      else style.removeProperty("--rf-zoom-exact");
    },
  );
}
