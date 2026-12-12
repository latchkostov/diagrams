import { refresh } from "./badgeSemantics";
import type { LiveController } from "./controller";
import { flushSync } from "react-dom";
import { registerFrameCapture } from "../canvas/camera/frameCapture";
import { viewportParts } from "../canvas/viewportParts";

const prefix = "node-badge-";

/** Screen-only work may wait off-pane; an image capture needs every current readout synchronously. */
export function watchBadgeViewport(
  layer: HTMLElement | null,
  changed: (query: ReturnType<typeof viewportParts> | null) => void,
  controller?: Pick<LiveController, "subscribe" | "getState" | "currentDiagram">,
  geometry?: {
    getState: () => Parameters<ReturnType<typeof viewportParts>>[0];
    subscribe: (listener: () => void) => () => void;
  },
) {
  const query = viewportParts();
  let mounted = true;
  let activeQuery: typeof query | null = query;
  let visible: ReadonlySet<string> | null = null;
  // NodeBadges renders one keyed direct child per badge. Only off-pane badges need
  // an imperative readout on every publication. React owns the others.
  const badges = new Map<string, HTMLElement>();
  const outside = new Set<HTMLElement>();
  const dirty = new Set<HTMLElement>();
  const track = (child: Node, added: boolean) => {
    if (!(child instanceof HTMLElement) || !child.dataset.testid?.startsWith(prefix)) return;
    const id = child.dataset.testid.slice(prefix.length);
    if (added) {
      badges.set(id, child);
      dirty.add(child);
    } else {
      if (badges.get(id) === child) badges.delete(id);
      outside.delete(child);
      dirty.delete(child);
    }
  };
  for (const child of layer?.children ?? []) track(child, true);

  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.target === layer) {
        for (const child of record.removedNodes) track(child, false);
        for (const child of record.addedNodes) track(child, true);
        continue;
      }
      // Ignore our own meter updates and commits inside visible badges.
      if (
        record.addedNodes.length === 1 &&
        !record.removedNodes.length &&
        record.addedNodes[0] instanceof Element &&
        record.addedNodes[0].hasAttribute("data-badge-semantics-text")
      )
        continue;
      let el = record.target instanceof Element ? record.target : record.target.parentElement;
      while (el && el.parentElement !== layer && !el.hasAttribute("data-badge-semantics-text")) el = el.parentElement;
      if (el instanceof HTMLElement && outside.has(el)) dirty.add(el);
    }
  };
  const mark = (id: string) => {
    const badge = badges.get(id);
    if (badge) dirty.add(badge);
  };
  const flush = (publish: boolean) => {
    if (!mounted || !controller || (!dirty.size && (!publish || !outside.size))) return;
    for (const badge of dirty) {
      if (visible && !visible.has(badge.dataset.testid!.slice(prefix.length))) outside.add(badge);
      else outside.delete(badge);
    }
    const targets = publish && dirty.size ? new Set([...outside, ...dirty]) : publish ? outside : dirty;
    refresh(targets, controller.getState(), visible, controller.currentDiagram, dirty);
    dirty.clear();
  };
  const observer = new MutationObserver((records) => {
    collect(records);
    flush(false);
  });
  const update = (publish: boolean) => {
    if (!mounted || !controller) return;
    // A synchronous capture or publication can precede the observer microtask.
    collect(observer.takeRecords());
    const next = geometry && activeQuery ? activeQuery(geometry.getState()) : null;
    if (visible && next) {
      for (const id of visible) if (!next.has(id)) mark(id);
      for (const id of next) if (!visible.has(id)) mark(id);
    } else if (next !== visible) {
      for (const badge of badges.values()) dirty.add(badge);
    }
    visible = next;
    flush(publish);
  };
  if (layer)
    observer.observe(layer, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "aria-label", "title"],
    });
  const unsubscribe = controller?.subscribe(() => update(true));
  const unsubscribeGeometry = geometry?.subscribe(() => update(false));
  changed(query);
  update(true);
  const viewport = layer?.closest(".react-flow__viewport");
  const unregister = viewport
    ? registerFrameCapture(viewport, () => {
        activeQuery = null;
        flushSync(() => {
          if (mounted) changed(null);
        });
        update(false);
        return () => {
          activeQuery = query;
          if (mounted) {
            changed(query);
            update(false);
          }
        };
      })
    : () => {};
  return () => {
    mounted = false;
    unregister();
    unsubscribe?.();
    unsubscribeGeometry?.();
    observer.disconnect();
  };
}
