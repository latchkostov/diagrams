// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { connectionMarks, connectionPreview, onDots, requestDots } from "./connectDots";

function mount(wrap: Element, id: string) {
  const node = document.createElement("div");
  node.className = "react-flow__node";
  node.dataset.id = id;
  wrap.append(node);
  return node;
}

it("does no DOM searches or class writes while moving over the same target", () => {
  const wrap = document.createElement("div");
  const node = mount(wrap, "a");
  const marks = connectionMarks(wrap);
  marks.show({ kind: "node", id: "a", side: "top" });
  expect(node.classList.contains("has-connect-port")).toBe(true);
  const search = vi.spyOn(wrap, "querySelector");
  const observer = new MutationObserver(() => {});
  observer.observe(wrap, { subtree: true, attributes: true, attributeFilter: ["class"] });
  for (let i = 0; i < 100; i++) marks.show({ kind: "node", id: "a", side: i % 2 ? "top" : "left" });
  const writes = observer.takeRecords().length;
  observer.disconnect();
  expect({ searches: search.mock.calls.length, writes }).toEqual({ searches: 0, writes: 0 });
  marks.show({ kind: "node", id: "a" });
  expect(node.classList.contains("has-connect-port")).toBe(false);
  expect(node.classList.contains("is-connect-target")).toBe(true);
  marks.show({ kind: "source" });
  expect(node.className).toBe("react-flow__node");
  expect(wrap.classList.contains("is-connect-invalid")).toBe(true);
  marks.show({ kind: "canvas" });
  expect(wrap.className).toBe("is-connecting");
  marks.clear();
  expect(wrap.className).toBe("");
});

it("repairs marks after mount, a class reset, replacement, and target changes", () => {
  const wrap = document.createElement("div");
  const marks = connectionMarks(wrap);
  const show = () => marks.show({ kind: "node", id: "a", side: "left" });
  show();
  const original = mount(wrap, "a");
  show();
  expect(original.classList.contains("is-connect-target")).toBe(true);
  original.className = "react-flow__node";
  wrap.className = "";
  show();
  expect(original.classList.contains("has-connect-port")).toBe(true);
  expect(wrap.className).toBe("is-connecting");
  original.remove();
  const replacement = mount(wrap, "a");
  show();
  expect(original.className).toBe("react-flow__node");
  expect(replacement.classList.contains("has-connect-port")).toBe(true);
  const other = mount(wrap, "b");
  marks.show({ kind: "node", id: "b" });
  expect(replacement.className).toBe("react-flow__node");
  expect(other.classList.contains("is-connect-target")).toBe(true);
  marks.clear();
  expect(other.className).toBe("react-flow__node");
  expect(wrap.className).toBe("");
});

it("uses the mouse hit immediately and tests the screen again after the viewport moves", async () => {
  const wrap = document.createElement("div");
  wrap.className = "react-flow";
  const target = mount(wrap, "a");
  target.classList.add("react-flow__node-diagram");
  const testPoint = vi.spyOn(document, "elementFromPoint").mockReturnValue(wrap);
  const preview = connectionPreview(
    wrap,
    "source",
    { getZoom: () => 1, screenToFlowPosition: (p) => p },
    () => ({ nodes: [], nodeLookup: new Map() }),
    () => undefined,
  );
  const point = { x: 120, y: 80 };
  try {
    expect(preview.at(point, target).target).toEqual({ kind: "node", id: "a" });
    await new Promise<void>((resolve) => {
      onDots(resolve);
      requestDots();
    });
    expect(preview.at(point, target).target).toEqual({ kind: "node", id: "a" });
    expect(testPoint).not.toHaveBeenCalled();
    expect(preview.at(point).target).toEqual({ kind: "canvas" });
    expect(testPoint).toHaveBeenCalledExactlyOnceWith(120, 80);
    expect(target.classList.contains("is-connect-target")).toBe(false);
  } finally {
    preview.clear();
    testPoint.mockRestore();
  }
});
