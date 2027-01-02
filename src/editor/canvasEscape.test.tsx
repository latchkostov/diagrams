// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { nestedBoundariesFixture } from "../lab/nestedBoundariesFixture";
import { editorHarness } from "../test/editorHarness";
import { useCanvasShortcuts } from "./useCanvasShortcuts";

it.each([
  { name: "a selected node", initial: ["child", "grp-core"], stop: false },
  { name: "an unselected node", initial: [], stop: false },
  { name: "a node that stops propagation before a click", initial: ["child", "grp-core"], stop: "pointer" },
  { name: "a node that stops propagation before another key", initial: ["child", "grp-core"], stop: "key" },
  { name: "a node that stops propagation with no more input", initial: ["child", "grp-core"], stop: "timer" },
])("Escape on $name leaves the next selection intact", async ({ initial, stop }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { api } = editorHarness(nestedBoundariesFixture);
  api.select({ groupIds: initial });
  const wrap = document.createElement("div");
  wrap.dataset.testid = "canvas-wrap";
  document.body.append(wrap);
  const root = createRoot(wrap);
  const onEscape = vi.fn();
  const keepFocus = vi.fn();
  const presentation = vi.fn();
  const presentKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") presentation();
  };
  const seen = vi.fn();
  function Canvas() {
    useCanvasShortcuts(api, { enabled: true, onEscape, keepFocus });
    return null;
  }
  window.addEventListener("keydown", presentKey);
  try {
    await act(() => root.render(<Canvas />));
    const node = document.createElement("div");
    node.className = "react-flow__node";
    node.tabIndex = 0;
    wrap.append(node);
    node.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const ids = api.getSelection().groupIds;
      seen(ids);
      // React Flow toggles even an unselected node on Escape.
      api.select({ groupIds: ids.includes("child") ? ids.filter((id) => id !== "child") : ["child"] });
      if (stop) e.stopPropagation();
    });
    node.addEventListener("click", () => api.select({ groupIds: ["child"] }));
    node.focus();
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    node.dispatchEvent(escape);
    const afterEscape = api.getSelection().groupIds;
    if (stop === "timer") vi.advanceTimersByTime(0);
    else if (stop === "key") node.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
    else node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    const beforeClick = api.getSelection().groupIds;
    node.click();
    vi.advanceTimersByTime(0);
    expect(api.getSelection().groupIds).toEqual(["child"]);
    expect(seen).toHaveBeenCalledExactlyOnceWith(initial);
    expect(onEscape).toHaveBeenCalledOnce();
    expect(keepFocus).toHaveBeenCalledExactlyOnceWith(node);
    expect(escape.defaultPrevented).toBe(false);
    expect(presentation).toHaveBeenCalledTimes(stop ? 0 : 1);
    expect(beforeClick).toEqual([]);
    if (!stop) expect(afterEscape).toEqual([]);
  } finally {
    window.removeEventListener("keydown", presentKey);
    await act(() => root.unmount());
    wrap.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("Escape on an SVG edge passes the edge to keepFocus", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { api } = editorHarness(nestedBoundariesFixture);
  const wrap = document.createElement("div");
  wrap.dataset.testid = "canvas-wrap";
  document.body.append(wrap);
  const root = createRoot(wrap);
  const keepFocus = vi.fn();
  function Canvas() {
    useCanvasShortcuts(api, { enabled: true, onEscape: () => {}, keepFocus });
    return null;
  }
  try {
    await act(() => root.render(<Canvas />));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const edge = document.createElementNS("http://www.w3.org/2000/svg", "g");
    edge.setAttribute("class", "react-flow__edge");
    edge.setAttribute("tabindex", "0");
    svg.append(edge);
    wrap.append(svg);
    edge.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(keepFocus).toHaveBeenCalledExactlyOnceWith(edge);
  } finally {
    await act(() => root.unmount());
    wrap.remove();
    vi.unstubAllGlobals();
  }
});
