// "Remove from route table", after an edit was refused: the edit runs again on what the diagram is by then, whatever
// command it was. The rule is in docs/design-review/2026-12-24-use-editor-split-4.md.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { toFlow } from "../canvas/convert";
import { isDiagramNode, type DiagramFlowEdge, type DiagramFlowNode, type FlowNode } from "../canvas/types";
import { t } from "../i18n";
import * as toasts from "../interop/ui/toast";
import { kedaFixture } from "../lab/kedaFixture";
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
  Object.assign(h.deps, { setEditing: () => {}, rename: () => {}, setMeta: (update: unknown) => meta(update) });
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

    // A second click does nothing more: no second copy, no message.
    h.commit();
    const after = [h.nodes(), h.edges()];
    const messages = said();
    click();
    expect([h.nodes(), h.edges()]).toEqual(after);
    expect(said()).toEqual(messages);
  });

  /** A peer takes another line of the table: the offer isn't enough any more. */
  const cutSearch = (h: Editor) => {
    h.setEdges((es) => es.filter((e) => e.id !== "kong-search"));
    h.commit();
  };
  /** The click is refused, with a new offer. */
  const refusedAgain = async (h: Editor) => {
    const [before, offered] = [[h.nodes(), h.edges(), h.deps.meta], offers().length];
    click();
    await settled();
    expect(offers()).toHaveLength(offered + 1);
    expect([h.nodes(), h.edges(), h.deps.meta]).toEqual(before);
    expect(h.steps).toEqual([]);
  };

  it.each(COMMANDS)("runs %s on the diagram as it is at the click of a second offer", async (_, broken, act, done) => {
    const h = open(file(broken));
    await act(h.api);
    await settled();
    cutSearch(h);
    await refusedAgain(h);
    h.later();
    h.setEdges((es) => [...es, { ...h.line("app-kong")!, id: "late-line", target: "late" }]);
    h.commit();
    click();
    expect(done(h)).toBeTruthy();
    expect(h.targets()).toEqual(["kong-canary"]);
    expect(h.card("late")).toBeDefined();
    expect(h.line("late-line")).toBeDefined();
    expect(h.data("app").label).toBe("Renamed");
    expect(h.card("search")!.position.x).toBe(777);
    expect(said()).not.toContain(OVERTAKEN);
    expect(h.steps).toHaveLength(1);
  });

  it("gives a card refused twice an id nothing has taken since", async () => {
    const taken = open(file()).api.addNode("generic.service")!;
    const h = open(file(true));
    h.api.addNode("generic.service");
    await settled();
    cutSearch(h);
    await refusedAgain(h);
    h.setNodes((ns) => [...ns, { ...h.card("spare")!, id: taken } as FlowNode]);
    h.commit();
    click();
    expect(others(h)).toHaveLength(2);
    expect(new Set(others(h)).size).toBe(2);
  });

  it("brings the routes of a paste refused twice, next to those added since", async () => {
    const other = routingFixture();
    other.planning!.requestRoutes!.push({ id: "extra", address: { method: "PUT", path: "/extra" } });
    other.nodes[0].props!.trafficMix = { mode: "shares", entries: [{ routeId: "extra", share: 1 }] };
    const h = await refuse(file(true), (api) => api.pastePayload(makePayload(other, ["app"])!));
    cutSearch(h);
    await refusedAgain(h);
    h.deps.meta = { ...h.deps.meta, title: "Later" };
    h.commit();
    click();
    expect(h.deps.meta.title).toBe("Later");
    expect(h.deps.meta.planning!.requestRoutes!.map((r) => r.address.path)).toContain("/extra");
  });

  it("runs a command of several edits again as a whole when it was refused twice", async () => {
    const h = open(file(true));
    const done = vi.fn();
    h.api.asOne(() => {
      const id = h.api.addNode("generic.service");
      if (!id) return;
      h.api.updateNode(id, { label: "Named" });
      h.api.connect(id, "search");
      done();
    });
    await settled();
    cutSearch(h);
    await refusedAgain(h);
    h.later();
    click();
    const [id] = others(h);
    expect(h.data(id).label).toBe("Named");
    expect(between(h, id, "search")).toBe(1);
    expect(h.card("late")).toBeDefined();
    expect(done).toHaveBeenCalledOnce();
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

  it.each<[string, (n: FlowNode) => object]>([
    ["renamed", (n) => ({ data: { ...n.data, label: "Orders 2" } })],
    ["moved", () => ({ position: { x: 0, y: 0 } })],
    ["given another stencil", (n) => ({ data: { ...n.data, stencil: "generic.worker" } })],
    ["given a setting", (n) => ({ data: { ...n.data, props: { note: 1 } } })],
    ["turned from a note into a shape", (n) => ({ type: "annotation", data: { ...n.data, kind: "shape" } })],
  ])("doesn't delete a card %s since", async (_, to) => {
    const h = open(file());
    if (_.includes("note")) h.change("orders", (n) => ({ ...n, data: { ...n.data, kind: "note" } }) as FlowNode);
    h.api.deleteElements({ nodeIds: ["orders"] });
    await settled();
    h.change("orders", (n) => ({ ...n, ...to(n) }) as FlowNode);
    overtaken(h);
  });

  it.each(["source", "target"])("doesn't delete a line whose %s is another card by now", async (end) => {
    const h = await refuse(file(), (api) => api.deleteElements({ edgeIds: ["kong-orders"] }));
    h.setEdges((es) => es.map((e) => (e.id === "kong-orders" ? { ...e, [end]: "spare" } : e)));
    h.commit();
    overtaken(h);
  });

  it("doesn't delete a new card that got the deleted one's id", async () => {
    const id = open(file()).api.addNode("generic.service")!;
    const d = file();
    d.nodes.push({ id, stencil: "generic.service", label: "Old", x: 900, y: 900 });
    d.edges.push({ id: "kong-old", from: "kong", to: id, kind: "sync" });
    (d.nodes.find((n) => n.id === "kong")!.props!.routeTable as RouteTable).rules[0].targets[0].edgeId = "kong-old";
    const h = await refuse(d, (api) => api.deleteElements({ nodeIds: [id] }));
    h.api.reconnectEdge("kong-old", "target", "spare");
    h.commit();
    h.api.deleteElements({ nodeIds: [id] });
    h.commit();
    expect(h.api.addNode("generic.service")).toBe(id);
    h.commit();
    h.steps.length = 0;
    overtaken(h);
  });

  it("doesn't delete a line made since, on a card that is as it was", async () => {
    // It was deleted and added again: a copy of it, with a line of its own.
    const h = await refuse(file(), (api) => api.deleteElements({ nodeIds: ["spare"], edgeIds: ["kong-orders"] }));
    h.change("spare", (n) => ({ ...n }));
    h.api.connect("spare", "search");
    h.commit();
    h.steps.length = 0;
    overtaken(h);
  });

  it("doesn't delete a boundary made again since, nor take a new card out of one", async () => {
    const act = (api: EditorApi) => api.deleteElements({ groupIds: ["boundary-1"], edgeIds: ["kong-orders"] });
    const d = file();
    d.groups![0].id = open(file()).api.groupNodes(["spare"])!;
    const h = await refuse(d, act);
    h.api.ungroup("boundary-1");
    h.commit();
    expect(h.api.groupNodes(["spare"])).toBe("boundary-1");
    h.commit();
    overtaken(h);
    toast.mockClear();
    const g = await refuse(d, act);
    g.setNodes((ns) => [
      ...ns,
      { ...g.card("spare")!, id: "late", data: { ...g.card("spare")!.data, group: "boundary-1" } } as FlowNode,
    ]);
    g.commit();
    overtaken(g);
  });

  it.each<[string, (api: EditorApi) => void]>([
    ["deleteGroupWithContents", (api) => api.deleteGroupWithContents("g")],
    ["cut", (api) => api.cut({ nodeIds: [], groupIds: ["g"], edgeIds: [] })],
  ])("doesn't delete a card taken out of its boundary after a refused %s", async (_, act) => {
    const d = file();
    for (const n of d.nodes) if (["orders", "spare"].includes(n.id)) n.group = "g";
    const h = await refuse(d, act);
    h.change("spare", (n) => ({ ...n, data: { ...n.data, group: undefined } }) as FlowNode);
    overtaken(h);
  });

  it("still deletes when nothing it deletes has changed, or some of it is gone", async () => {
    const h = await refuse(file(), (api) => api.deleteElements({ nodeIds: ["orders", "spare"] }));
    h.later();
    h.setNodes((ns) => ns.filter((n) => n.id !== "spare"));
    h.commit();
    click();
    expect(h.card("orders")).toBeUndefined();
    expect(h.card("late")).toBeDefined();
  });

  it("doesn't change the size of a boundary resized since", async () => {
    const h = open(file(true));
    await h.api.transferBoundary(["spare"], "g");
    await settled();
    h.change("group:g", (n) => ({ ...n, width: 60, height: 40 }) as FlowNode);
    overtaken(h);
  });

  it("tells a setting from a field with the same name", async () => {
    const h = await refuse(file(true), (api) => api.setNodesProps(["app"], { label: "setting" }));
    h.change("app", (n) => ({ ...n, data: { ...n.data, props: { ratePerSec: 5, label: "mine" } } }) as FlowNode);
    overtaken(h);
    toast.mockClear();
    const g = await refuse(file(true), (api) => api.setNodesProps(["app"], { label: "setting" }));
    g.change("app", (n) => ({ ...n, data: { ...n.data, label: "Renamed" } }) as FlowNode);
    click();
    expect(g.data("app")).toMatchObject({ label: "Renamed", props: { label: "setting" } });
  });

  it("takes a setting for the same whatever the order of its fields", async () => {
    const d = file(true);
    d.nodes[0].props = { note: { a: 1, b: { c: 2, d: [3] } } };
    const h = await refuse(d, (api) => api.setNodesProps(["app"], { note: 1 }));
    h.change(
      "app",
      (n) => ({ ...n, data: { ...n.data, props: { note: { b: { d: [3], c: 2 }, a: 1 } } } }) as unknown as FlowNode,
    );
    click();
    expect(h.data("app").props).toEqual({ note: 1 });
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

  const withTable = (h: Editor, to: (table: RouteTable) => void, id = "kong") =>
    h.change(id, (n) => {
      const table = structuredClone(ROUTING_TABLE);
      to(table);
      return { ...n, data: { ...n.data, props: { routeTable: table } } } as FlowNode;
    });
  const EMPTIED = t("route.defaultEmptied");
  const asks = (routers: string, rules: number) => t("routing.targetsGone", { routers, rules });

  it("asks again when another router's table would lose a target too", async () => {
    const d = file();
    d.edges.push({ id: "canary-orders", from: "canary", to: "orders", kind: "sync" });
    const h = await refuse(d);
    const routeTable: RouteTable = { rules: [], default: { targets: [{ edgeId: "canary-orders", weight: 1 }] } };
    h.change("canary", (n) => ({ ...n, data: { ...n.data, stencil: "kong", props: { routeTable } } }) as FlowNode);
    click();
    await settled();
    expect(h.data("orders").stencil).toBe("generic.service");
    expect(said().at(-1)).toBe(`${asks("Gateway, Orders canary", 0)} ${EMPTIED}`);
  });

  it("counts a rule whose other targets get no requests as one left with nowhere to send", async () => {
    const h = open(file());
    withTable(h, (table) => (table.rules[0].targets[1].weight = 0));
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    await settled();
    expect(said()).toEqual([asks("Gateway", 1)]);
    click();
    expect(h.targets()).toEqual(["kong-search"]);
  });

  it("asks again when as many rules would go, but another one", async () => {
    const h = await refuse(file(), (api) => api.deleteElements({ edgeIds: ["kong-search"] }));
    expect(said()).toEqual([asks("Gateway", 1)]);
    withTable(h, (table) => {
      table.rules[1].targets = [{ edgeId: "kong-canary", weight: 1 }];
      table.rules.push({ ...table.rules[1], id: "new", targets: [{ edgeId: "kong-search", weight: 1 }] });
    });
    await refusedAgain(h);
    click();
    const table = h.data("kong").props!.routeTable as RouteTable;
    expect(table.rules.map((r) => r.id)).toEqual(["orders", "search"]);
  });

  it("says when a Default would become Reject 404, and asks again when only that is new", async () => {
    const h = await refuse();
    expect(said()).toEqual([asks("Gateway", 0)]);
    withTable(h, (table) => (table.default = { targets: [{ edgeId: "kong-orders", weight: 1 }] }));
    await refusedAgain(h);
    expect(said().at(-1)).toBe(`${asks("Gateway", 0)} ${EMPTIED}`);
    click();
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(h.data("kong").props!.routeTable).not.toHaveProperty("default");
    // One that keeps another target only loses this one.
    toast.mockClear();
    const g = open(file());
    const both = ["kong-orders", "kong-canary"].map((edgeId) => ({ edgeId, weight: 1 }));
    withTable(g, (table) => (table.default = { targets: both }));
    g.api.deleteElements({ edgeIds: ["kong-orders"] });
    await settled();
    expect(said()).toEqual([asks("Gateway", 0)]);
    click();
    expect((g.data("kong").props!.routeTable as RouteTable).default!.targets).toEqual([both[1]]);
  });

  it("asks again when the table it was made from was changed in any way", async () => {
    const act = (api: EditorApi) => api.deleteElements({ edgeIds: ["kong-search"] });
    // The same rule and target, now for other requests; and one rule less.
    for (const to of [
      (table: RouteTable) => (table.rules[1].match = { path: { kind: "exact", value: "/other" } }),
      (table: RouteTable) => table.rules.shift(),
    ]) {
      toast.mockClear();
      const h = await refuse(file(), act);
      withTable(h, to);
      await refusedAgain(h);
      click();
      expect(h.line("kong-search")).toBeUndefined();
    }
  });

  it("leaves a rule alone that lost no target, even when none of its targets gets requests", async () => {
    const h = open(file());
    withTable(h, (table) => (table.rules[0].targets = [{ edgeId: "kong-canary", weight: 0 }]));
    h.api.deleteElements({ edgeIds: ["kong-search"] });
    await settled();
    expect(said()).toEqual([asks("Gateway", 1)]);
    click();
    await settled();
    // The rules refuse such a rule by themselves, and that is what is said now.
    expect(said()).toHaveLength(2);
    expect(offers()).toHaveLength(1);
    expect(h.targets()).toEqual(["kong-canary", "kong-search"]);
  });

  const simulation = (id: string, more: Partial<NonNullable<DiagramFile["simulations"]>[number]> = {}) => ({
    id,
    title: "Black Friday",
    traffic: [],
    setup: { props: { kong: { routeTable: structuredClone(ROUTING_TABLE) } } },
    ...more,
  });

  it("asks again before it changes a simulation saved since", async () => {
    const h = await refuse();
    h.deps.meta = { ...h.deps.meta, simulations: [simulation("s")] };
    h.commit();
    await refusedAgain(h);
    expect(said().at(-1)).toBe(asks("Gateway, Gateway (Black Friday)", 0));
    click();
    const saved = h.deps.meta.simulations![0].setup!.props!.kong.routeTable as RouteTable;
    expect(saved.rules[0].targets.map((x) => x.edgeId)).toEqual(["kong-canary"]);
    expect(h.targets()).toEqual(["kong-canary", "kong-search"]);
  });

  it("writes no metadata when no saved simulation loses anything", async () => {
    const d = file();
    d.simulations = [simulation("s", { setup: { props: { app: { latencyMs: 9 } } } })];
    const h = await refuse(d);
    const { meta } = h.deps;
    click();
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(h.deps.meta).toBe(meta);
  });

  it("names the router and the simulation when only saved simulations have the table", async () => {
    const d = file();
    delete d.nodes.find((n) => n.id === "kong")!.props!.routeTable;
    const props = { kong: { routeTable: structuredClone(ROUTING_TABLE) } }.kong;
    const step = { atMs: 0, action: { do: "props" as const, node: "kong", props } };
    d.simulations = [simulation("s"), simulation("t", { title: "", setup: undefined, timeline: [step, step] })];
    const h = await refuse(d, (api) => api.deleteElements({ edgeIds: ["kong-search"] }));
    expect(said()).toEqual([asks("Gateway (Black Friday), Gateway (t)", 3)]);
    // Another moment of the same simulation is another table.
    const later = { ...h.deps.meta, simulations: structuredClone(h.deps.meta.simulations!) };
    later.simulations[1].timeline!.push(structuredClone(step));
    h.deps.meta = later;
    h.commit();
    await refusedAgain(h);
    click();
    expect(JSON.stringify(h.deps.meta.simulations)).not.toContain("kong-search");
  });

  /** Refused when the first of these simulations was saved, and clicked when they are `then`. */
  const resaved = async (first: ReturnType<typeof simulation>[], then: ReturnType<typeof simulation>[]) => {
    const d = file();
    delete d.nodes.find((n) => n.id === "kong")!.props!.routeTable;
    d.simulations = first;
    const h = await refuse(d);
    h.deps.meta = { ...h.deps.meta, simulations: then };
    h.commit();
    return h;
  };

  it("asks again before it changes a second simulation with the same id", async () => {
    const h = await resaved([simulation("s")], [simulation("s"), simulation("s")]);
    await refusedAgain(h);
    // Both have the same title: it is said once.
    expect(said().at(-1)).toBe(asks("Gateway (Black Friday)", 0));
  });

  it("asks again when another step of the timeline has the table by now", async () => {
    const step = (atMs: number) => ({
      atMs,
      action: {
        do: "props" as const,
        node: "kong",
        props: { latencyMs: 9, routeTable: structuredClone(ROUTING_TABLE) },
      },
    });
    const timed = (...at: number[]) => [simulation("s", { setup: undefined, timeline: at.map(step) })];
    await refusedAgain(await resaved(timed(0, 5), timed(5)));
    toast.mockClear();
    await refusedAgain(await resaved(timed(0), timed(0, 0)));
    toast.mockClear();
    const h = await resaved(timed(0, 5), timed(0, 5));
    click();
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    // A setting next to the table stays, and the card gets no table.
    const { timeline } = h.deps.meta.simulations![0];
    expect(timeline).toMatchObject([0, 5].map((atMs) => ({ atMs, action: { props: { latencyMs: 9 } } })));
    expect(h.data("kong").props).not.toHaveProperty("routeTable");
    expect(JSON.stringify(h.deps.meta.simulations)).not.toContain("kong-orders");
  });

  it("is about the last of the edits refused before it loaded", async () => {
    const h = open(file());
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    h.api.deleteElements({ edgeIds: ["kong-search"] });
    await settled();
    expect(said()).toEqual([asks("Gateway", 1)]);
    click();
    expect([h.line("kong-orders"), h.line("kong-search")]).toEqual([expect.anything(), undefined]);
  });

  it("isn't made for an edit refused before another one that the model doesn't allow", async () => {
    const h = open(kedaFixture());
    const d = routingFixture();
    h.setNodes((ns) => [...ns, ...toFlow(d).nodes]);
    h.setEdges((es) => [...es, ...toFlow(d).edges]);
    h.deps.meta = { ...h.deps.meta, planning: { ...h.deps.meta.planning!, ...d.planning } };
    h.commit();
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    h.api.deleteElements({ edgeIds: kedaFixture().edges.map((e) => e.id) });
    await settled();
    expect(said()).toEqual([expect.stringContaining("Change or disable")]);
  });

  it("says nothing when its canvas went before it loaded", async () => {
    const h = open(file());
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    h.close();
    await settled();
    expect(toast).not.toHaveBeenCalled();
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

  it.each<[string, (api: EditorApi) => unknown]>([
    ["commit", (api) => api.addNode("generic.service")],
    ["other change", (api) => api.groupNodes(["spare"])],
  ])("doesn't repeat a %s that went through before the refused edit of the same command", async (_, first) => {
    const h = open(file());
    h.api.asOne(() => {
      first(h.api);
      h.api.updateNode("orders", { stencil: "k8s.configmap" });
      h.api.updateNode("search", { label: "After" });
    });
    await settled();
    expect(offers()).toHaveLength(1);
    const made = others(h);
    expect(made).toHaveLength(1);
    h.later();
    h.setEdges((es) => [...es, { ...h.line("app-kong")!, id: "late-line", target: "late" }]);
    h.commit();
    click();
    await settled();
    expect(others(h)).toEqual(made);
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(h.data("search").label).toBe("After");
    expect(h.line("late-line")).toBeDefined();
    expect(offers()).toHaveLength(1);
  });

  it("runs only the refused edit when a later one of the same command went through", async () => {
    const h = open(file());
    h.api.asOne(() => {
      h.api.updateNode("orders", { stencil: "k8s.configmap" });
      h.api.addNode("generic.service");
      h.api.updateNode("search", { label: "Theirs" });
    });
    await settled();
    h.change("search", (n) => ({ ...n, data: { ...n.data, label: "Mine" } }) as FlowNode);
    const made = others(h);
    expect(made).toHaveLength(1);
    click();
    expect(others(h)).toEqual(made);
    expect(h.data("search").label).toBe("Mine");
    expect(h.data("orders").stencil).toBe("k8s.configmap");
    expect(said()).not.toContain(OVERTAKEN);
  });

  it("makes none of a command's edits when its first one is overtaken", async () => {
    const h = open(file(true));
    h.api.asOne(() => {
      h.api.updateNode("orders", { stencil: "k8s.configmap" });
      h.api.addNode("generic.service");
      h.api.updateNode("search", { label: "Named" });
    });
    await settled();
    // With the table repaired by hand, all three would go through.
    withTable(h, (table) => table.rules[0].targets.shift());
    h.change("orders", (n) => ({ ...n, data: { ...n.data, stencil: "generic.worker" } }) as FlowNode);
    overtaken(h);
    // The next edit is itself again.
    h.api.addNode("generic.service");
    await settled();
    click();
    expect(others(h)).toHaveLength(1);
  });

  it("is over once it was refused again: the next edit refused is offered on its own", async () => {
    const h = open(file(true));
    h.api.addNode("generic.service");
    await settled();
    cutSearch(h);
    await refusedAgain(h);
    h.api.deleteElements({ edgeIds: ["kong-canary"] });
    await settled();
    click();
    expect(others(h)).toEqual([]);
    expect(h.line("kong-canary")).toBeUndefined();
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

describe("when the offer can't be loaded", () => {
  // The modules load afresh: on a busy machine the real ones, after the failed download, take over a second.
  const LOADED = { timeout: 4_000 };
  const offline = async () => {
    vi.resetModules();
    vi.doMock("./routingRepair", () => {
      throw new Error("offline");
    });
    const notify = vi.spyOn(await import("../interop/ui/toast"), "notify").mockImplementation(() => 0);
    return { notify, h: (await import("../test/editorHarness")).editorHarness(file()) };
  };
  afterEach(() => void vi.doUnmock("./routingRepair"));

  it("still says why", async () => {
    const { notify, h } = await offline();
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce(), LOADED);
    expect(notify.mock.calls[0]).toEqual([expect.stringContaining("kong-orders"), { kind: "error" }]);
    expect(h.edges().some((e) => e.id === "kong-orders")).toBe(true);
  });

  it("says nothing about an edit when another was refused since", async () => {
    const { notify, h } = await offline();
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    // Only the first download fails.
    h.api.deleteElements({ edgeIds: ["kong-search"] });
    await vi.waitFor(() => expect(notify).toHaveBeenCalled(), LOADED);
    await settled();
    expect(notify.mock.calls.map(([text]) => text)).toEqual([
      t("routing.targetsGone", { routers: "Gateway", rules: 1 }),
    ]);
  });

  it("says nothing once the canvas is gone", async () => {
    const { notify, h } = await offline();
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    h.close();
    await settled();
    await new Promise((done) => setTimeout(done, 100));
    expect(notify).not.toHaveBeenCalled();
  });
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

it("still says why when the table makes no sense at all", async () => {
  const h = open(file());
  h.api.setNodeProps("kong", { routeTable: { rules: [{}] } });
  await settled();
  expect(toast).toHaveBeenCalledOnce();
  expect(toast.mock.calls[0][1]).toEqual({ kind: "error" });
});
