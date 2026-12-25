import { getViewportForBounds, type InternalNode, type ReactFlowState } from "@xyflow/react";
import { LIVE_BAR_SPACE } from "../../live/layout";
import { TRACE_CARD_FOOTPRINT, TRACE_CARD_TOP } from "../../live/traceCardLayout";
import { selectRoutes, type RouteOptions } from "../edges/useEdgeRoute";
import { fitAvoiding, panClearOf, panIntoView, type FitOptions, type Viewport } from "../geometry/fit";
import { intersects, segmentHitsRect, union, type Rect } from "../geometry/rect";
import { overlayRects } from "../useOverlayFit";
import type { DiagramFlowEdge, FlowNode } from "../types";
import { visibleCanvas, oneHop, innerFrame, FRAME_CARD_SPACE } from "./frameBounds";

// The camera's geometry, as pure reads of React Flow's state and the pane: where a fit, a reveal or a
// centring would put the view. Nothing here moves it (controller.ts does, through its port).

type State = ReactFlowState<FlowNode, DiagramFlowEdge>;

/** Shared node bounds; Live waits for measured sizes, while editor fits may use explicit sizes. */
function nodeRect(n: InternalNode<FlowNode>, measuredOnly = false, includeEmpty = false): Rect | null {
  if (n.hidden) return null;
  const width = n.measured?.width ?? (measuredOnly ? 0 : (n.width ?? 0));
  const height = n.measured?.height ?? (measuredOnly ? 0 : (n.height ?? 0));
  return includeEmpty || (width && height) ? { ...n.internals.positionAbsolute, width, height } : null;
}

function nodeRects(s: State, only?: ReadonlySet<string>, measuredOnly = false, includeEmpty = false): Rect[] {
  const out: Rect[] = [];
  for (const n of s.nodeLookup.values()) {
    if (only && !only.has(n.id)) continue;
    const rect = nodeRect(n, measuredOnly, includeEmpty);
    if (rect) out.push(rect);
  }
  return out;
}

/**
 * Flow-space rects of everything that should stay visible: nodes, groups, routes and labels. With
 * `only`, just those nodes and the routes and labels of the `onlyEdges` (zoom to selection).
 */
function contentRects(
  s: State,
  opts: RouteOptions,
  only?: ReadonlySet<string>,
  onlyEdges: ReadonlySet<string> = new Set(),
): Rect[] {
  const out = nodeRects(s, only);
  for (const [id, r] of selectRoutes(s, opts)) {
    if (only && !onlyEdges.has(id)) continue;
    pushRoute(out, r);
  }
  return out;
}

function pushRoute(
  out: Rect[],
  r: {
    points: readonly { x: number; y: number }[];
    label?: { x: number; y: number; width: number; height: number } | null;
  },
) {
  for (const p of r.points) out.push({ x: p.x - 2, y: p.y - 2, width: 4, height: 4 });
  if (r.label)
    out.push({
      x: r.label.x - r.label.width / 2,
      y: r.label.y - r.label.height / 2,
      width: r.label.width,
      height: r.label.height,
    });
}

/** The fit that keeps content out from under floating chrome (see geometry/fit.ts), or null with no pane. */
export function overlayFitViewport(
  root: HTMLElement,
  s: State,
  routing: RouteOptions,
  o: FitOptions & { only?: ReadonlySet<string>; onlyEdges?: ReadonlySet<string> },
): Viewport | null {
  if (!root.clientWidth || !root.clientHeight) return null;
  const visible = visibleCanvas(root);
  const insets = {
    top: Math.max(o.insets?.top ?? 0, visible.y),
    left: Math.max(o.insets?.left ?? 0, visible.x),
    right: Math.max(o.insets?.right ?? 0, root.clientWidth - visible.x - visible.width),
    bottom: Math.max(o.insets?.bottom ?? 0, root.clientHeight - visible.y - visible.height),
  };
  return fitAvoiding(
    contentRects(s, routing, o.only, o.onlyEdges),
    { width: root.clientWidth, height: root.clientHeight },
    overlayRects(root),
    // Only an editable single selection has a chip extending 36 screen pixels
    // beyond the card. Viewers and whole-diagram fits retain their existing frame.
    { margin: root.querySelector?.('[data-testid^="grow-chip-"]') ? 40 : 32, minZoom: s.minZoom, ...o, insets },
  );
}

/** A readable neighbourhood; a spread-out graph pans to the subject instead of shrinking it. */
export function focusSelectionViewport(
  root: HTMLElement,
  s: State,
  routing: RouteOptions,
  ids?: ReadonlySet<string>,
  framing: "focus" | "selection" = "focus",
): Viewport | null {
  const selected = ids?.size
    ? new Set(ids)
    : new Set([...s.nodeLookup.values()].filter((n) => n.selected && !n.hidden).map((n) => n.id));
  // An edge-only selection focuses its endpoints, just as a pointer selection does.
  if (!ids?.size)
    for (const edge of s.edges)
      if (edge.selected && !edge.hidden) {
        selected.add(edge.source);
        selected.add(edge.target);
      }
  if (!selected.size && root.dataset?.detailHover && s.nodeLookup.has(root.dataset.detailHover))
    selected.add(root.dataset.detailHover);
  if (!selected.size) {
    const first = [...s.nodeLookup.values()].find((n) => n.type === "diagram" && !n.hidden);
    if (first) selected.add(first.id);
  }
  const near = oneHop(s.edges, selected);
  const rects = nodeRects(s, near);
  const routes = selectRoutes(s, routing);
  for (const edge of s.edges) {
    if (!near.has(edge.source) && !near.has(edge.target)) continue;
    const label = routes.get(edge.id)?.label;
    if (label)
      rects.push({
        x: label.x - label.width / 2,
        y: label.y - label.height / 2,
        width: label.width,
        height: label.height,
      });
  }
  const rtl = typeof getComputedStyle === "function" && getComputedStyle(root).direction === "rtl";
  const live = root.closest?.(".is-live");
  const frame = visibleCanvas(root);
  const insets = {
    // Focus clipping includes the card's top decoration. Reserve it in screen
    // pixels too, or a vertically constrained fit hides its own first card.
    top: frame.y + 32 + FRAME_CARD_SPACE.top,
    left: frame.x + (rtl ? 56 : 32),
    right: root.clientWidth - frame.x - frame.width + (rtl ? 32 : 56),
    bottom: root.clientHeight - frame.y - frame.height + (live ? 32 : 72) + FRAME_CARD_SPACE.top,
  };
  const pane = { width: root.clientWidth, height: root.clientHeight };
  const overlays = overlayRects(root);
  const options = { margin: 0, insets, minZoom: s.minZoom, maxZoom: 1.25 };
  const fit = fitAvoiding(rects, pane, overlays, options);
  if (!fit || fit.zoom >= 0.9) return fit;
  const subjects = nodeRects(s, selected);
  // Shift+2 needs every selected card in view. Drop distant neighbours before going below the Focus floor.
  if (framing === "selection") return fitAvoiding(subjects, pane, overlays, { ...options, maxZoom: 0.9 });
  const subject = union(subjects);
  if (!subject) return fit;
  return {
    zoom: 0.9,
    x: (root.clientWidth + insets.left - insets.right) / 2 - (subject.x + subject.width / 2) * 0.9,
    y: (root.clientHeight + insets.top - insets.bottom) / 2 - (subject.y + subject.height / 2) * 0.9,
  };
}

/** Any authored content in the exposed pane: entering Live only fits an empty view. */
export function hasVisibleContent(
  root: HTMLElement,
  s: State,
  routing: RouteOptions = { style: "smoothstep", direction: "LR" },
): boolean {
  const frame = visibleCanvas(root);
  const [x, y, zoom] = s.transform;
  const visible = (r: Rect) =>
    intersects(frame, {
      x: x + r.x * zoom,
      y: y + r.y * zoom,
      width: r.width * zoom,
      height: r.height * zoom,
    });
  if (nodeRects(s).some(visible)) return true;
  const screen = (p: { x: number; y: number }) => ({ x: x + p.x * zoom, y: y + p.y * zoom });
  for (const route of selectRoutes(s, routing).values()) {
    if (route.points.some((p, i) => i > 0 && segmentHitsRect(screen(route.points[i - 1]), screen(p), frame)))
      return true;
    const r = route.label;
    if (r && visible({ x: r.x - r.width / 2, y: r.y - r.height / 2, width: r.width, height: r.height })) return true;
  }
  return false;
}

/** Reveal a narrated subject only when off-screen, keeping the user's zoom (and the phone's readable floor). */
export function followViewport(
  root: HTMLElement,
  s: State,
  focus: readonly string[],
  subject?: string,
  room: { panel?: boolean; card?: boolean } = {},
): Viewport | null {
  if (!root.clientWidth || !root.clientHeight || !focus.length) return null;
  const id = subject && s.nodeLookup.has(subject) ? subject : focus.find((key) => s.nodeLookup.has(key));
  if (!id) return null;
  const card = nodeRects(s, new Set([id]))[0];
  if (!card) return null;
  const phone = (root.ownerDocument?.defaultView?.innerWidth ?? root.clientWidth) < 640;
  const [tx, ty, current] = s.transform;
  const zoom = phone ? Math.max(0.92, current) : current;
  const frame = visibleCanvas(root);
  const right = room.panel || room.card ? Math.min(440, Math.max(0, frame.width - 220)) : 0;
  // DOM bounds used for a wheel pan are quantized independently of Flow's transform.
  // Match frameEdges' screen-coordinate precision so rounding at a visible edge cannot
  // turn a no-op Follow into a full recenter. A genuine crop still reveals the subject.
  const edgePrecision = 0.01;
  if (
    zoom === current &&
    card.x * zoom + tx >= frame.x - edgePrecision &&
    card.y * zoom + ty >= frame.y - edgePrecision &&
    (card.x + card.width) * zoom + tx <= frame.x + frame.width - right + edgePrecision &&
    (card.y + card.height) * zoom + ty <= frame.y + frame.height + edgePrecision
  )
    return null;
  const peers = phone ? union(nodeRects(s, new Set(focus.filter((key) => key !== id)))) : null;
  // A phone cannot hold the narrated pair at its readable floor. Leave the
  // caller's pin a lane beside the subject, without changing the chosen zoom.
  // The lane comes out of the width left beside an open panel or trace card.
  const usable = frame.width - right;
  const width = card.width * zoom;
  const offset = peers
    ? Math.sign(card.x + card.width / 2 - peers.x - peers.width / 2) *
      Math.min(62, Math.max(0, (usable - width) / 2 - 8))
    : 0;
  let x = frame.x + usable / 2 + offset - (card.x + card.width / 2) * zoom;
  // A subject that fits stays wholly inside the usable width; an oversized one stays centred there.
  if (width <= usable) x = Math.min(Math.max(x, frame.x - card.x * zoom), frame.x + usable - width - card.x * zoom);
  return {
    x,
    y: frame.y + frame.height * (phone ? 0.4 : 0.5) - (card.y + card.height / 2) * zoom,
    zoom,
  };
}

export function zoneViewport(root: HTMLElement, s: State, id: string): Viewport | null {
  // Boundaries and zone annotations have their own absolute boxes, not React Flow children.
  const node = s.nodeLookup.get(id);
  const box = node && nodeRect(node);
  if (!box) return null;
  return fitAvoiding([box], { width: root.clientWidth, height: root.clientHeight }, [], {
    margin: 52,
    minZoom: s.minZoom,
    maxZoom: 1.25,
  });
}

/** Screen room kept around a selection brought into view: clear of the title card, controls and minimap edges. */
const VIEW_MARGIN = { top: 72, right: 40, bottom: 56, left: 40 };

/**
 * The one reveal, for keyboard focus, a new selection, a placement, a check's finding and a pane change: the
 * smallest pan (never a zoom) that shows flow-space `want` in the pane, clear of the floating chrome
 * (overlayRects: minimap, controls, live bar, title card). When `want` is too big for the pane (a large
 * boundary), `must` (its name, or the selection without its connections) is what's shown instead, so the part
 * that says what it is never leaves. Null when that is in the pane and uncovered already: what's in view never
 * moves.
 */
export function revealPan(root: HTMLElement, viewport: Viewport, want: Rect, must: Rect = want): Viewport | null {
  const frame = visibleCanvas(root);
  const overlays = overlayRects(root);
  const { x, y, zoom: k } = viewport;
  const cropped = root.dataset?.detailView === "focus" || root.dataset?.detailView === "follow";
  const phone = (root.ownerDocument?.defaultView?.innerWidth ?? root.clientWidth) < 640;
  const inner = innerFrame(frame.width, frame.height, "focus", false, false, phone);
  // Focus/Follow clip a card together with its badge space. A revealed card must
  // clear that complete footprint, or clipping can hide it and drop its focus.
  const decoratedBottom = Math.max(VIEW_MARGIN.bottom, frame.height - inner.y - inner.height + FRAME_CARD_SPACE.bottom);
  const safe = cropped
    ? {
        x: frame.x + inner.x,
        y: frame.y + inner.y + FRAME_CARD_SPACE.top,
        width: inner.width,
        height: Math.max(0, inner.height - FRAME_CARD_SPACE.top - FRAME_CARD_SPACE.bottom),
      }
    : frame;
  // Only a selection larger than the safe frame needs the established centring
  // fallback. Preferred breathing room must yield before card decorations do.
  const bottom = cropped && must.height * k <= safe.height ? decoratedBottom : VIEW_MARGIN.bottom;
  const view = {
    x: frame.x + VIEW_MARGIN.left,
    y: frame.y + VIEW_MARGIN.top,
    width: Math.max(0, frame.width - VIEW_MARGIN.left - VIEW_MARGIN.right),
    height: Math.max(0, frame.height - VIEW_MARGIN.top - bottom),
  };
  if (cropped && must.width * k > view.width && must.width * k <= safe.width) {
    view.x = safe.x;
    view.width = safe.width;
  }
  if (cropped && must.height * k > view.height && must.height * k <= safe.height) {
    view.y = safe.y;
    view.height = safe.height;
  }
  const target = want.width * k <= view.width && want.height * k <= view.height ? want : must;
  const onScreen = (v: Viewport): Rect => ({
    x: target.x * k + v.x,
    y: target.y * k + v.y,
    width: target.width * k,
    height: target.height * k,
  });
  const now = onScreen(viewport);
  const inPane =
    now.x >= safe.x &&
    now.y >= safe.y &&
    now.x + now.width <= safe.x + safe.width &&
    now.y + now.height <= safe.y + safe.height;
  if (inPane && !overlays.some((o) => intersects(now, o))) return null;
  // Cut off by the pane's edge: into the view first. Then off the chrome.
  const v = (inPane ? null : panIntoView(want, must, viewport, view)) ?? viewport;
  // Overlay avoidance uses the same exposed frame; it must not move a revealed
  // card back behind a sibling dock or the phone's bottom sheet.
  const screen = onScreen(v);
  const d = panClearOf(
    { ...screen, x: screen.x - safe.x, y: screen.y - safe.y },
    overlays.map((r) => ({ ...r, x: r.x - safe.x, y: r.y - safe.y })),
    safe,
  );
  const next = { x: v.x + d.dx, y: v.y + d.dy, zoom: k };
  return Math.abs(next.x - x) >= 1 || Math.abs(next.y - y) >= 1 ? next : null;
}

/**
 * The selection's flow-space boxes: `core` (selected nodes and connections; `roomBelow` screen px under each
 * node at `zoom`, for a label editor) and `want` (with `withEdges`, also the connections attached to selected
 * nodes). Null when nothing visible is selected.
 */
export function selectionBoxes(
  s: State,
  routing: RouteOptions,
  o: { withEdges: boolean; roomBelow: number; zoom: number; target?: { kind: "node" | "edge"; id: string } },
): { core: Rect; want: Rect } | null {
  const selected = (kind: "node" | "edge", id: string, flag: boolean | undefined) =>
    o.target ? o.target.kind === kind && o.target.id === id : !!flag;
  const k = o.zoom;
  // What hangs below, in flow px: screen px up to 100% zoom, growing with the zoom above it.
  const below = (o.roomBelow * Math.max(1, k)) / k;
  const must: Rect[] = [];
  const around: Rect[] = [];
  const selectedNodes = new Set<string>();
  for (const n of s.nodeLookup.values()) {
    if (!selected("node", n.id, n.selected) || n.hidden) continue;
    // A just-added annotation isn't measured yet, but it has its size (a node waits for the measure).
    const w = n.measured?.width ?? n.width ?? 0;
    const h = n.measured?.height ?? n.height ?? 0;
    if (!w || !h) continue;
    selectedNodes.add(n.id);
    must.push({ x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y, width: w, height: h + below });
  }
  const hasEdges = s.edges.some(
    (e) =>
      selected("edge", e.id, e.selected) ||
      (o.withEdges && (selectedNodes.has(e.source) || selectedNodes.has(e.target))),
  );
  if (hasEdges) {
    const routes = selectRoutes(s, routing);
    for (const e of s.edges) {
      const attached = o.withEdges && (selectedNodes.has(e.source) || selectedNodes.has(e.target));
      const picked = selected("edge", e.id, e.selected);
      if (!picked && !attached) continue;
      const r = routes.get(e.id);
      if (r) pushRoute(picked ? must : around, r);
    }
  }
  const core = union(must);
  const want = union([...must, ...around]);
  return core && want ? { core, want } : null;
}

/** The flow-space boxes of these nodes (a check's finding), measured and visible. */
export function nodeBoxes(s: State, ids: readonly string[]): Rect | null {
  return union(
    ids
      .map((id) => s.nodeLookup.get(id))
      .filter((n) => !!n && !n.hidden && n.measured?.width)
      .map((n) => ({
        x: n!.internals.positionAbsolute.x,
        y: n!.internals.positionAbsolute.y,
        width: n!.measured!.width!,
        height: n!.measured!.height ?? 0,
      })),
  );
}

/**
 * A focused node: its card, and what has to show when the whole can't (a boundary's name, else the card's
 * top-left corner).
 */
export function focusBoxes(
  root: HTMLElement,
  s: State,
  id: string,
  target: HTMLElement,
  viewport: Viewport,
): { card: Rect; must: Rect } | null {
  const n = s.nodeLookup.get(id);
  if (!n) return null;
  const width = n.measured?.width ?? n.width ?? 0;
  const height = n.measured?.height ?? n.height ?? 0;
  if (!width || !height) return null;
  const card = { x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y, width, height };
  const { x: tx, y: ty, zoom: k } = viewport;
  const pane = root.getBoundingClientRect();
  const label = target.querySelector('[data-testid^="group-label-"]')?.getBoundingClientRect();
  const must = label
    ? {
        x: (label.left - pane.left - tx) / k,
        y: (label.top - pane.top - ty) / k,
        width: label.width / k,
        height: label.height / k,
      }
    : { ...card, width: Math.min(width, 240), height: Math.min(height, 48) };
  return { card, must };
}

/** The diagram's centre brought back into the pane (keeping the zoom), when it's within 40 px of its edge. */
export function centerViewport(root: HTMLElement, s: State, viewport: Viewport): Viewport | null {
  const bounds = union(nodeRects(s, undefined, false, true));
  const pane = root.getBoundingClientRect();
  if (!bounds) return null;
  const { x, y, zoom } = viewport;
  const fx = bounds.x + bounds.width / 2;
  const fy = bounds.y + bounds.height / 2;
  const cx = fx * zoom + x;
  const cy = fy * zoom + y;
  if (cx >= 40 && cx <= pane.width - 40 && cy >= 40 && cy <= pane.height - 40) return null;
  return { x: pane.width / 2 - fx * zoom, y: pane.height / 2 - fy * zoom, zoom };
}

/** `zoom` about the pane's centre (Shift+0), as React Flow's zoomTo would. */
export function zoomAboutCentre(root: HTMLElement, viewport: Viewport, zoom: number): Viewport {
  const cx = root.clientWidth / 2;
  const cy = root.clientHeight / 2;
  const f = zoom / viewport.zoom;
  return { x: cx - (cx - viewport.x) * f, y: cy - (cy - viewport.y) * f, zoom };
}

/** A node, or a place, centred at a readable zoom (at least 90%), as the command palette's go-to. */
export function goToViewport(
  root: HTMLElement,
  s: State,
  viewport: Viewport,
  id: string | { x: number; y: number },
): Viewport | null {
  const zoom = Math.max(viewport.zoom, 0.9);
  const centred = (x: number, y: number) => ({
    x: root.clientWidth / 2 - x * zoom,
    y: root.clientHeight / 2 - y * zoom,
    zoom,
  });
  if (typeof id !== "string") return centred(id.x, id.y);
  const n = s.nodeLookup.get(id);
  if (!n) return null;
  const width = n.measured?.width ?? n.width ?? 180;
  const height = n.measured?.height ?? n.height ?? 64;
  return centred(n.internals.positionAbsolute.x + width / 2, n.internals.positionAbsolute.y + height / 2);
}

// ---------------------------------------------------------------- Live view

type Insets = { top: number; right: number; bottom: number; left: number };

/** Live fits clear the status strip and retain transport space until it moves outside the canvas. */
export const LIVE_FIT = { insets: { top: 32, right: 32, bottom: 24 + LIVE_BAR_SPACE, left: 32 }, maxZoom: 1.25 };
/** A note's close-up: room for the note callout below its focus. */
export const NOTE_FIT = { insets: { top: 170, right: 80, bottom: 230, left: 80 }, maxZoom: 1 };
/** The right edge Live keeps clear: the side panel's column, else the trace card's. */
const PANEL_RIGHT = 440;
const CARD_RIGHT = 400;

/**
 * React Flow's fitView({ nodes, padding, maxZoom }): the measured, visible nodes (`only`: these) centred in the
 * pane inside px paddings, through React Flow's own getViewportForBounds. Null when none is measured.
 */
export function fitNodesViewport(s: State, only: ReadonlySet<string> | null, insets: Insets, maxZoom: number) {
  const rects = nodeRects(s, only ?? undefined, true);
  const root = s.domNode;
  const pane = root?.getBoundingClientRect();
  if (root && pane) {
    const [tx, ty, zoom] = s.transform;
    const ids = only
      ? new Set(
          s.edges
            .filter((edge) => only.has(edge.source) && only.has(edge.target))
            .map((edge) => `edge-label-${edge.id}`),
        )
      : null;
    for (const label of root.querySelectorAll<HTMLElement>('[data-testid^="edge-label-"]')) {
      if (ids && !ids.has(label.dataset.testid!)) continue;
      const box = label.getBoundingClientRect();
      if (box.width && box.height)
        rects.push({
          x: (box.left - pane.left - tx) / zoom,
          y: (box.top - pane.top - ty) / zoom,
          width: box.width / zoom,
          height: box.height / zoom,
        });
    }
  }
  const bounds = union(rects);
  if (!bounds || !Number.isFinite(bounds.x) || !s.width || !s.height) return null;
  const px = (v: number) => `${v}px` as const;
  const padding = { top: px(insets.top), right: px(insets.right), bottom: px(insets.bottom), left: px(insets.left) };
  return getViewportForBounds(bounds, s.width, s.height, s.minZoom, maxZoom, padding);
}

/**
 * A fit of every node that leaves the trace card's footprint (its first rows, top right) clear: beside it, below
 * it, or untouched when nothing sits there anyway (see geometry/fit.ts). Null when there's nothing to fit.
 */
function fitBesideCard(s: State, items: Rect[], insets: Insets): Viewport | null {
  const pane = s.domNode?.getBoundingClientRect();
  const el = s.domNode?.querySelector<HTMLElement>('[data-testid="trace-card"]')?.getBoundingClientRect();
  const width = el?.width || 352;
  const x = el && pane ? el.left - pane.left : s.width - 16 - width;
  return fitAvoiding(
    items,
    { width: s.width, height: s.height },
    [{ x, y: TRACE_CARD_TOP, width, height: TRACE_CARD_FOOTPRINT }],
    { margin: 0, gap: 16, maxZoom: LIVE_FIT.maxZoom, insets },
  );
}

/**
 * Live's whole diagram in view. With the trace card open (and no side panel) it keeps clear of the card's footprint
 * only: a wide diagram moves down a little instead of shrinking to the left of a full-height column, so tracing
 * costs no zoom. With the side panel open, it fits into what the panel leaves.
 */
export function liveFitViewport(
  s: State,
  room: { panel: boolean; card: boolean },
  routing: RouteOptions = { style: "smoothstep", direction: "LR" },
): Viewport | null {
  const status = s.domNode?.querySelector<HTMLElement>('[data-testid="trouble-callout"]');
  const statusRect = status?.getBoundingClientRect();
  const paneTop = s.domNode?.getBoundingClientRect().top ?? 0;
  // Until step 6 docks the strip, a wrapped floating callout can be taller than 60px.
  const visible = s.domNode?.clientWidth ? visibleCanvas(s.domNode) : null;
  const transport = s.domNode?.ownerDocument?.querySelector('[data-testid="live-controls"]')?.getBoundingClientRect();
  const paneBottom = paneTop + s.height;
  const transportSpace = transport
    ? Math.max(0, paneBottom - Math.max(paneTop, transport.top))
    : s.domNode?.ownerDocument
      ? 0
      : LIVE_BAR_SPACE;
  const insets = {
    ...LIVE_FIT.insets,
    top: statusRect?.height ? Math.max(60, statusRect.bottom - paneTop + 16) : 32,
    bottom: 24 + Math.max(transportSpace, visible ? s.height - visible.y - visible.height : 0),
  };
  const items = s.edges.some((e) => e.data?.waypoints?.length) ? contentRects(s, routing) : null;
  if (room.card && !room.panel) {
    const beside = fitBesideCard(s, items ?? nodeRects(s, undefined, true), insets);
    if (beside) return beside;
  }
  const right = room.panel ? PANEL_RIGHT : room.card ? CARD_RIGHT : LIVE_FIT.insets.right;
  if (items) {
    return fitAvoiding(items, { width: s.width, height: s.height }, [], {
      margin: 0,
      maxZoom: LIVE_FIT.maxZoom,
      insets: { ...insets, right },
    });
  }
  return fitNodesViewport(s, null, { ...insets, right }, LIVE_FIT.maxZoom);
}

/** A note's focus in view, clear of the side panel or the trace card's column. */
export function noteFitViewport(
  s: State,
  focus: readonly string[],
  room: { panel: boolean; card: boolean },
): Viewport | null {
  const right = room.panel ? PANEL_RIGHT : room.card ? CARD_RIGHT : NOTE_FIT.insets.right;
  return fitNodesViewport(s, new Set(focus), { ...NOTE_FIT.insets, right }, NOTE_FIT.maxZoom);
}
