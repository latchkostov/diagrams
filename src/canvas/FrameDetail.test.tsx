// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { FrameDetail } from "./FrameDetail";
import type { DiagramFlowEdge, FlowNode } from "./types";
import { countingReads, LINEAR_LIMIT } from "../test/complexity";
import * as frameEdges from "./camera/frameEdges";
import * as edgeRoutes from "./edges/useEdgeRoute";
import { ops } from "../test/opCounter";
import { suspendFrameCapture } from "./camera/frameCapture";
import { frameRoutesOf } from "./edges/frameRoute";
import { useStoreApi } from "@xyflow/react";

const fixture = vi.hoisted(() => ({
  locale: "en",
  state: {} as { nodes: FlowNode[]; edges: DiagramFlowEdge[]; nodeLookup: Map<string, unknown>; transform: number[] },
  camera: {
    phase: "idle",
    interacting: false,
    state: {
      view: "custom",
      mode: "edit",
      focus: undefined,
      zone: undefined as string | undefined,
      live: { focus: [] as string[] },
    },
    subscribe: vi.fn(),
    dispatch: vi.fn(),
  },
  listeners: new Set<() => void>(),
}));
vi.mock("@xyflow/react", () => {
  const store = {
    getState: () => fixture.state,
    setState: (next: object) => Object.assign(fixture.state, next),
    subscribe: () => () => {},
  };
  return {
    useStoreApi: () => store,
    useStore: () => "",
    ViewportPortal: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("./camera/useCameraCore", () => ({ useCameraController: () => fixture.camera }));
vi.mock("./IdentityDetail", () => ({ IdentityDetail: () => null }));
vi.mock("../i18n", () => ({ useLocale: () => fixture.locale, t: (s: string) => s }));
vi.mock("./edges/useEdgeRoute", () => ({
  useRoutingOptions: () => ({ style: "straight", direction: "LR", captions: false, hideDependencies: false }),
  routeInputFromStore: () => ({ nodes: [] }),
  selectRoutes: () =>
    new Map(
      fixture.state.edges.map((e, i) => [
        e.id,
        {
          path: `M${i * 300},0h100`,
          points: [
            { x: i * 300, y: 0 },
            { x: i * 300 + 100, y: 0 },
          ],
        },
      ]),
    ),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  fixture.listeners.clear();
  fixture.locale = "en";
  fixture.camera.state.zone = undefined;
});

it("restores every route consumer during capture and reapplies the effective frame on release", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.camera.subscribe.mockReturnValue(() => {});
  fixture.camera.state.view = "focus";
  fixture.camera.state.mode = "edit";
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++seq, run);
    return seq;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const nodes = [0, 1].map((i) => ({
    id: String(i),
    type: "diagram",
    selected: i === 0,
    position: { x: i * 1600 + 200, y: 200 },
    internals: { positionAbsolute: { x: i * 1600 + 200, y: 200 } },
    measured: { width: 220, height: 72 },
    data: { label: `Service ${i}`, stencil: "service.go" },
  })) as FlowNode[];
  fixture.state = {
    nodes,
    edges: [{ id: "0", source: "0", target: "1" }] as DiagramFlowEdge[],
    nodeLookup: new Map(nodes.map((n) => [n.id, n])),
    transform: [0, 0, 1],
  };
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 1000 }, clientHeight: { value: 800 } });
  host.innerHTML =
    '<div class="react-flow__viewport"><div class="react-flow__node react-flow__node-diagram" data-id="0"></div><div class="react-flow__node react-flow__node-diagram" data-id="1"></div><svg class="react-flow__edge" data-id="0"><g class="fe"><path class="fe-path"/><path class="fe-halo"/><path class="react-flow__edge-interaction"/></g></svg></div>';
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this === host) return new DOMRect(0, 0, 1000, 800);
    return new DOMRect(this.getAttribute("data-id") === "1" ? 1800 : 200, 200, 220, 72);
  });
  const mount = document.createElement("div");
  document.body.append(host, mount);
  const root = createRoot(mount);
  const flush = () =>
    act(async () => {
      await Promise.resolve();
      const pending = [...frames.values()];
      frames.clear();
      for (const run of pending) run(0);
    });
  const paths = () => [...host.querySelectorAll("path")].map((p) => p.getAttribute("d"));
  try {
    await act(() =>
      root.render(<FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate />),
    );
    await flush();
    const framed = paths();
    expect(new Set(framed).size).toBe(1);
    expect(framed[0]).not.toBe("M0,0h100");
    const frame = frameRoutesOf(useStoreApi()).current()!.get("0")!;
    expect(frame.displayed.path).toBe(framed[0]);
    expect(frame.displayed.points).not.toEqual(frame.natural.points);
    let resume = () => {};
    await act(() => {
      resume = suspendFrameCapture(host.firstElementChild!);
    });
    expect(paths()).toEqual(["M0,0h100", "M0,0h100", "M0,0h100"]);
    expect(frameRoutesOf(useStoreApi()).current()).toBeUndefined();
    resume();
    await flush();
    expect(paths()).toEqual(framed);
    expect(frameRoutesOf(useStoreApi()).current()!.get("0")!.displayed.path).toBe(framed[0]);
  } finally {
    await act(() => root.unmount());
  }
});

it("spares off-screen cards layout reads in Custom while retaining selection and the full DOM", async () => {
  fixture.camera.subscribe.mockReturnValue(() => {});
  fixture.camera.state.view = "custom";
  fixture.camera.state.mode = "edit";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("getComputedStyle", () => ({ fontSize: "10px", direction: "ltr" }));
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++seq, run);
    return seq;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const nodes = Array.from({ length: 256 }, (_, i) => ({
    id: String(i),
    type: "diagram" as const,
    position: { x: i * 1000, y: 0 },
    selected: i === 200,
    data: { label: `Service ${i}`, stencil: "service.go" },
    measured: { width: 220, height: 72 },
    internals: { positionAbsolute: { x: i * 1000, y: 0 } },
  }));
  fixture.state = {
    nodes,
    edges: [],
    nodeLookup: new Map(nodes.map((n) => [n.id, n])),
    transform: [0, 0, 0.75],
    width: 1000,
    height: 800,
  } as typeof fixture.state;
  const host = document.createElement("div");
  host.innerHTML = `<div class="react-flow__viewport">${nodes.map((n) => `<div class="react-flow__node react-flow__node-diagram" data-id="${n.id}"><div class="nb"><span class="nb-sub">Subtitle</span></div></div>`).join("")}</div>`;
  document.body.append(host);
  const measured: string[] = [];
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const id = (this as HTMLElement).dataset.id;
    if (id) measured.push(id);
    return new DOMRect(id ? Number(id) * 750 : 0, 0, this === host ? 1000 : 165, this === host ? 800 : 54);
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(220);
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(<FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate />),
    );
    await act(async () => {
      await Promise.resolve();
      const pending = [...frames.values()];
      frames.clear();
      for (const run of pending) run(0);
    });
    expect(measured).toContain("0");
    expect(measured).toContain("200");
    expect(measured).not.toContain("100");
    expect(measured.length).toBeLessThan(12);
    expect(host.querySelectorAll(".react-flow__node")).toHaveLength(256);
    expect(host.querySelector('[data-id="100"]')!.hasAttribute("data-detail-hidden")).toBe(false);
  } finally {
    await act(() => root.unmount());
  }
});

it("leaves chip-owned paths and widths intact when a language change resets decoration", async () => {
  fixture.camera.subscribe.mockReturnValue(() => {});
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  fixture.state = {
    nodes: [],
    edges: [{ id: "a" }] as DiagramFlowEdge[],
    nodeLookup: new Map(),
    transform: [0, 0, 0.4],
  };
  const host = document.createElement("div");
  host.dataset.lowZoom = "mid";
  host.innerHTML =
    '<div class="react-flow__viewport"><svg class="react-flow__edge" data-id="a"><g class="fe fe-chip"><path class="fe-path" d="M0,5 L100,5 M95,2 L100,5 L95,8" /></g></svg><div class="nb nb-chip" style="width:270px"></div><div class="nb" style="width:300px"></div></div>';
  document.body.append(host);
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const render = () =>
    act(() =>
      root.render(<FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate />),
    );
  try {
    await render();
    fixture.locale = "de";
    await render();
    expect(host.querySelector(".fe-path")!.getAttribute("d")).toBe("M0,5 L100,5 M95,2 L100,5 L95,8");
    expect(host.querySelector<HTMLElement>(".nb-chip")!.style.width).toBe("270px");
    expect(host.querySelector<HTMLElement>(".nb:not(.nb-chip)")!.style.width).toBe("");
  } finally {
    await act(() => root.unmount());
  }
});

function observeStyleWrites(host: HTMLElement, write: () => void) {
  for (const el of [host, ...host.querySelectorAll<HTMLElement>("*")]) {
    const style = el.style;
    if (!style) continue;
    const proxy = new Proxy(style, {
      set(target, key, value) {
        write();
        return Reflect.set(target, key, value);
      },
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (key === "setProperty" || key === "removeProperty") write();
          return Reflect.apply(value, target, args);
        };
      },
    });
    Object.defineProperty(el, "style", { configurable: true, get: () => proxy });
  }
}

it.each([false, true])("bounds FrameDetail work and filters geometry-neutral mutations (far: %s)", async (far) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let computedRead = () => {};
  vi.stubGlobal("getComputedStyle", () => {
    computedRead();
    return {
      fontSize: "10px",
      lineHeight: "12px",
      fontWeight: "400",
      fontFamily: "sans-serif",
      letterSpacing: "0px",
      direction: "ltr",
    };
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  let mutate = (_records: MutationRecord[]) => {};
  const NativeMutationObserver = MutationObserver;
  vi.stubGlobal(
    "MutationObserver",
    class extends NativeMutationObserver {
      constructor(run: MutationCallback) {
        super(run);
        mutate = (records) => run(records, this);
      }
    },
  );
  const notify = (...records: Pick<MutationRecord, "type" | "target" | "attributeName">[]) =>
    mutate(records as MutationRecord[]);
  const frames = new Map<number, FrameRequestCallback>();
  let operations = 0;
  const work: number[] = [];
  let seq = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++seq, run);
    return seq;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  fixture.camera.subscribe.mockImplementation((run: () => void) => {
    fixture.listeners.add(run);
    return () => fixture.listeners.delete(run);
  });
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 3; i++) {
        const pending = [...frames.values()];
        frames.clear();
        for (const run of pending) operations += ops(() => run(0), Infinity, ["src/canvas/FrameDetail.tsx"]);
        await Promise.resolve();
      }
    });
  };
  for (const n of [16, 128]) {
    fixture.camera.state.view = far ? "overview" : "custom";
    fixture.camera.state.mode = far ? "live" : "edit";
    fixture.state = {
      nodes: Array.from({ length: n }, (_, i) => ({
        id: String(i),
        type: "diagram",
        selected: i === 0,
        position: { x: i * 300, y: 0 },
        data: { label: `Service ${i}` },
      })) as FlowNode[],
      edges: Array.from({ length: n - 1 }, (_, i) => ({
        id: String(i),
        source: String(i),
        target: String(i + 1),
      })) as DiagramFlowEdge[],
      nodeLookup: new Map(),
      transform: [0, 0, far ? 0.2 : 0.75],
    };
    for (const node of fixture.state.nodes) fixture.state.nodeLookup.set(node.id, node);
    const host = document.createElement("div");
    document.body.append(host);
    host.innerHTML = `<div class="react-flow__viewport" data-testid="frame-test-viewport">${fixture.state.nodes.map((node) => `<div class="react-flow__node react-flow__node-diagram" data-id="${node.id}"><div class="nb"><span class="nb-sub">Subtitle</span></div></div>`).join("")}${fixture.state.edges.map((edge) => `<svg class="react-flow__edge" data-id="${edge.id}" data-testid="edge-${edge.id}"><path class="fe-path"/></svg><div class="fe-label" data-testid="edge-label-${edge.id}">Message</div>`).join("")}</div>`;
    const title = document.createElement("span");
    title.dataset.testid = "card-title";
    const badge = document.createElement("div");
    badge.dataset.testid = "node-badge-0";
    badge.innerHTML = '<span class="lv-metric">1</span>';
    host.querySelector('[data-testid="frame-test-viewport"]')!.append(title, badge);
    let reads = 0,
      writes = 0,
      barriers = 0,
      written = false,
      labelReads = 0;
    const read = () => {
      reads++;
      if (written) barriers++;
      written = false;
    };
    const write = () => {
      writes++;
      written = true;
    };
    computedRead = read;
    operations = 0;
    const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      read();
      if ((this as HTMLElement).dataset.testid?.startsWith("edge-label-")) labelReads++;
      const id = (this as HTMLElement).dataset.id;
      return new DOMRect(id ? Number(id) * 300 : 0, 0, this === host ? 1200 : 220, this === host ? 800 : 72);
    });
    const widthSpy = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => {
      read();
      return 220;
    });
    observeStyleWrites(host, write);
    const query = vi.spyOn(host, "querySelectorAll");
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);
    try {
      await act(() =>
        root.render(
          <FrameDetail
            host={{ current: host }}
            routing={{ style: "straight", direction: "LR", captions: false }}
            decorate
          />,
        ),
      );
      await flush();
      expect(query).toHaveBeenCalledTimes(1);
      expect(reads / n).toBeLessThanOrEqual(6);
      expect(writes / n).toBeLessThanOrEqual(12);
      expect(barriers).toBeLessThanOrEqual(12);
      expect(labelReads === 0).toBe(far);
      work.push(operations);
      // A camera notification with identical inputs must do no DOM work.
      reads = writes = 0;
      for (const run of fixture.listeners) run();
      await flush();
      expect(reads).toBe(0);
      expect(writes).toBe(0);
      notify({ type: "childList", target: title, attributeName: null });
      await flush();
      expect(reads).toBe(0);
      expect(writes).toBe(0);
      const edge = host.querySelector<SVGElement>('[data-testid="edge-1"]')!;
      edge.setAttribute("data-live-main", "");
      notify(
        { type: "childList", target: title, attributeName: null },
        { type: "childList", target: badge.firstElementChild!, attributeName: null },
        { type: "attributes", target: edge, attributeName: "data-live-main" },
      );
      await flush();
      if (far) {
        expect(reads).toBe(0);
        expect(writes).toBe(0);
        expect(edge.hasAttribute("data-detail-hidden")).toBe(false);
        edge.removeAttribute("data-live-main");
        notify({ type: "attributes", target: edge, attributeName: "data-live-main" });
        await flush();
        expect(edge.hasAttribute("data-detail-hidden")).toBe(true);
        expect(reads).toBe(0);
      } else {
        // Visible readouts still invalidate geometry.
        expect(reads).toBeGreaterThan(0);
      }
      const traversals = query.mock.calls.length;
      notify(
        { type: "childList", target: title, attributeName: null },
        { type: "attributes", target: host, attributeName: "data-detail-measure" },
      );
      await flush();
      expect(query).toHaveBeenCalledTimes(traversals + 1);
    } finally {
      await act(() => root.unmount());
      rectSpy.mockRestore();
      widthSpy.mockRestore();
      host.remove();
      mount.remove();
    }
  }
  expect(work[0]).toBeGreaterThan(0);
  expect(work[1] / work[0]).toBeLessThanOrEqual(24);
});

it("re-places only call pills when traffic adds, removes or relabels one", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("getComputedStyle", () => ({
    fontSize: "10px",
    lineHeight: "12px",
    fontWeight: "400",
    fontFamily: "sans-serif",
    letterSpacing: "0px",
    direction: "ltr",
  }));
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  let mutate = (_records: MutationRecord[]) => {};
  const NativeMutationObserver = MutationObserver;
  vi.stubGlobal(
    "MutationObserver",
    class extends NativeMutationObserver {
      constructor(run: MutationCallback) {
        super(run);
        mutate = (records) => run(records, this);
      }
    },
  );
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++seq, run);
    return seq;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  fixture.camera.subscribe.mockImplementation((run: () => void) => {
    fixture.listeners.add(run);
    return () => fixture.listeners.delete(run);
  });
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 3; i++) {
        const pending = [...frames.values()];
        frames.clear();
        for (const run of pending) run(0);
        await Promise.resolve();
      }
    });
  // Overview below the far zoom hides every pill, so a placed pill is visible in its attribute.
  fixture.camera.state.view = "overview";
  fixture.camera.state.mode = "live";
  fixture.state = {
    nodes: ["a", "b"].map((id, i) => ({
      id,
      type: "diagram",
      position: { x: i * 300, y: 0 },
      data: { label: id },
    })) as FlowNode[],
    edges: [{ id: "a-b", source: "a", target: "b" }] as DiagramFlowEdge[],
    nodeLookup: new Map(),
    transform: [0, 0, 0.2],
  };
  for (const node of fixture.state.nodes) fixture.state.nodeLookup.set(node.id, node);
  const host = document.createElement("div");
  host.innerHTML = `<div class="react-flow__viewport">${fixture.state.nodes.map((n) => `<div class="react-flow__node react-flow__node-diagram" data-id="${n.id}"><div class="nb"></div></div>`).join("")}<svg class="react-flow__edge" data-id="a-b"><path class="fe-path"/></svg><div class="lv-badges"></div></div>`;
  document.body.append(host);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, 0, this === host ? 1200 : 40, this === host ? 800 : 16);
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(220);
  const query = vi.spyOn(host, "querySelectorAll");
  const traversals = () =>
    query.mock.calls.filter(([selector]) => selector.includes(".react-flow__node[data-id]")).length;
  const badges = host.querySelector(".lv-badges")!;
  const pill = (edge: string) => {
    const el = document.createElement("span");
    el.className = "lv-call-pill";
    el.dataset.callEdge = edge;
    el.dataset.testid = `call-pill-${edge}`;
    el.textContent = "↗ 1 in flight";
    return el;
  };
  const added = (el: Element) =>
    ({
      type: "childList",
      target: badges,
      addedNodes: [el],
      removedNodes: [],
      attributeName: null,
    }) as unknown as MutationRecord;
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  try {
    await act(() =>
      root.render(<FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate />),
    );
    await flush();
    expect(traversals()).toBe(1);
    // Settled: the new pill is placed before its frame paints, without the whole pass or another frame.
    const first = pill("a-b");
    badges.append(first);
    mutate([added(first)]);
    expect(first.hasAttribute("data-detail-hidden")).toBe(true);
    expect(first.style.fontSize).not.toBe("");
    expect(frames.size).toBe(0);
    expect(traversals()).toBe(1);
    // A relabelled pill re-measures only the pills too.
    first.dataset.detailMeasure = "14";
    mutate([{ type: "attributes", target: first, attributeName: "data-detail-measure" } as unknown as MutationRecord]);
    await flush();
    expect(traversals()).toBe(1);
    // Pending geometry wins: the pill waits for (and is placed by) the whole pass.
    fixture.state = { ...fixture.state, transform: [10, 0, 0.2] };
    mutate([{ type: "attributes", target: host, attributeName: "data-detail-measure" } as unknown as MutationRecord]);
    const second = pill("a-b");
    badges.append(second);
    mutate([added(second)]);
    expect(second.hasAttribute("data-detail-hidden")).toBe(false);
    await flush();
    expect(traversals()).toBe(2);
    expect(second.hasAttribute("data-detail-hidden")).toBe(true);
    // Anything else under the viewport still invalidates the frame.
    const other = document.createElement("span");
    badges.append(other);
    mutate([added(other)]);
    await flush();
    expect(traversals()).toBe(3);
  } finally {
    await act(() => root.unmount());
    host.remove();
    mount.remove();
  }
});

/** By default count the whole settled pass, including the frame and spatial helpers it delegates to. */
function frameProbe(read = () => {}, sources?: readonly string[]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.camera.subscribe.mockImplementation((run: () => void) => {
    fixture.listeners.add(run);
    return () => fixture.listeners.delete(run);
  });
  fixture.camera.state.mode = "edit";
  vi.stubGlobal("getComputedStyle", () => {
    read();
    return { fontSize: "10px", lineHeight: "12px", direction: "ltr" };
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++seq, run);
    return seq;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  return async () => {
    let operations = 0;
    await act(async () => {
      await Promise.resolve();
      for (let i = 0; i < 3; i++) {
        const pending = [...frames.values()];
        frames.clear();
        for (const run of pending) operations += ops(() => run(0), Infinity, sources);
        await Promise.resolve();
      }
    });
    return operations;
  };
}

async function withFrame(host: HTMLElement, inspect: (mount: HTMLElement) => Promise<void>) {
  const mount = document.createElement("div");
  document.body.append(host, mount);
  const root = createRoot(mount);
  try {
    await act(() =>
      root.render(<FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate />),
    );
    await inspect(mount);
  } finally {
    await act(() => root.unmount());
    host.remove();
    mount.remove();
  }
}

it("skips the parent scan and retains zone focus and Escape", async () => {
  const flush = frameProbe();
  fixture.camera.state.view = "overview";
  fixture.camera.dispatch.mockClear();
  const zone = "group:area";
  let parentReads = 0;
  const nodes: FlowNode[] = Array.from({ length: 129 }, (_, i) => ({
    id: i ? String(i) : zone,
    ...(i
      ? { type: "diagram" as const, data: { stencil: "generic.service", label: String(i), group: "area" } }
      : { type: "boundary" as const, data: { groupId: "area", label: "0", tone: "blue" } }),
    get parentId() {
      parentReads++;
      return undefined;
    },
    position: { x: 0, y: 0 },
    internals: { positionAbsolute: { x: 0, y: 0 } },
  }));
  fixture.state = { nodes, edges: [], nodeLookup: new Map(nodes.map((n) => [n.id, n])), transform: [0, 0, 0.4] };
  const host = document.createElement("div");
  host.innerHTML = `<div class="react-flow__viewport"><div class="react-flow__node" data-id="${zone}"></div></div>`;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
  await withFrame(host, async (mount) => {
    const overview = await flush();
    const initialReads = parentReads;
    expect(mount.querySelector('[data-testid="overview-dig-hint"]')).not.toBeNull();
    mount.querySelector<HTMLButtonElement>('[data-testid="zone-focus-area"]')!.click();
    expect(fixture.camera.dispatch).toHaveBeenCalledWith({ type: "view.requested", view: "focus", zone });
    fixture.camera.state.view = "focus";
    fixture.camera.state.zone = zone;
    for (const run of fixture.listeners) run();
    const focus = await flush();
    expect(mount.querySelector('[data-testid="overview-dig-hint"]')).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(fixture.camera.dispatch).toHaveBeenLastCalledWith({ type: "view.requested", view: "overview" });
    if (process.env.OP_LOG) console.info({ overview, focus, initialReads, focusReads: parentReads - initialReads });
    expect([initialReads, parentReads - initialReads]).toEqual([0, 0]);
  });
});

function frameHost(nodes: FlowNode[], width: number, captions = "") {
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: width }, clientHeight: { value: 800 } });
  const cards = nodes.map(({ id }) => `<div class="react-flow__node react-flow__node-diagram" data-id="${id}"></div>`);
  host.innerHTML = `<div class="react-flow__viewport">${cards.join("")}${captions}</div>`;
  return host;
}

it.each([
  { width: 390, cardX: 167, pillWidth: 210, zoom: 1 },
  { width: 390, cardX: 8.5, pillWidth: 210.25, zoom: 1.06 },
  { width: 390, cardX: 167.25, pillWidth: 210.75, zoom: 1.3 },
  { width: 390, cardX: 90.5, pillWidth: 210, zoom: 1 },
  { width: 266, cardX: 100, pillWidth: 209.75, zoom: 1.3 },
  { width: 266, cardX: 100, pillWidth: 210, zoom: 1 },
  { width: 266, cardX: 100, pillWidth: 210.25, zoom: 1 },
])(
  "insets phone Follow call pills above the subject ($width px, x=$cardX, pill=$pillWidth)",
  async ({ width, cardX, pillWidth, zoom }) => {
    const flush = frameProbe();
    vi.stubGlobal("innerWidth", width);
    fixture.camera.state.view = "follow";
    fixture.camera.state.mode = "live";
    const nodes: FlowNode[] = ["subject", "caller"].map((id, i) => {
      const position = { x: (i ? -300 : cardX) / zoom, y: (i ? 540 : 300) / zoom };
      return {
        id,
        type: "diagram" as const,
        selected: !i,
        position,
        internals: { positionAbsolute: position },
        data: { label: id, stencil: "generic.service" },
      };
    });
    fixture.state = {
      nodes,
      edges: [{ id: "call", source: "caller", target: "subject" }],
      nodeLookup: new Map(nodes.map((n) => [n.id, n])),
      transform: [0, 0, zoom],
    };
    const host = frameHost(
      nodes,
      width,
      '<span class="lv-call-pill" data-call-edge="call" data-testid="call-pill-call">1 in flight</span>',
    );
    const pill = host.querySelector<HTMLElement>('[data-testid="call-pill-call"]')!;
    const pane = new DOMRect(15.5, 0, width, 800);
    const initial = new DOMRect(pane.x + 45.25, 420, pillWidth, 24);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === host) return pane;
      if (this === pill) return initial;
      return this.getAttribute("data-id") === "caller"
        ? new DOMRect(pane.x - 300, 540, 100, 72)
        : new DOMRect(pane.x + cardX, 300, 100, 72);
    });
    await withFrame(host, async (mount) => {
      await flush();
      const pin = mount.querySelector<HTMLElement>('[data-testid="focus-offscreen-caller"]')!;
      expect(pin.style.left).toBe("8px");
      const fits = pillWidth <= width - 56;
      expect(pill.hasAttribute("data-detail-hidden")).toBe(!fits);
      if (!fits) return;
      expect(pill.hasAttribute("data-detail-text-hidden")).toBe(false);
      const [dx, dy] = pill.style.translate.split(" ").map(parseFloat);
      const x = initial.x - pane.x + dx * zoom;
      expect(x).toBeGreaterThanOrEqual(28);
      expect(x + pillWidth).toBeLessThanOrEqual(width - 28);
      if (cardX >= 28 && cardX + pillWidth <= width - 28) expect(x).toBeCloseTo(cardX);
      expect(initial.y + dy * zoom + initial.height).toBeCloseTo(300 - 18);
    });
  },
);

// Stacking visible pins can hide a scan per candidate in the frame code itself. Check both costs.
it.each(["full", "local"])("bounds Focus work as off-pane pin candidates grow (%s)", async (scope) => {
  const flush = frameProbe(undefined, scope === "local" ? ["src/canvas/FrameDetail.tsx"] : undefined);
  fixture.camera.state.view = "focus";
  const stack = vi.spyOn(frameEdges, "stackPins");
  const routes = vi.spyOn(edgeRoutes, "selectRoutes");
  const work: number[] = [],
    reads: number[] = [];
  for (const n of scope === "local" ? [128, 1024] : [64, 512]) {
    stack.mockClear();
    const nodes: FlowNode[] = Array.from({ length: n + 1 }, (_, i) => {
      const position = { x: i ? 1600 : 200, y: 300 + i * 100 };
      return {
        id: String(i),
        type: "diagram" as const,
        selected: !i,
        position,
        internals: { positionAbsolute: position },
        data: { label: String(i), stencil: "generic.service" },
      };
    });
    const edges = countingReads(nodes.slice(1).map(({ id }) => ({ id, source: "0", target: id })));
    const cards = countingReads(nodes);
    fixture.state = {
      nodes: cards.items,
      edges: edges.items,
      nodeLookup: new Map(nodes.map((n) => [n.id, n])),
      transform: [0, 0, 1],
    };
    const paths: ReturnType<typeof edgeRoutes.selectRoutes> = new Map(
      nodes.slice(1).map(({ id, position }) => [
        id,
        {
          path: `M300,336 H1600 V${position.y}`,
          points: [{ x: 300, y: 336 }, { x: 1600, y: 336 }, position],
          sourceSide: "right",
          targetSide: "top",
          ok: true,
          label: null,
        },
      ]),
    );
    routes.mockReturnValue(paths);
    const scans = [paths, fixture.state.nodeLookup].flatMap((map) => [
      vi.spyOn(map, "values"),
      vi.spyOn(map, "keys"),
      vi.spyOn(map, "entries"),
      vi.spyOn(map, Symbol.iterator),
      vi.spyOn(map, "forEach"),
    ]);
    const host = frameHost(nodes, 1000);
    const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === host) return new DOMRect(0, 0, 1000, 800);
      const { x, y } = nodes[Number(this.getAttribute("data-id"))].position;
      return new DOMRect(x, y, 100, 72);
    });
    await withFrame(host, async (mount) => {
      work.push(await flush());
      // A full scan per candidate can hide under the fixed cost of stacking the visible pins.
      const iterations = scans.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
      reads.push(edges.reads() + cards.reads() + n * iterations);
      expect(stack.mock.calls.flatMap(([pins]) => pins.map((p) => p.id))).toEqual(
        nodes.slice(1).map((node) => node.id),
      );
      const pins = mount.querySelectorAll('[data-testid^="focus-offscreen-"]');
      expect(pins.length).toBeGreaterThanOrEqual(10);
      expect(pins.length).toBeLessThan(n);
      if (process.env.OP_LOG) console.info({ n, pins: pins.length, operations: work.at(-1), reads: reads.at(-1) });
    });
    rectSpy.mockRestore();
  }
  expect(work[0]).toBeGreaterThan(0);
  expect(work[1] / work[0]).toBeLessThanOrEqual(LINEAR_LIMIT);
  expect(reads[0]).toBeGreaterThan(0);
  expect(reads[1] / reads[0]).toBeLessThanOrEqual(LINEAR_LIMIT);
});

it.each([false, true])("indexes caption blockers and batches layout (selected: %s)", async (selected) => {
  let written = false,
    barriers = 0;
  const read = () => {
    if (written) barriers++;
    written = false;
  };
  const flush = frameProbe(read);
  fixture.camera.state.view = "custom";
  const range = vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() => {
    read();
    return [] as unknown as DOMRectList;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => {
    read();
    return 0;
  });
  const work: number[] = [];
  for (const n of [64, 512]) {
    written = false;
    barriers = 0;
    range.mockClear();
    const nodes = Array.from({ length: n }, (_, i) => ({
      id: String(i),
      type: "diagram",
      selected,
      position: { x: i * 300, y: 200 },
      internals: { positionAbsolute: { x: i * 300, y: 200 } },
      measured: { width: 100, height: 72 },
      data: { label: `Service ${i}`, stencil: "service.go" },
    })) as FlowNode[];
    fixture.state = {
      nodes,
      nodeLookup: new Map(nodes.map((node) => [node.id, node])),
      edges: nodes
        .slice(1)
        .map((node, i) => ({ id: String(i), source: String(i), target: node.id, selected })) as DiagramFlowEdge[],
      transform: [0, 0, 0.75],
    };
    // The dependency's separate text run can grow only when its endpoints are active.
    const captions = fixture.state.edges.map(({ id }) => {
      const text = selected ? `<span class="fe-label-text">Call ${id}</span>` : "Caption";
      return `<svg class="react-flow__edge" data-id="${id}"><path class="fe-path"/></svg>
          <div class="fe-label" data-testid="edge-label-${id}"${selected ? ' data-dependency="true"' : ""}>${text}</div>`;
    });
    const host = frameHost(nodes, n * 300, captions.join(""));
    observeStyleWrites(host, () => {
      written = true;
    });
    const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      read();
      if (this === host) return new DOMRect(0, 0, n * 300, 800);
      const el = this as HTMLElement;
      if (el.dataset.testid?.startsWith("edge-label-"))
        return new DOMRect(Number(el.dataset.testid.slice(11)) * 225 + 30, 20, el.style.width ? 90 : 60, 22);
      return new DOMRect(Number(el.dataset.id) * 225, 200, 100, 72);
    });
    await withFrame(host, async () => {
      const operations = await flush();
      if (process.env.OP_LOG) console.info({ selected, n, barriers, ranges: range.mock.calls.length, operations });
      expect(barriers).toBeGreaterThan(0);
      expect(barriers).toBeLessThanOrEqual(12);
      expect(range).toHaveBeenCalledTimes(n - 1);
      expect(host.querySelectorAll("[data-detail-selected-edge]")).toHaveLength(selected ? n - 1 : 0);
      const labels = [...host.querySelectorAll<HTMLElement>(".fe-label")];
      expect(labels).toHaveLength(n - 1);
      expect(labels.every((el) => el.style.width === "max-content" && !el.hasAttribute("data-detail-hidden"))).toBe(
        true,
      );
      work.push(operations);
    });
    rectSpy.mockRestore();
  }
  expect(work[0]).toBeGreaterThan(0);
  expect(work[1] / work[0]).toBeLessThanOrEqual(LINEAR_LIMIT);
});

it("re-measures only the captions an edit changed and places every caption as a fresh pass would", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.camera.subscribe.mockReturnValue(() => {});
  fixture.camera.state.view = "custom";
  fixture.camera.state.mode = "edit";
  vi.stubGlobal("getComputedStyle", () => ({ fontSize: "10px", lineHeight: "12px", direction: "ltr" }));
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++seq, run);
    return seq;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  let mutate = (_records: MutationRecord[]) => {};
  const NativeMutationObserver = MutationObserver;
  vi.stubGlobal(
    "MutationObserver",
    class extends NativeMutationObserver {
      constructor(run: MutationCallback) {
        super(run);
        mutate = (records) => run(records, this);
      }
    },
  );
  const n = 64;
  const nodes = Array.from({ length: n }, (_, i) => ({
    id: String(i),
    type: "diagram",
    position: { x: i * 300, y: 200 },
    internals: { positionAbsolute: { x: i * 300, y: 200 } },
    measured: { width: 100, height: 72 },
    data: { label: `Service ${i}`, stencil: "service.go" },
  })) as FlowNode[];
  fixture.state = {
    nodes,
    nodeLookup: new Map(nodes.map((node) => [node.id, node])),
    edges: nodes
      .slice(1)
      .map((node, i) => ({ id: String(i), source: String(i), target: node.id })) as DiagramFlowEdge[],
    transform: [0, 40, 0.75],
  };
  // React's caption position: every third caption sits on a card and has to move.
  const at = (i: number) => `translate(-50%, -50%) translate(${i * 300 + (i % 3 ? 150 : 50)}px, ${i % 3 ? 60 : 210}px)`;
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: n * 225 }, clientHeight: { value: 800 } });
  host.innerHTML = `<div class="react-flow__viewport">${nodes.map((node) => `<div class="react-flow__node react-flow__node-diagram" data-id="${node.id}"></div>`).join("")}${fixture.state.edges.map((edge, i) => `<svg class="react-flow__edge" data-id="${edge.id}"><path class="fe-path"/></svg><div class="fe-label" data-testid="edge-label-${edge.id}" style="transform: ${at(i)}">Caption</div>`).join("")}</div>`;
  const labels = [...host.querySelectorAll<HTMLElement>(".fe-label")];
  const px = (value: string, pattern: RegExp) => (value.match(pattern) ?? []).slice(1, 3).map(Number);
  let labelReads = 0;
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() => {
    labelReads++;
    return [] as unknown as DOMRectList;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const [tx, ty, zoom] = fixture.state.transform;
    if (this === host) return new DOMRect(0, 0, n * 225, 800);
    const el = this as HTMLElement;
    if (el.classList.contains("fe-label")) {
      labelReads++;
      const [x, y] = px(el.style.transform, /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/);
      const [dx = 0, dy = 0] = px(el.style.translate, /(-?[\d.]+)px (-?[\d.]+)px/);
      const width = (el.textContent?.length ?? 0) * (el.style.width ? 9 : 6);
      return new DOMRect((x + dx - width / 2) * zoom + tx, (y + dy - 11) * zoom + ty, width * zoom, 22 * zoom);
    }
    return new DOMRect(Number(el.dataset.id) * 300 * zoom + tx, 200 * zoom + ty, 100 * zoom, 72 * zoom);
  });
  const snapshot = () =>
    labels.map((el) => [
      el.style.translate,
      el.style.fontSize,
      el.style.width,
      el.style.height,
      el.style.lineHeight,
      el.hasAttribute("data-detail-hidden"),
    ]);
  const flush = () =>
    act(async () => {
      await Promise.resolve();
      for (let i = 0; i < 3; i++) {
        const pending = [...frames.values()];
        frames.clear();
        for (const run of pending) run(0);
        await Promise.resolve();
      }
    });
  const mount = document.createElement("div");
  document.body.append(host, mount);
  let root = createRoot(mount);
  const render = () =>
    act(() =>
      root.render(<FrameDetail host={{ current: host }} routing={{ style: "straight", direction: "LR" }} decorate />),
    );
  /** Settles the same DOM in a new FrameDetail: no cached measurement. */
  const fresh = async () => {
    await act(() => root.unmount());
    root = createRoot(mount);
    await render();
    await flush();
    return snapshot();
  };
  const settle = async () => {
    labelReads = 0;
    mutate([{ type: "attributes", target: host, attributeName: "data-detail-measure" } as unknown as MutationRecord]);
    await flush();
    return snapshot();
  };
  try {
    await render();
    await flush();
    const first = snapshot();
    expect(first.filter(([, , width]) => width === "max-content").length).toBeGreaterThan(n / 2);
    expect(first.filter(([translate]) => translate).length).toBeGreaterThan(n / 4);
    // Nothing a caption depends on changed: no caption is restyled or measured again.
    expect(await settle()).toEqual(first);
    expect(labelReads).toBe(0);
    // An edit moves and renames one caption onto its neighbour: only that caption is measured,
    // and the neighbour it now blocks is placed again from its cached boxes.
    labels[4].style.transform = at(5);
    labels[4].textContent = "Caption renamed";
    const edited = await settle();
    expect(labelReads).toBeLessThanOrEqual(3);
    expect(edited[5]).not.toEqual(first[5]);
    expect(edited).toEqual(await fresh());
    // A pan moves every caption by the same offset: their boxes are reused, not measured.
    await settle();
    fixture.state.transform = [-37, 52, 0.75];
    const panned = await settle();
    expect(labelReads).toBe(0);
    expect(panned).toEqual(await fresh());
  } finally {
    await act(() => root.unmount());
  }
});
