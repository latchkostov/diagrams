// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useCanvasShortcuts as useViewerShortcuts } from "../export/viewer/readOnlyShortcuts";
import { useCanvasShortcuts as useEditorShortcuts } from "./useCanvasShortcuts";
import { handleCanvasTab } from "./canvasTab";
import type { EditorApi } from "./types";

function canvas() {
  const wrap = document.createElement("div");
  wrap.dataset.testid = "canvas-wrap";
  const node = document.createElement("div");
  node.className = "react-flow__node";
  node.tabIndex = 0;
  const caption = document.createElement("div");
  caption.dataset.captionRoot = "";
  const first = document.createElement("a");
  first.href = "#first";
  const last = document.createElement("a");
  last.href = "#last";
  caption.append(first, document.createElement("a"), last);
  node.append(caption);
  wrap.append(node);
  document.body.append(wrap);
  return { wrap, node, first, last };
}

function tab(target: Element, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

it("steps between caption links in both directions, skipping anchors without href", () => {
  const { wrap, first, last } = canvas();
  const onNavigate = vi.fn(() => true);
  wrap.addEventListener("keydown", (e) =>
    handleCanvasTab(e, e.shiftKey ? "select-prev" : "select-next", { enabled: true, onNavigate }),
  );
  try {
    first.focus();
    expect(tab(first)).toBe(true);
    expect(document.activeElement).toBe(last);
    expect(tab(last, { shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(first);
    expect(onNavigate).not.toHaveBeenCalled();
  } finally {
    wrap.remove();
  }
});

it("hands off canvas, edge and portalled readout targets only while navigation is active", () => {
  const { wrap, node } = canvas();
  const edge = document.createElement("div");
  edge.className = "react-flow__edge";
  wrap.append(edge);
  const readout = document.createElement("div");
  readout.dataset.liveReadout = "";
  document.body.append(readout);
  const onNavigate = vi.fn(() => true);
  const opts = { enabled: false, live: false, onNavigate };
  const handle = (e: KeyboardEvent) => handleCanvasTab(e, "select-next", opts);
  window.addEventListener("keydown", handle, true);
  try {
    expect(tab(node)).toBe(false);
    opts.live = true;
    expect(tab(document.body)).toBe(false);
    expect(onNavigate).not.toHaveBeenCalled();
    for (const target of [wrap, edge, readout]) {
      expect(tab(target)).toBe(true);
      expect(onNavigate).toHaveBeenLastCalledWith("next", target);
    }
  } finally {
    window.removeEventListener("keydown", handle, true);
    readout.remove();
    wrap.remove();
  }
});

it.each([
  { name: "editor", useShortcuts: useEditorShortcuts, enabled: true },
  { name: "Live viewer", useShortcuts: useViewerShortcuts, enabled: false },
])(
  "$name captures caption Tab and leaves controls and canvas exits to the browser",
  async ({ useShortcuts, enabled }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { wrap, node, first, last } = canvas();
    const root = createRoot(document.createElement("div"));
    const editor = {} as EditorApi;
    const onNavigate = vi.fn(() => false);
    function Keys() {
      useShortcuts(editor, { enabled, live: !enabled, onEscape() {}, onNavigate });
      return null;
    }
    const bubble = vi.fn();
    node.addEventListener("keydown", bubble);
    try {
      await act(() => root.render(<Keys />));
      node.focus();
      expect(tab(node)).toBe(true);
      expect(document.activeElement).toBe(first);
      expect(tab(first, { shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe(node);
      expect(bubble).not.toHaveBeenCalled();
      expect(onNavigate).not.toHaveBeenCalled();

      last.focus();
      expect(tab(last)).toBe(false);
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith("next", last);
      expect(bubble).toHaveBeenCalledOnce();
      onNavigate.mockReturnValue(true);
      node.focus();
      expect(tab(node, { shiftKey: true })).toBe(true);
      expect(onNavigate).toHaveBeenLastCalledWith("prev", node);
      expect(bubble).toHaveBeenCalledOnce();

      const input = document.createElement("input");
      const overlay = document.createElement("button");
      overlay.dataset.editorOverlay = "";
      node.append(input, overlay);
      for (const control of [input, overlay]) {
        control.focus();
        expect(tab(control)).toBe(false);
        expect(tab(control, { shiftKey: true })).toBe(false);
        expect(document.activeElement).toBe(control);
      }
      expect(tab(node, { ctrlKey: true })).toBe(false);
      expect(onNavigate).toHaveBeenCalledTimes(2);
    } finally {
      await act(() => root.unmount());
      wrap.remove();
      vi.unstubAllGlobals();
    }
  },
);
