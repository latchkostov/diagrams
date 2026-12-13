// @vitest-environment happy-dom
import { act, createRef, StrictMode, useImperativeHandle, useMemo, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider, useStoreApi, type ReactFlowState } from "@xyflow/react";
import { expect, it, vi } from "vitest";
import { useChip, type LowZoom } from "./lowZoom";
import { useEdgeRoute } from "./edges/useEdgeRoute";
import { Router } from "./geometry/router";
import { useGraphStore } from "./useGraphStore";
import { CanvasControls } from "./chrome/CanvasControls";
import { FrameDetail } from "./FrameDetail";
import { CameraContext } from "./camera/useCameraCore";
import type { CameraController } from "./camera/controller";
import type { EditorApi } from "../editor/types";
import type { CanvasMenus } from "./menus/useCanvasMenus";
import { SettingsContext, initialSettings } from "../harness/settings";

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

    // A fit can publish a pan after measuring, then announce that the fit has finished.
    await update({ fitViewQueued: true }, true);
    node.measured.width = 55;
    await update({ transform: [10, 8, 3] }, false);
    await update({ fitViewQueued: false }, true);
    expect(host.textContent).toBe("[55][1][1]");

    await render("b", false);
    expect(host.textContent).toBe("[0][1]");
    expect(stats.active).toBe(2);
    await render(null, false);
    expect(stats.active).toBe(1);
    node.measured.width = 63;
    await update({}, false);
    // Subscribe first so the nested pan happens before the graph listener handles the edge update.
    const stop = left.current!.subscribe((next, prev) => {
      if (next.edges !== prev.edges) setState({ transform: [11, 8, 3] });
    });
    try {
      await render("a");
      expect(host.textContent).toBe("[63][1][1]");
      await update({ edges: [] }, true);
      expect(getState().transform[0]).toBe(11);
      expect(host.textContent).toBe("[63][0][1]");
    } finally {
      stop();
    }
    expect(stats.active).toBe(2);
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

function Pair({ id }: { id: string }) {
  useChip("nodes", id);
  useChip("edges", id);
  useEdgeRoute(id, { style: "straight", direction: "LR" });
  return null;
}

it.each([64, 512])("skips chip lookups and routing scans across 20 pan steps with %i cards", async (size) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const api = createRef<Store>();
  const nodes = Array.from({ length: size }, (_, i) => ({
    id: String(i),
    data: {},
    position: { x: i * 320, y: 0 },
    width: 160,
    height: 80,
  }));
  const edges = nodes.slice(1).map(({ id }, i) => ({ id, source: String(i), target: id }));
  try {
    await act(() =>
      root.render(
        <ReactFlowProvider initialNodes={nodes} initialEdges={edges}>
          <Capture api={api} />
          {nodes.map((n) => (
            <Pair key={n.id} id={n.id} />
          ))}
        </ReactFlowProvider>,
      ),
    );
    const { getState, setState } = api.current!;
    const chips = { nodes: new Map<string, unknown>(), edges: new Map<string, unknown>() };
    await act(() => setState({ ldChips: chips } as Partial<ReactFlowState>));
    const nodeRead = vi.spyOn(chips.nodes, "get"),
      edgeRead = vi.spyOn(chips.edges, "get");
    const scan = vi.spyOn(getState().nodeLookup, "values");
    const route = vi.spyOn(Router.prototype, "route");
    for (let i = 1; i <= 20; i++) await act(() => setState({ transform: [i * 6, i * 3, 1] }));
    expect(nodeRead).not.toHaveBeenCalled();
    expect(edgeRead).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    expect(route).not.toHaveBeenCalled();

    // In-place measurements publish an empty update. A topology change must also reroute.
    await act(() => setState({}));
    expect(nodeRead.mock.calls.length).toBeGreaterThanOrEqual(size);
    expect(edgeRead.mock.calls.length).toBeGreaterThanOrEqual(size);
    expect(scan).toHaveBeenCalled();
    await act(() => setState({ edges: edges.slice(1) }));
    expect(route).toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("updates Overview and Focus as panning changes which cards are visible", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const storeRef = createRef<Store>();
  const camera = {
    state: { view: "overview" as const },
    subscribe: () => () => {},
    dispatch: vi.fn(),
  } as unknown as CameraController;
  try {
    await act(() =>
      root.render(
        <CameraContext.Provider value={camera}>
          <ReactFlowProvider
            initialNodes={[
              { id: "a", type: "diagram", data: {}, position: { x: 10, y: 10 }, selected: true },
              { id: "b", type: "diagram", data: {}, position: { x: 400, y: 10 }, selected: false },
            ]}
          >
            <Capture api={storeRef} />
            <CanvasControls
              editor={{} as EditorApi}
              menus={{} as CanvasMenus}
              menu={null}
              fit={vi.fn()}
              zoomedByButton={vi.fn()}
            />
          </ReactFlowProvider>
        </CameraContext.Provider>,
      ),
    );
    const store = storeRef.current!;
    await act(() => store.setState({ width: 800, height: 600, transform: [0, 0, 1] }));
    const focusBtn = host.querySelector<HTMLButtonElement>('[data-testid="view-focus"]')!;
    const overviewBtn = host.querySelector<HTMLButtonElement>('[data-testid="fit-view-button"]')!;
    expect(overviewBtn.getAttribute("aria-pressed")).toBe("true");
    expect(focusBtn.getAttribute("aria-pressed")).toBe("false");

    // Pan node b offscreen via ordinary store.transform: Focus becomes pressed.
    await act(() => store.setState({ transform: [600, 0, 1] }));
    expect(focusBtn.getAttribute("aria-pressed")).toBe("true");
    expect(overviewBtn.getAttribute("aria-pressed")).toBe("false");

    // Pan back into view: Overview becomes pressed again.
    await act(() => store.setState({ transform: [0, 0, 1] }));
    expect(focusBtn.getAttribute("aria-pressed")).toBe("false");
    expect(overviewBtn.getAttribute("aria-pressed")).toBe("true");

    // Multi-selection stays Overview even when a diagram node is offscreen.
    await act(() =>
      store.setState({
        nodes: store.getState().nodes.map((n) => ({ ...n, selected: true })),
        transform: [600, 0, 1],
      }),
    );
    expect(overviewBtn.getAttribute("aria-pressed")).toBe("true");
    expect(focusBtn.getAttribute("aria-pressed")).toBe("false");
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

function CardView({ id, label }: { id: string; label: string }) {
  const low = useChip("nodes", id);
  return (
    <div className="react-flow__node react-flow__node-diagram" data-id={id}>
      {low ? (
        <div className="nb nb-chip">
          <span className="nb-label" data-testid="card-title" data-label={label}>
            {low.value.lines}
          </span>
        </div>
      ) : (
        <div className="nb">
          <span className="nb-label" data-testid="card-title" data-label={label}>
            {label}
          </span>
          <span className="nb-sub" style={{ fontSize: "14px" }}>
            sub-{id}
          </span>
        </div>
      )}
    </div>
  );
}

it.each([true, false])("fits a card panned into view above the culling threshold (chipped: %s)", async (chipped) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() }, configurable: true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: (s: string) => ({ width: s.length * 6 }),
  } as CanvasRenderingContext2D);
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    frames.push(cb);
    return frames.length;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  const flushFrames = async () => {
    await act(async () => {
      await Promise.resolve();
      for (let i = 0; i < 40 && frames.length; i++) {
        const batch = frames.splice(0);
        for (const fn of batch) fn(0);
        await Promise.resolve();
      }
    });
  };
  const specs = Array.from({ length: 140 }, (_, i) => ({
    id: i === 139 ? "far-card" : `n${i}`,
    label: i === 139 ? "VeryLongFormerlyOffscreenServiceTitle" : `Node ${i}`,
    x: i === 139 ? 20_000 : (i % 10) * 180,
    y: i === 139 ? 100 : Math.floor(i / 10) * 100,
  }));
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 1440 }, clientHeight: { value: 900 } });
  document.body.append(host);
  const root = createRoot(host);
  const storeRef = createRef<Store>();
  let interacting = false;
  const camListeners = new Set<() => void>();
  const cameraState = {
    view: "overview",
    mode: "edit",
    focus: undefined as string[] | undefined,
    zone: undefined as string | undefined,
    live: { focus: [] as string[] },
  };
  const camera = {
    phase: "idle",
    get interacting() {
      return interacting;
    },
    state: cameraState,
    subscribe(fn: () => void) {
      camListeners.add(fn);
      return () => void camListeners.delete(fn);
    },
    dispatch: vi.fn(),
  } as unknown as CameraController;
  const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1440, 900));
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(60);
  const querySpy = vi.spyOn(host, "querySelectorAll");
  try {
    const settings = { ...initialSettings(), set: vi.fn() };
    await act(() =>
      root.render(
        <SettingsContext.Provider value={settings}>
          <CameraContext.Provider value={camera}>
            <ReactFlowProvider
              initialNodes={specs.map((s) => ({
                id: s.id,
                type: "diagram",
                data: { label: s.label },
                position: { x: s.x, y: s.y },
              }))}
            >
              <Capture api={storeRef} />
              <div className="react-flow__viewport">
                {specs.map((s) => (
                  <CardView key={s.id} id={s.id} label={s.label} />
                ))}
              </div>
              <FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate chips />
            </ReactFlowProvider>
          </CameraContext.Provider>
        </SettingsContext.Provider>,
      ),
    );
    const store = storeRef.current!;
    for (const internal of store.getState().nodeLookup.values()) {
      internal.measured = { width: 160, height: 72 };
    }
    await act(() => store.setState({ width: 1440, height: 900, transform: [0, 0, 0.15] }));
    await flushFrames();

    expect(host.dataset.lowZoom).toBe("far");
    expect(host.dataset.chipsPending).toBe("false");
    const { ldChips: chips } = store.getState() as ReactFlowState & { ldChips?: LowZoom };
    expect(chips?.nodes.size).toBe(140);
    if (!chips) throw new Error("Expected the low-zoom layout");
    expect(host.querySelector('[data-id="far-card"] .nb-chip')).not.toBeNull();

    // Mixed layouts can leave a natural card outside the initial viewport.
    if (!chipped) {
      const nodes = new Map(chips.nodes);
      nodes.delete("far-card");
      await act(() => store.setState({ ldChips: { ...chips, nodes } } as Partial<ReactFlowState>));
      await flushFrames();
      expect(host.querySelector<HTMLElement>('[data-id="far-card"] .nb')!.style.width).toBe("");
    }
    rectSpy.mockClear();
    querySpy.mockClear();
    interacting = true;
    cameraState.view = "custom";
    await act(() => {
      for (const fn of camListeners) fn();
      store.setState({ transform: [-2900, 0, 0.15] });
    });
    await flushFrames();
    expect(host.dataset.detailView).toBe("overview");
    interacting = false;
    await act(() => {
      for (const fn of camListeners) fn();
    });
    await flushFrames();
    expect(host.dataset.detailView).toBe("custom");
    if (chipped) {
      expect(querySpy).not.toHaveBeenCalled();
      expect(rectSpy).not.toHaveBeenCalled();
      expect(host.querySelector('[data-id="far-card"] .nb-chip')).not.toBeNull();
      await act(() =>
        store.setState({
          nodes: store.getState().nodes.map((n) => (n.id === "n0" ? { ...n, data: { label: "Updated" } } : n)),
        }),
      );
      await flushFrames();
      expect(querySpy).toHaveBeenCalled();
      expect(rectSpy).toHaveBeenCalled();
      querySpy.mockClear();
      await act(() => store.setState({ transform: [-2880, 0, 0.15] }));
      await flushFrames();
      expect(querySpy).not.toHaveBeenCalled();
    } else {
      expect(querySpy).toHaveBeenCalled();
      const body = host.querySelector<HTMLElement>('[data-id="far-card"] .nb')!;
      expect(body.style.width).toBe("160px");
      expect(body.querySelector(".nb-sub")!.hasAttribute("data-detail-text-hidden")).toBe(true);
    }
    // Zooming in restores the natural card, subtitle and fitted title.
    await act(() => store.setState({ transform: [-15900, 0, 0.8] }));
    await flushFrames();
    expect(host.hasAttribute("data-low-zoom")).toBe(false);
    expect(host.dataset.detailZoom).toBe("0.8");
    const farBody = host.querySelector<HTMLElement>('[data-id="far-card"] .nb:not(.nb-chip)')!;
    expect(farBody).not.toBeNull();
    expect(farBody.style.width).toBe("160px");
    expect(farBody.querySelector<HTMLElement>(".nb-sub")!.hasAttribute("data-detail-text-hidden")).toBe(false);
    const farTitle = farBody.querySelector<HTMLElement>('[data-testid="card-title"]')!;
    expect(farTitle.textContent).not.toBe("VeryLongFormerlyOffscreenServiceTitle");
    expect(farTitle.textContent!.endsWith("…")).toBe(true);
  } finally {
    await act(() => root.unmount());
    if (fonts) Object.defineProperty(document, "fonts", fonts);
    else Reflect.deleteProperty(document, "fonts");
    vi.restoreAllMocks();
    host.remove();
    vi.unstubAllGlobals();
  }
});
