// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, expect, it, vi } from "vitest";
import * as toasts from "../interop/ui/toast";
import { routingFixture } from "../lab/routingFixture";
import { editorHarness } from "../test/editorHarness";
import type { EditorApi } from "./types";
import { useEditor } from "./useEditor";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("drops a waiting layout when editing ends, not on a render in between", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const h = editorHarness(routingFixture());
  let api!: EditorApi;
  function Canvas({ editing }: { editing: boolean }) {
    api = useEditor({ ...h.deps, editing, afterMeasured: () => () => {}, getNodes: h.nodes, getEdges: h.edges });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (editing: boolean) =>
    act(() =>
      root.render(
        <ReactFlowProvider>
          <Canvas editing={editing} />
        </ReactFlowProvider>,
      ),
    );
  render(true);
  act(() => api.autoLayout());
  render(true);
  expect(api.canUndo(false)).toBe(true);
  render(false);
  expect(api.canUndo(false)).toBe(false);
  act(() => root.unmount());
});

it.each([true, false])("runs a refused edit again only while its canvas is open (%s)", async (open) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const h = editorHarness(routingFixture());
  let api!: EditorApi;
  function Canvas() {
    api = useEditor({ ...h.deps, getNodes: h.nodes, getEdges: h.edges });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = () =>
    act(() =>
      root.render(
        <StrictMode>
          <ReactFlowProvider>
            <Canvas />
          </ReactFlowProvider>
        </StrictMode>,
      ),
    );
  render();
  render();
  api.deleteElements({ edgeIds: ["kong-orders"] });
  await vi.dynamicImportSettled();
  if (!open) act(() => root.unmount());
  toast.mock.calls[0][1]!.action!.run();
  expect(h.edges().some((e) => e.id === "kong-orders")).toBe(!open);
  expect(toast).toHaveBeenCalledOnce();
  if (open) act(() => root.unmount());
});
