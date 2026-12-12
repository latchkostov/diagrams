// @vitest-environment happy-dom
import { act, createRef, StrictMode, useImperativeHandle, useMemo, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider, useStoreApi, type ReactFlowState } from "@xyflow/react";
import { expect, it, vi } from "vitest";
import { useGraphStore } from "./useGraphStore";

type Store = ReturnType<typeof useStoreApi>;

// Count subscriptions through the public hook, keeping React Flow's real store and per-caller wrappers.
const stats = vi.hoisted(() => ({ active: 0 }));
vi.mock("@xyflow/react", async (load) => {
  const real = await load<typeof import("@xyflow/react")>();
  return {
    ...real,
    useStoreApi() {
      const store = real.useStoreApi();
      return useMemo(
        () => ({
          ...store,
          subscribe(listener: Parameters<Store["subscribe"]>[0]) {
            const stop = store.subscribe(listener);
            stats.active++;
            return () => {
              stats.active--;
              stop();
            };
          },
        }),
        [store],
      );
    },
  };
});

function Capture({ api }: { api: Ref<Store> }) {
  const store = useStoreApi();
  useImperativeHandle(api, () => store, [store]);
  return null;
}

function Item({ read, id = "a" }: { read: (s: ReactFlowState, id: string) => number; id?: string }) {
  const value = useGraphStore((s) => read(s, id));
  return <span>[{value}]</span>;
}

it("shares one listener per canvas and skips selector calls only for translations", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const left = createRef<Store>();
  const right = createRef<Store>();
  const width = vi.fn((s: ReactFlowState, id: string) => s.nodeLookup.get(id)?.measured.width ?? 0);
  const count = vi.fn((s: ReactFlowState) => s.edges.length);
  const other = vi.fn((s: ReactFlowState) => s.transform[2]);
  const render = (id: string | null, showCount = true) =>
    act(() =>
      root.render(
        <StrictMode>
          <ReactFlowProvider initialNodes={[{ id: "a", data: {}, position: { x: 0, y: 0 } }]}>
            <Capture api={left} />
            {id && <Item read={width} id={id} />}
            {showCount && <Item read={count} />}
          </ReactFlowProvider>
          <ReactFlowProvider>
            <Capture api={right} />
            <Item read={other} />
          </ReactFlowProvider>
        </StrictMode>,
      ),
    );
  try {
    await render("a");
    expect(stats.active).toBe(2);
    const { getState, setState } = left.current!;
    const update = async (patch: Partial<ReactFlowState>, notified: boolean) => {
      width.mockClear();
      count.mockClear();
      other.mockClear();
      await act(() => setState(patch));
      expect(width.mock.calls.length > 0).toBe(notified);
      expect(count.mock.calls.length > 0).toBe(notified);
      expect(other).not.toHaveBeenCalled();
    };
    await update({ transform: [5, 0, 1] }, false);
    await update({ transform: [5, 8, 1] }, false);
    await update({ transform: [5, 8, 1] }, true);
    await update({ transform: [6, 8, 1], edges: [{ id: "e", source: "a", target: "a" }] }, true);
    expect(host.textContent).toBe("[0][1][1]");
    await update({ transform: [7, 8, 1], paneDragging: true }, true);
    await update({ transform: [7, 8, 2] }, true);
    await update({ transform: [8, 8, 3] }, true);
    const node = getState().nodeLookup.get("a")!;
    node.measured.width = 42;
    await update({}, true);
    expect(host.textContent).toBe("[42][1][1]");

    await render("b", false);
    expect(host.textContent).toBe("[0][1]");
    expect(stats.active).toBe(2);
    await render(null, false);
    expect(stats.active).toBe(1);
    node.measured.width = 63;
    await update({}, false);
    await render("a");
    expect(host.textContent).toBe("[63][1][1]");
    expect(stats.active).toBe(2);
    await update({ edges: [] }, true);
    expect(host.textContent).toBe("[63][0][1]");
    await update({ transform: [9, 8, 3] }, false);
    await act(() => right.current!.setState({ transform: [0, 0, 2] }));
    expect(other).toHaveBeenCalled();
    expect(width).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect(host.textContent).toBe("[63][0][2]");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(stats.active).toBe(0);
});
