// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Finding } from "../../checks/types";
import type { DiagramFile } from "../../model/types";
import { toFlow } from "../convert";
import { createProjection } from "../summary/project";
import { DrawnMarkers } from "./ChecksMarkers";
import { summarizeResult } from "./useChecks";

const flow = vi.hoisted(() => ({ state: {} as Record<string, unknown>, listeners: new Set<() => void>() }));
const texts = vi.hoisted(() => ({ made: 0 }));
vi.mock("@xyflow/react", async (real) => {
  const { useSyncExternalStore, useRef } = await import("react");
  return {
    ...(await real<object>()),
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
  const routes = new Map([
    ["rolled:group:orders>group:mail:async", { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }], // prettier-ignore
  ]);
  return { useAllRoutes: () => routes, useRoutingOptions: () => ({}) };
});
vi.mock("../../checks/presentation", () => ({ presentFinding: (f: Finding) => (texts.made++, f) }));

const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", x: 300, y: 0, width: 1700, height: 500 },
    { id: "mail", label: "", x: 2300, y: 0, width: 700, height: 500 },
  ],
  nodes: [
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 900, y: 200, group: "orders" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "", x: 2400, y: 300, group: "mail" },
    { id: "plain", stencil: "service.node", label: "", x: 0, y: 900 },
  ],
  annotations: [{ id: "shape", kind: "shape", shape: "ellipse", text: "", x: 0, y: 1500, width: 100, height: 60 }],
  edges: [
    { id: "a-s", from: "api", to: "sender" },
    { id: "j-l", from: "jobs", to: "log" },
    { id: "p-o", from: "plain", to: "api" },
    { id: "p-j", from: "plain", to: "jobs" },
    { id: "s-o", from: "shape", to: "api" },
    { id: "s-j", from: "shape", to: "jobs" },
  ],
};
const finding = (id: string, elements: string[], severity: Finding["severity"] = "warning"): Finding => ({
  ...{ id, elements, severity, target: elements[0], rule: "no-reader" as const },
  ...{ title: `Title ${id}`, message: id, rationale: id },
});
const { nodes, edges } = toFlow(shop);
const summary = createProjection()(nodes, edges, new Set(["orders", "mail"]))!;
const LINE = "rolled:group:orders>group:mail:async";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onFilter = vi.fn();
const numbers = new Map(["a", "b", "c"].map((id, i) => [id, i + 1]));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const at = summary.nodes.map((n) => [n.id, { ...n, internals: { positionAbsolute: n.position } }] as const);
  flow.state = { transform: [0, 0, 1], nodeLookup: new Map(at) };
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const show = (findings: Finding[], selected: string | null = null) => {
  const { byElement } = summarizeResult({ findings, ignored: [], off: [], ran: [] });
  const props = { byElement, hot: null, selected, numbers, summary, onSelect: vi.fn(), onFilter };
  return act(() => root.render(<DrawnMarkers {...props} />));
};
const count = (id: string) => container.querySelector<HTMLElement>(`[data-testid="check-count-${id}"]`)!;

it("says how many are in a card, the selected one too, and looks like the ones it counts", async () => {
  await show([finding("a", ["api"]), finding("b", ["jobs"], "suggestion")], "a");
  const badge = count("group:orders");
  expect(badge.textContent).toMatch(/\+1$/);
  expect(badge.getAttribute("aria-label")).toBe("2 findings in Orders: Title a\nTitle b");
  // The warning has its number: what's left is a suggestion.
  expect(badge.dataset.severity).toBe("suggestion");
  expect(badge.textContent).not.toContain("⚠");
  await show([finding("a", ["api"]), finding("b", ["jobs"], "suggestion")], "b");
  expect(count("group:orders").dataset.severity).toBe("warning");
  expect(count("group:orders").textContent).toContain("⚠");
});

it("makes its texts once per change, and only places them while the canvas moves", async () => {
  await show([finding("a", ["api"]), finding("b", ["a-s", "j-l"])]);
  const before = container.innerHTML;
  texts.made = 0;
  for (let i = 1; i <= 20; i++)
    await act(() => {
      flow.state = { ...flow.state, transform: [i * 10, 0, 1 + i / 100] };
      flow.listeners.forEach((listener) => listener());
    });
  expect(texts.made).toBe(0);
  // It did follow: a line's mark keeps its distance on screen.
  expect(container.innerHTML).not.toBe(before);
});

it("names a filter as the canvas names what it is about", async () => {
  expect(summary.nameOf("group:mail")).toBe("Untitled boundary");
  const name = (id: string) => summary.insideOf(id)!(shop)!.name;
  expect(name(LINE)).toBe("Orders → Untitled boundary");
  expect(name("rolled:plain>group:orders:async")).toBe("plain → Orders");
  expect(name("rolled:shape>group:orders:async")).toBe("Ellipse → Orders");
  await show([finding("b", ["a-s", "j-l"])]);
  await act(() => count(LINE).click());
  expect(onFilter).toHaveBeenCalledWith(LINE, expect.any(Function));
  expect(onFilter.mock.lastCall![1](shop).name).toBe("Orders → Untitled boundary");
});
