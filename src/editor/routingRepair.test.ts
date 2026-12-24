// "Remove from route table", after an edit was refused: the edit runs again on what the diagram is by then, whatever
// command it was. The rule is in docs/design-review/2026-12-24-use-editor-split-4.md.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { isDiagramNode, type DiagramFlowEdge, type DiagramFlowNode, type FlowNode } from "../canvas/types";
import { t } from "../i18n";
import * as toasts from "../interop/ui/toast";
import { ROUTING_TABLE, routingFixture } from "../lab/routingFixture";
import type { RouteTable } from "../model/requestRouting";
import type { DiagramFile } from "../model/types";
import { editorHarness } from "../test/editorHarness";
import { makePayload } from "./clipboard";
import type { EditorApi } from "./types";
import type { EditorDeps } from "./useEditor";

/** The routing fixture with a free card and a boundary; `broken`: a peer took a line the gateway's table names. */
const file = (broken = false): DiagramFile => {
  const d = routingFixture();
  d.nodes.push({ id: "spare", stencil: "generic.service", label: "Spare", x: 0, y: 700 });
  d.groups = [{ id: "g", label: "Zone", x: 0, y: 1000, width: 600, height: 400 }];
  if (broken) d.edges = d.edges.filter((e) => e.id !== "kong-orders");
  return d;
};

function open(d: DiagramFile) {
  const h = editorHarness(d);
  const steps: string[] = [];
  const step = (name: string) => (tag?: string) => void steps.push(`${name} ${tag}`);
  Object.assign(h.deps.history, { hint: step("hint"), begin: step("begin"), end: step("end") });
  Object.assign(h.deps, { setEditing: () => {}, setMeta: (update: unknown) => meta(update) });
  const meta = (update: unknown) =>
    void (h.deps.meta = typeof update === "function" ? update(h.deps.meta) : (update as EditorDeps["meta"]));
  h.commit();
  const card = (id: string) => h.nodes().find((n) => n.id === id);
  /** Changes made some other way: a drag, a peer. */
  const change = (id: string, to: (n: FlowNode) => FlowNode) => {
    h.setNodes((ns) => ns.map((n) => (n.id === id ? to(n) : n)));
    h.commit();
  };
  return {
    ...h,
    steps,
    card,
    change,
    data: (id: string) => card(id)!.data as Record<string, unknown> & { props?: Record<string, unknown> },
    line: (id: string) => h.edges().find((e) => e.id === id),
    targets: (id = "kong") =>
      ((card(id) as DiagramFlowNode).data.props!.routeTable as RouteTable).rules.flatMap((r) =>
        r.targets.map((x) => x.edgeId),
      ),
    /** Another card and name, a drag and a line's label: what the person did before they clicked. */
    later: () => {
      const late = { ...card("spare")!, id: "late", selected: true, position: { x: 2000, y: 2000 } } as FlowNode;
      h.setNodes((ns) => [
        ...ns.map((n) => {
          if (n.id === "app") return { ...n, data: { ...n.data, label: "Renamed" } } as FlowNode;
          return n.id === "search" ? { ...n, position: { x: 777, y: 240 } } : n;
        }),
        late,
      ]);
      h.setEdges((es) =>
        es.map((e) =>
          e.id === "kong-canary" ? ({ ...e, data: { ...e.data, label: "later" } } as DiagramFlowEdge) : e,
        ),
      );
      h.commit();
    },
  };
}
type Editor = ReturnType<typeof open>;

let toast: MockInstance<typeof toasts.notify>;
beforeEach(() => void (toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0)));
afterEach(() => vi.restoreAllMocks());
const offers = () => toast.mock.calls.filter(([, o]) => o?.action?.testId === "toast-routing-repair");
const settled = () => vi.dynamicImportSettled();
const click = () => offers().at(-1)![1]!.action!.run();
const OVERTAKEN = t("route.editOvertaken");
const said = () => toast.mock.calls.map(([text]) => text);

const others = (h: Editor) =>
  h
    .nodes()
    .filter((n) => ![...file().nodes.map((x) => x.id), "late", "group:g"].includes(n.id))
    .map((n) => n.id);
const between = (h: Editor, from: string, to: string) =>
  h.edges().filter((e) => e.source === from && e.target === to).length;
const inside = (h: Editor, id: string) => h.data(id).group === "g";

/** Every command the document can refuse for a route table: whether it needs a broken one, the edit, and its result. */
const COMMANDS: [string, boolean, (api: EditorApi) => unknown, (h: Editor) => unknown][] = [
  [
    "updateNode",
    false,
    (api) => api.updateNode("orders", { stencil: "k8s.configmap" }),
    (h) => h.data("orders").stencil === "k8s.configmap",
  ],
  [
    "updateNodes",
    false,
    (api) => api.updateNodes(["orders"], { stencil: "k8s.configmap" }),
    (h) => h.data("orders").stencil === "k8s.configmap",
  ],
  ["deleteElements", false, (api) => api.deleteElements({ nodeIds: ["orders"] }), (h) => !h.card("orders")],
  [
    "updateEdges",
    false,
    (api) => api.updateEdges(["kong-orders"], { relation: "depends" }),
    (h) => h.line("kong-orders")!.data!.relation === "depends",
  ],
  [
    "setEdgeProps",
    false,
    (api) => api.setEdgeProps("kong-orders", { dlq: true }),
    (h) => h.line("kong-orders")!.data!.props!.dlq,
  ],
  [
    "reconnectEdge",
    false,
    (api) => api.reconnectEdge("kong-orders", "source", "app"),
    (h) => between(h, "app", "orders") === 1 && !between(h, "kong", "orders"),
  ],
  ["setNodesProps", true, (api) => api.setNodesProps(["app"], { note: 1 }), (h) => h.data("app").props!.note === 1],
  [
    "insertIntoEdge",
    true,
    (api) => api.insertIntoEdge("app-kong", "spare"),
    (h) => between(h, "app", "spare") && between(h, "spare", "kong") && !between(h, "app", "kong"),
  ],
  [
    "insertNode",
    true,
    (api) => api.insertNode("app-kong", "generic.service"),
    (h) => between(h, "app", others(h)[0]) && between(h, others(h)[0], "kong") && !between(h, "app", "kong"),
  ],
  ["addNode", true, (api) => api.addNode("generic.service"), (h) => h.card(others(h)[0])!.selected],
  ["addAnnotation", true, (api) => api.addAnnotation("note"), (h) => h.card(others(h)[0])!.type === "annotation"],
  [
    "createConnected",
    true,
    (api) => api.createConnected({ from: "search", stencil: "generic.service" }),
    (h) => between(h, "search", others(h)[0]) === 1,
  ],
  [
    "createConnected, a shape",
    true,
    (api) => api.createConnected({ from: "search", shape: "doc" }),
    (h) => between(h, "search", others(h)[0]) === 1,
  ],
  [
    "pastePayload",
    true,
    (api) => api.pastePayload(makePayload(file(), ["spare"])!),
    (h) => h.data(others(h)[0]).label === "Spare",
  ],
  // The copy has what its original is called by now.
  ["duplicate", true, (api) => api.duplicate({ nodeIds: ["app"] }), (h) => h.data(others(h)[0]).label === "Renamed"],
  [
    "duplicateInPlace",
    true,
    (api) => api.duplicateInPlace({ nodeIds: ["app"] }),
    (h) => h.data(others(h)[0]).label === "Renamed" && h.card(others(h)[0])!.position.y !== h.card("app")!.position.y,
  ],
  ["moveIntoBoundary", true, (api) => api.moveIntoBoundary(["spare"], "g"), (h) => inside(h, "spare")],
  ["transferBoundary", true, (api) => api.transferBoundary(["spare"], "g"), (h) => inside(h, "spare")],
];

describe("an accepted repair", () => {
  it.each(COMMANDS)("runs %s on the diagram as it is at the click", async (name, broken, act, done) => {
    const h = open(file(broken));
    const before = [h.nodes(), h.edges()];
    await act(h.api);
    await settled();
    expect(offers()).toHaveLength(1);
    expect(h.steps).toEqual([]);
    expect([h.nodes(), h.edges()]).toEqual(before);

    h.later();
    click();
    expect(done(h)).toBeTruthy();
    expect(h.targets()).toEqual(["kong-canary", "kong-search"]);
    // Everything done in between is still there.
    expect(h.data("app").label).toBe("Renamed");
    expect(h.card("search")!.position.x).toBe(777);
    expect(h.card("late")).toBeDefined();
    expect(h.line("kong-canary")!.data!.label).toBe("later");
    expect(said()).not.toContain(OVERTAKEN);
    // One step, that nothing typed before it can be in; a new card's stays open for its name.
    const creates = /^(add|insertNode|create)/.test(name);
    expect(h.steps).toEqual([expect.stringMatching(creates ? /^begin new:.+$/ : /^hint repair:\d+$/)]);
    const ids = [...h.nodes(), ...h.edges()].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);

    // Nothing is left to do for a second click, or it was only ever about what is new.
    const after = [h.nodes().length, h.edges().length];
    if (!others(h).length) {
      h.commit();
      click();
      expect(said()).toContain(OVERTAKEN);
      expect([h.nodes().length, h.edges().length]).toEqual(after);
    }
  });

  const refuse = async (
    d = file(),
    act = (api: EditorApi) => api.updateNode("orders", { stencil: "k8s.configmap" }),
  ) => {
    const h = open(d);
    act(h.api);
    await settled();
    expect(offers()).toHaveLength(1);
    return h;
  };
  /** The click changes nothing and says why. */
  const overtaken = (h: Editor) => {
    const before = [h.nodes(), h.edges(), h.deps.meta];
    const toasts = said().length;
    click();
    expect(said()).toHaveLength(toasts + 1);
    expect([h.nodes(), h.edges(), h.deps.meta]).toEqual(before);
    expect(said().at(-1)).toBe(OVERTAKEN);
    expect(h.steps).toEqual([]);
  };

  it("does nothing once the card is gone", async () => {
    const h = await refuse();
    h.setNodes((ns) => ns.filter((n) => n.id !== "orders"));
    h.setEdges((es) => es.filter((e) => e.target !== "orders"));
    h.commit();
    overtaken(h);
  });

  it("does nothing once the line, or what it was to join, is gone", async () => {
    const h = await refuse(file(), (api) => void api.reconnectEdge("kong-orders", "source", "app"));
    h.setEdges((es) => es.filter((e) => e.id !== "kong-orders"));
    h.commit();
    overtaken(h);
    toast.mockClear();
    const g = await refuse(file(), (api) => void api.reconnectEdge("kong-orders", "source", "spare"));
    g.setNodes((ns) => ns.filter((n) => n.id !== "spare"));
    g.commit();
    overtaken(g);
  });

  it("doesn't overwrite a stencil chosen since", async () => {
    const h = await refuse();
    h.change("orders", (n) => ({ ...n, data: { ...n.data, stencil: "generic.worker" } }) as FlowNode);
    overtaken(h);
  });

  it("keeps the rest of a card it changes: its name, its place and its settings", async () => {
    const h = await refuse();
    h.change(
      "orders",
      (n) =>
        ({
          ...n,
          position: { x: 900, y: 0 },
          data: { ...n.data, description: "Mine", props: { ...(n.data as { props: object }).props, mine: 1 } },
        }) as FlowNode,
    );
    click();
    expect(h.data("orders")).toMatchObject({ stencil: "k8s.configmap", description: "Mine" });
    expect(h.card("orders")!.position.x).toBe(900);
  });

  it("deletes a card renamed since, but not a line that joins something else by now", async () => {
    const h = await refuse(file(), (api) => api.deleteElements({ nodeIds: ["orders"] }));
    h.change("orders", (n) => ({ ...n, data: { ...n.data, label: "Orders 2" } }) as FlowNode);
    click();
    expect(h.card("orders")).toBeUndefined();
    toast.mockClear();
    const g = await refuse(file(), (api) => api.deleteElements({ edgeIds: ["kong-orders"] }));
    g.setEdges((es) => es.map((e) => (e.id === "kong-orders" ? { ...e, target: "spare" } : e)));
    g.commit();
    overtaken(g);
    toast.mockClear();
    const f = await refuse(file(), (api) => api.deleteElements({ edgeIds: ["kong-orders"] }));
    f.setEdges((es) => es.map((e) => (e.id === "kong-orders" ? { ...e, source: "spare" } : e)));
    f.commit();
    overtaken(f);
  });

  it("doesn't move a card dragged somewhere else since", async () => {
    const h = open(file(true));
    await h.api.moveIntoBoundary(["spare"], "g");
    await settled();
    h.change("spare", (n) => ({ ...n, position: { x: 3000, y: 3000 } }));
    overtaken(h);
  });

  it("changes one setting next to others changed since, but not one set or taken away since", async () => {
    const note = (h: Editor, to: object) =>
      h.change("app", (n) => ({ ...n, data: { ...n.data, props: { ratePerSec: 7, ...to } } }) as FlowNode);
    const h = await refuse(file(true), (api) => api.setNodesProps(["app"], { note: 1 }));
    note(h, {});
    click();
    expect(h.data("app").props).toEqual({ ratePerSec: 7, note: 1 });
    toast.mockClear();
    const g = await refuse(file(true), (api) => api.setNodesProps(["app"], { note: 1 }));
    note(g, { note: 2 });
    overtaken(g);
    toast.mockClear();
    const rate = await refuse(file(true), (api) => api.setNodesProps(["app"], { ratePerSec: 5 }));
    rate.change("app", (n) => ({ ...n, data: { ...n.data, props: {} } }) as FlowNode);
    overtaken(rate);
  });

  it("just makes the edit when the table was repaired by hand", async () => {
    const h = await refuse();
    const table = structuredClone(ROUTING_TABLE);
    table.rules.shift();
    h.change("kong", (n) => ({ ...n, data: { ...n.data, props: { routeTable: table } } }) as FlowNode);
    click();
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(h.targets()).toEqual(["kong-search"]);
    expect(offers()).toHaveLength(1);
  });

  it("asks again when more would go from the tables than it offered", async () => {
    const h = await refuse();
    const table = structuredClone(ROUTING_TABLE);
    // By now a rule sends to Orders only, and would go with it.
    table.rules.push({ ...table.rules[1], id: "only", targets: [{ edgeId: "kong-orders", weight: 1 }] });
    h.change("kong", (n) => ({ ...n, data: { ...n.data, props: { routeTable: table } } }) as FlowNode);
    const before = [h.nodes(), h.edges()];
    click();
    await settled();
    expect([h.nodes(), h.edges()]).toEqual(before);
    expect(said()).toEqual([0, 1].map((rules) => t("routing.targetsGone", { routers: "Gateway", rules })));
    click();
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(h.targets()).toEqual(["kong-canary", "kong-search"]);
  });

  it("asks again when another router's table would lose a target too", async () => {
    const d = file();
    d.edges.push({ id: "canary-orders", from: "canary", to: "orders", kind: "sync" });
    const h = await refuse(d);
    const routeTable: RouteTable = { rules: [], default: { targets: [{ edgeId: "canary-orders", weight: 1 }] } };
    h.change("canary", (n) => ({ ...n, data: { ...n.data, stencil: "kong", props: { routeTable } } }) as FlowNode);
    click();
    await settled();
    expect(h.data("orders").stencil).toBe("generic.service");
    expect(said().at(-1)).toBe(t("routing.targetsGone", { routers: "Gateway, Orders canary", rules: 0 }));
  });

  it("does nothing, and says nothing, once its canvas is gone for another diagram", async () => {
    const h = await refuse();
    h.close();
    const before = [h.nodes(), h.edges()];
    click();
    expect([h.nodes(), h.edges()]).toEqual(before);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("goes through when the edits made since turned an example into a copy", async () => {
    const h = await refuse();
    h.later();
    Object.assign(h.deps, { slug: "copy", documentId: "copy" });
    h.close(); // Each render hands the editor over, as React runs its effects.
    h.commit();
    click();
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(h.data("app").label).toBe("Renamed");
  });

  it("keeps the routes added since when a paste brings its own", async () => {
    const other = routingFixture();
    other.planning!.requestRoutes!.push({ id: "extra", address: { method: "PUT", path: "/extra" } });
    other.nodes[0].props!.trafficMix = { mode: "shares", entries: [{ routeId: "extra", share: 1 }] };
    const h = await refuse(file(true), (api) => api.pastePayload(makePayload(other, ["app"])!));
    const { planning } = h.deps.meta;
    const mine = { id: "mine", address: { method: "GET" as const, path: "/mine" } };
    h.deps.meta = {
      ...h.deps.meta,
      title: "Later",
      planning: { ...planning!, requestRoutes: [...planning!.requestRoutes!, mine] },
    };
    h.commit();
    click();
    const paths = h.deps.meta.planning!.requestRoutes!.map((r) => r.address.path);
    expect(paths).toEqual(expect.arrayContaining(["/mine", "/extra"]));
    expect(h.deps.meta.title).toBe("Later");
  });

  it("pastes beside what was put there since", async () => {
    const h = await refuse(file(true), (api) => api.pastePayload(makePayload(file(), ["spare"])!, { x: 3000, y: 0 }));
    h.setNodes((ns) => [...ns, { ...h.card("spare")!, id: "late", position: { x: 3000, y: 0 } } as FlowNode]);
    h.commit();
    click();
    const { x, y } = h.card(others(h)[0])!.position;
    expect(Math.abs(x - 3000) >= 220 || Math.abs(y) >= 72).toBe(true);
  });

  it("runs a command of several edits again as a whole, repairing only the first", async () => {
    const h = open(file(true));
    const made = h.api.asOne(() => {
      const id = h.api.addNode("generic.service");
      if (id) h.api.updateNode(id, { label: "Named" }, { merge: "name" });
      return id;
    });
    expect(made).toBeNull();
    await settled();
    expect(offers()).toHaveLength(1);
    click();
    expect(h.data(others(h)[0]).label).toBe("Named");
    expect(h.steps).toEqual([`begin new:${others(h)[0]}`, "hint name"]);
    // The next edit is a command of its own.
    toast.mockClear();
    h.api.deleteElements({ edgeIds: ["kong-canary"] });
    await settled();
    click();
    expect(h.line("kong-canary")).toBeUndefined();
    expect(others(h)).toHaveLength(1);
  });

  it("says no once to a stencil added after a card, and adds none loose", async () => {
    const h = open(file(true));
    h.api.select({ nodeIds: ["search"] });
    expect(h.api.addStencil("generic.service")).toBeNull();
    await settled();
    expect(toast).toHaveBeenCalledOnce();
    expect(others(h)).toEqual([]);
  });

  it("gives a new card an id nothing has taken since", async () => {
    const h = open(file(true));
    const ids = ["made", "made", "other"];
    h.deps.newId = (base) => (base === "e" ? "line" : ids.shift()!);
    h.commit();
    h.api.addNode("generic.service");
    await settled();
    h.setNodes((ns) => [...ns, { ...h.card("spare")!, id: "made" } as FlowNode]);
    h.commit();
    ids.shift();
    click();
    expect(others(h)).toEqual(["made", "other"]);
  });

  it("is only for the edit it was offered for, not for the next one", async () => {
    const h = await refuse(file(), (api) => void api.reconnectEdge("kong-orders", "source", "spare"));
    h.setNodes((ns) => ns.filter((n) => n.id !== "spare"));
    h.commit();
    overtaken(h);
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    await settled();
    expect(h.line("kong-orders")).toBeDefined();
    expect(offers()).toHaveLength(2);
  });
});

it("still says why when the offer can't be loaded", async () => {
  vi.resetModules();
  vi.doMock("./routingRepair", () => {
    throw new Error("offline");
  });
  const notify = vi.spyOn(await import("../interop/ui/toast"), "notify").mockImplementation(() => 0);
  const { editorHarness: fresh } = await import("../test/editorHarness");
  const h = fresh(file());
  h.api.deleteElements({ edgeIds: ["kong-orders"] });
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  expect(notify.mock.calls[0][1]).toEqual({ kind: "error" });
  expect(h.edges().some((e) => e.id === "kong-orders")).toBe(true);
  vi.doUnmock("./routingRepair");
});

it("still says why when there is no offer to make", async () => {
  // A rule that sends nowhere names no line to take out.
  const h = open(file());
  h.api.setNodeProps("kong", { routeTable: { rules: [{ id: "x", match: {}, targets: [] }] } });
  await settled();
  expect(offers()).toEqual([]);
  expect(toast).toHaveBeenCalledOnce();
  expect(toast.mock.calls[0][1]).toEqual({ kind: "error" });
  expect(h.nodes().filter(isDiagramNode)).toHaveLength(6);
});
