import { onCanvasItem } from "./canvasKeyTarget";

/** In window capture, visit a node's caption links before handing Tab back to canvas navigation. */
export function handleCanvasTab(
  e: KeyboardEvent,
  id: "select-next" | "select-prev",
  opts: {
    enabled: boolean;
    live?: boolean;
    onNavigate?: (step: "next" | "prev", from: Element) => boolean;
  },
) {
  const { enabled, live, onNavigate } = opts;
  const target = e.target;
  if ((!enabled && !live) || !onNavigate || !(target instanceof Element) || !onCanvasItem(target)) return;

  const node = target.closest<HTMLElement>(".react-flow__node");
  const links = Array.from(node?.querySelectorAll<HTMLAnchorElement>("[data-caption-root] a[href]") ?? []);
  const current = links.findIndex((link) => link === target);
  const backwards = id === "select-prev";
  // A non-link target has index -1. Tab enters the first link, Shift+Tab leaves the node.
  const next = backwards ? (current === 0 ? node : links[current - 1]) : links[current + 1];

  // At either end of the canvas, let the browser move focus out.
  if (!next && !onNavigate(backwards ? "prev" : "next", target)) return;
  e.preventDefault();
  e.stopPropagation();
  next?.focus();
}
