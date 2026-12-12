// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { watchBadgeViewport } from "./badgeViewport";
import { Decorator, loadChipInk } from "./decorations";
import type { LiveController } from "./controller";
import type { SimSnapshot } from "../sim/types";

function scene(size: number) {
  const root = document.createElement("div");
  const layer = document.createElement("div");
  layer.className = "lv-badges";
  const nodes = Array.from({ length: size }, (_, i) => ({
    id: String(i),
    measured: { width: 100, height: 72 },
    internals: { positionAbsolute: { x: i * 200, y: 0 } },
  }));
  for (const { id } of nodes) {
    const badge = document.createElement("div");
    badge.dataset.testid = "node-badge-" + id;
    layer.append(badge);
    const wrapper = document.createElement("div");
    wrapper.className = "react-flow__node-diagram";
    wrapper.dataset.id = id;
    root.append(wrapper);
  }
  root.append(layer);
  const snapshot = {
    time: 1,
    nodes: Object.fromEntries(
      nodes.map(({ id }) => [id, { id, status: "up", role: "processor", processed: 1, throughput: 1 }]),
    ),
    edges: {},
  } as unknown as SimSnapshot;
  return { root, layer, nodes, snapshot };
}

it("does not rescan a stable 500-node canvas on Live publications or unrelated DOM changes", async () => {
  const { root, layer, nodes, snapshot } = scene(500);
  let publish = () => {};
  const controller = {
    getState: () => ({ snapshot }),
    currentDiagram: { nodes: [] },
    subscribe: (run: () => void) => {
      publish = run;
      return () => {};
    },
  } as unknown as LiveController;
  const geometry = {
    nodes,
    nodeLookup: new Map(nodes.map((node) => [node.id, node])),
    width: 100000,
    height: 800,
    transform: [0, 0, 1],
  };
  const dispose = watchBadgeViewport(layer, () => {}, controller, {
    getState: () =>
      geometry as unknown as ReturnType<NonNullable<Parameters<typeof watchBadgeViewport>[3]>["getState"]>,
    subscribe: () => () => {},
  });
  const scans = vi.spyOn(HTMLElement.prototype, "querySelectorAll");
  const reads = vi.spyOn(HTMLElement.prototype, "querySelector");
  try {
    for (let i = 0; i < 8; i++) publish();
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        resolve();
      });
      observer.observe(root.firstElementChild!, { attributes: true });
      root.firstElementChild!.classList.add("selected");
    });
    expect.soft(scans).toHaveBeenCalledTimes(0);
    expect.soft(reads).toHaveBeenCalledTimes(0);
    expect(layer.children).toHaveLength(500);
  } finally {
    reads.mockRestore();
    scans.mockRestore();
    dispose();
  }
});

it("decorates replacements, nested edges and changed wrappers in the very next apply", async () => {
  await loadChipInk();
  const { root, snapshot } = scene(2);
  root.setAttribute("data-low-zoom", "mid");
  const decorator = new Decorator(root);
  const apply = () => decorator.apply({ snapshot, health: snapshot, spotlight: null });
  apply();
  const original = root.firstElementChild!;
  const subtree = document.createElement("div");
  subtree.innerHTML = `<div class="react-flow__node-diagram" data-id="0"></div>
    <svg><g class="react-flow__edge" data-id="e"><path data-chip-members='["e"]'/></g></svg>
    <div class="grp" data-caption-root="zone"></div>
    <span class="chip-trouble" data-testid="zone-trouble-zone">stale</span>`;
  original.replaceWith(subtree);
  snapshot.nodes["0"].status = "down";
  snapshot.faults = [
    { kind: "boundary", boundary: "zone", down: true },
    { kind: "link", edge: "e", cut: true },
  ];
  const replacement = subtree.firstElementChild!;
  apply();
  expect(decorator.stats.elements).toBe(3);
  expect(original.getAttribute("data-live-status")).toBe("up");
  expect(replacement.getAttribute("data-live-status")).toBe("down");
  expect(subtree.querySelector("path")!.getAttribute("data-live-rate")).toBe("0");
  expect(subtree.lastElementChild!.textContent).toBe("");
  root.removeAttribute("data-low-zoom");
  apply();
  expect(subtree.querySelector("path")!.hasAttribute("data-live-rate")).toBe(false);
  expect(subtree.querySelector("g")!.getAttribute("data-live-cut")).toBe("1");
  expect(subtree.querySelector(".grp")!.getAttribute("data-live-status")).toBe("down");
  replacement.className = "placeholder";
  apply();
  expect(decorator.stats.elements).toBe(2);
  replacement.className = "react-flow__node-diagram";
  replacement.setAttribute("data-id", "1");
  apply();
  expect(replacement.getAttribute("data-live-status")).toBe("up");
  subtree.remove();
  apply();
  expect(decorator.stats.elements).toBe(1);
  decorator.clear();
  root.append(subtree);
  apply();
  expect(decorator.stats.elements).toBe(3);
  decorator.clear();
});

it("reuses decoration membership during eight publications on a stable 500-node canvas", async () => {
  await loadChipInk();
  const { root, snapshot } = scene(500);
  root.setAttribute("data-low-zoom", "mid");
  const decorator = new Decorator(root);
  const apply = () => decorator.apply({ snapshot, health: snapshot, spotlight: null });
  apply();
  const scans = vi.spyOn(root, "querySelectorAll");
  try {
    for (let i = 0; i < 8; i++) apply();
    expect(scans).toHaveBeenCalledTimes(0);
    expect(decorator.stats.elements).toBe(500);
  } finally {
    scans.mockRestore();
    decorator.clear();
  }
});
