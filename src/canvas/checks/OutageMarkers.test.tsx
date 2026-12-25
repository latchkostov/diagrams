// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { outageLevel, showOutageMarks, type OutageMark, type OutageMarks } from "../../checks/outageMarks";
import type { DiagramFile } from "../../model/types";
import { toFlow } from "../convert";
import { createProjection } from "../summary/project";
import { frameRoutesOf } from "../edges/frameRoute";
import { OutageMarkers } from "./OutageMarkers";

const flow = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const flow = { state: {} as Record<string, unknown>, listeners, api: { getState: () => flow.state } };
  return flow;
});
const payRoute = vi.hoisted(() => ({
  ...{ path: "M0 0L100 0", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], label: null }, // prettier-ignore
}));
vi.mock("@xyflow/react", async (real) => {
  const { useSyncExternalStore, useRef } = await import("react");
  return {
    ...(await real<object>()),
    useStoreApi: () => flow.api,
    ViewportPortal: ({ children }: { children: ReactNode }) => children,
    useStore: (select: (s: unknown) => unknown, same: (a: never, b: never) => boolean = Object.is) => {
      const last = useRef<unknown>(undefined);
      return useSyncExternalStore(
        (listener) => (flow.listeners.add(listener), () => void flow.listeners.delete(listener)),
        () => {
          const next = select(flow.state);
          return last.current !== undefined && same(last.current as never, next as never)
            ? last.current
            : (last.current = next);
        },
      );
    },
  };
});
vi.mock("../edges/useEdgeRoute", () => {
  const routes = new Map([["pay", payRoute]]);
  return { useAllRoutes: () => routes, useRoutingOptions: () => ({}) };
});

const box = { width: 700, height: 500 };
const node = (id: string, x: number, group?: string) => ({
  ...{ id, stencil: "service.node", label: id, x, y: 100 },
  ...(group && { group }),
});
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "core", label: "Core", x: 300, y: 0, ...box },
    { id: "mail", label: "Mail", x: 1300, y: 0, ...box },
  ],
  nodes: [node("web", 0), node("orders", 400, "core"), node("stock", 700, "core"), node("sender", 1400, "mail")],
  edges: [{ id: "pay", from: "web", to: "orders" }],
};
const flowOf = toFlow(shop);
const project = (collapsed: string[]) => createProjection()(flowOf.nodes, flowOf.edges, new Set(collapsed))!;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="outage-${id}"]`);
type Summary = ReturnType<typeof project>;
/** The canvas as it is with `collapsed` boundaries, and what is selected in it. */
async function draw(summary?: Summary, selected?: string) {
  const nodes = (summary?.nodes ?? flowOf.nodes).map((n) => ({ width: 200, height: 80, ...n }));
  await act(() => {
    flow.state = {
      transform: [0, 0, 1],
      nodeLookup: new Map(nodes.map((n) => [n.id, { ...n, internals: { positionAbsolute: n.position } }])),
      nodes: nodes.map((n) => ({ ...n, selected: n.id === selected })),
      edges: flowOf.edges.map((e) => ({ ...e, selected: e.id === selected })),
    };
    flow.listeners.forEach((listener) => listener());
    root.render(<OutageMarkers summary={summary} />);
  });
}
const pick = vi.fn();
const show = (marks: OutageMark[], over: Partial<OutageMarks> = {}) =>
  act(() => showOutageMarks({ kind: "component", open: null, marks, pick, ...over }));
const mark = (id: string, number: number, level: OutageMark["level"] = 1): OutageMark => ({
  ...{ id, number, level, share: `${100 - number}%` },
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  pick.mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  showOutageMarks(null);
  container.remove();
  vi.unstubAllGlobals();
});

it("marks each component of the list with its number and share, stronger for worse, and nothing without a list", async () => {
  await draw();
  expect(at("marks")).toBeNull();
  await show([mark("orders", 1, 4), mark("stock", 2, 2)], { open: "stock" });
  expect(at("tag-orders")!.textContent).toBe("199%");
  expect(at("band-orders")!.dataset.level).toBe("4");
  expect(at("band-stock")!.dataset.level).toBe("2");
  expect([at("band-stock")!.dataset.open, at("band-orders")!.dataset.open]).toEqual(["true", undefined]);
  expect(at("tag-sender")).toBeNull();
  // The list says it in words.
  expect(at("marks")!.getAttribute("aria-hidden")).toBe("true");
  await act(() => showOutageMarks(null));
  expect(at("marks")).toBeNull();
});

it("marks boundaries and connections as what they are", async () => {
  await draw();
  await show([mark("core", 1)], { kind: "boundary" });
  expect(at("band-group:core")!.dataset.shape).toBe("boundary");
  await show([mark("pay", 1)], { kind: "connection" });
  expect(at("band-pay")!.querySelector("path")!.getAttribute("d")).toBe("M0 0L100 0");
});

it("a collapsed boundary has the worst of what's in it, or the open one, and says how many more", async () => {
  await draw(project(["core"]));
  await show([mark("sender", 1, 4), mark("orders", 2, 3), mark("stock", 3, 1)]);
  const card = () => at("tag-group:core")!;
  expect(card().textContent).toBe("298%+1");
  expect(card().dataset.shape).toBe("card");
  await show([mark("sender", 1, 4), mark("orders", 2, 3), mark("stock", 3, 1)], { open: "stock" });
  expect(card().textContent).toBe("397%+1");
  // It stays as strong as the worst in it.
  expect(card().dataset.level).toBe("3");
  expect(at("tag-orders")).toBeNull();
  await show([mark("core", 1, 4)], { kind: "boundary" });
  expect(card().textContent).toBe("199%");
});

it("what's selected on the canvas opens its row, once, and not over the one that's open in the same card", async () => {
  const marks = [mark("orders", 1), mark("stock", 2)];
  await draw();
  await show(marks, { open: "orders" });
  expect(pick).not.toHaveBeenCalled();
  await draw(undefined, "stock");
  expect(pick.mock.calls).toEqual([["stock"]]);
  // Another row opened by hand, with the same selection.
  await show(marks, { open: "orders" });
  await draw(undefined, "stock");
  expect(pick).toHaveBeenCalledTimes(1);
  // Without a mark there's nothing to open.
  await draw(undefined, "web");
  expect(pick).toHaveBeenCalledTimes(1);
  await show(marks, { open: "stock" });
  await draw(project(["core"]), "group:core");
  expect(pick).toHaveBeenCalledTimes(1);
});

it("far out, only the ten worst and the open one have a number", async () => {
  await draw();
  const many = Array.from({ length: 10 }, (_, i) => mark(`other-${i}`, i + 1));
  await show([...many, mark("orders", 11), mark("stock", 12)], { open: "stock" });
  expect(at("tag-orders")).not.toBeNull();
  await act(() => {
    flow.state = { ...flow.state, transform: [0, 0, 0.2] };
    flow.listeners.forEach((listener) => listener());
  });
  expect(at("tag-orders")).toBeNull();
  expect(at("band-orders")).not.toBeNull();
  expect(at("tag-stock")).not.toBeNull();
});

it("a close-up: nothing around what it leaves out, and a connection is marked where it's drawn", async () => {
  const pane = container.appendChild(document.createElement("div"));
  pane.innerHTML = `<div data-id="orders"></div>`;
  await draw();
  await act(() => {
    flow.state = { ...flow.state, domNode: pane };
    flow.listeners.forEach((listener) => listener());
  });
  await show([mark("orders", 1), mark("stock", 2)]);
  expect(at("band-orders")).not.toBeNull();
  await act(async () => {
    pane.firstElementChild!.toggleAttribute("data-detail-hidden", true);
    await new Promise((done) => setTimeout(done));
  });
  expect([at("band-orders"), at("tag-orders")]).toEqual([null, null]);
  expect(at("band-stock")).not.toBeNull();

  await show([mark("pay", 1)], { kind: "connection" });
  const displayed = { ...payRoute, path: "M0 9L50 9", points: [{ x: 0, y: 9 }, { x: 50, y: 9 }] }; // prettier-ignore
  await act(() =>
    frameRoutesOf(flow.api as never).publish(new Map([["pay", { natural: payRoute, displayed }]]) as never),
  );
  expect(at("band-pay")!.querySelector("path")!.getAttribute("d")).toBe("M0 9L50 9");
  expect(at("tag-pay")!.style.transform).toContain("translate(25px, 9px)");
  await act(() => frameRoutesOf(flow.api as never).publish(undefined));
});

it("has four strengths, by quarters", () => {
  expect([null, 0, 0.4, 24, 25, 50, 75, 100].map(outageLevel)).toEqual([1, 1, 1, 1, 2, 3, 4, 4]);
});
