import type { InternalNode } from "@xyflow/react";
import type { Box, SnapResult } from "./guides";
import { isBackdrop } from "./useSmartGuides";
import type { FlowNode } from "./types";

// What a drag with smart guides needs beside its session (useSmartGuides.ts): what to line up with, where to snap and
// how the lines are drawn. A download of its own, fetched once the canvas is idle (guidesCode.ts).
export { guideIndex, snapMove } from "./guides";

/** One pass over visible stationary elements, including backdrops and Alt-drag originals. */
export function guideCandidates(
  nodes: Iterable<InternalNode<FlowNode>>,
  view: Box,
  moving: ReadonlyMap<string, unknown>,
  followers: ReadonlyMap<string, unknown>,
  draggingBackdrop = true,
): Box[] {
  const boxes: Box[] = [];
  for (const n of nodes) {
    if (n.hidden || moving.has(n.id) || followers.has(n.id)) continue;
    if (isBackdrop(n.internals.userNode) && !draggingBackdrop) continue;
    const width = n.measured?.width ?? n.width ?? 0;
    const height = n.measured?.height ?? n.height ?? 0;
    const p = n.internals.positionAbsolute;
    if (!width || !height) continue;
    if (p.x > view.x + view.width || p.x + width < view.x || p.y > view.y + view.height || p.y + height < view.y)
      continue;
    boxes.push({ x: p.x, y: p.y, width, height });
  }
  return boxes;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Draws the guides on the overlay, in screen pixels (the flow's pan and zoom applied): one thin path per
 * line or gap, so a change repaints only those paths' bounds, never the whole pane (a full-pane canvas
 * cost 8 ms a move on a 150-node diagram at 4× CPU throttling).
 */
export function drawGuides(layer: SVGSVGElement | null, r: SnapResult | null, transform: [number, number, number]) {
  if (!layer) return;
  const lines = r?.lines ?? [];
  const gaps = r?.gaps ?? [];
  // Nothing drawn and nothing to draw: no work (most moves of a drag away from other nodes).
  if (!lines.length && !gaps.length && layer.dataset.lines === "0" && layer.dataset.gaps === "0") return;
  const counts = { lines: String(lines.length), gaps: String(gaps.length) };
  const axes = [...new Set([...lines, ...gaps].map((g) => g.axis))].sort().join(",");
  if (layer.dataset.lines !== counts.lines) layer.dataset.lines = counts.lines;
  if (layer.dataset.gaps !== counts.gaps) layer.dataset.gaps = counts.gaps;
  if (layer.dataset.axes !== axes) layer.dataset.axes = axes;
  const [tx, ty, k] = transform;
  const sx = (v: number) => Math.round(v * k + tx) + 0.5;
  const sy = (v: number) => Math.round(v * k + ty) + 0.5;
  const OVER = 6;
  const T = 4;
  const ds: string[] = [];
  for (const l of lines)
    ds.push(
      l.axis === "x"
        ? `M${sx(l.at)} ${sy(l.from) - OVER}V${sy(l.to) + OVER}`
        : `M${sx(l.from) - OVER} ${sy(l.at)}H${sx(l.to) + OVER}`,
    );
  // Each equal gap: a line between the two boxes with end ticks, and a small "=" at its middle.
  for (const g of gaps) {
    if (g.axis === "x") {
      const [y, a, b] = [sy(g.at), sx(g.from), sx(g.to)];
      const m = Math.round((a + b) / 2);
      ds.push(`M${a} ${y}H${b}M${a} ${y - T}V${y + T}M${b} ${y - T}V${y + T}M${m - 3} ${y - 6}h6M${m - 3} ${y - 9}h6`);
    } else {
      const [x, a, b] = [sx(g.at), sy(g.from), sy(g.to)];
      const m = Math.round((a + b) / 2);
      ds.push(`M${x} ${a}V${b}M${x - T} ${a}H${x + T}M${x - T} ${b}H${x + T}M${x + 6} ${m - 1}h6M${x + 6} ${m + 2}h6`);
    }
  }
  while (layer.childElementCount < ds.length) layer.appendChild(document.createElementNS(SVG_NS, "path"));
  Array.from(layer.children).forEach((p, i) => {
    const d = ds[i] ?? "";
    if ((p.getAttribute("d") ?? "") !== d) p.setAttribute("d", d);
  });
}
