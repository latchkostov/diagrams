// What every command relies on when it changes the document: versions, staged edits, refusals, the order of the calls
// it makes, a waiting Auto-layout, the route-table repair, and the handover of new props. The invariants are listed in
// docs/design-review/2026-12-24-use-editor-split-4.md.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { toFlow } from "../canvas/convert";
import type { DiagramFlowEdge, DiagramFlowNode, FlowNode } from "../canvas/types";
import { t as translate } from "../i18n";
import * as toasts from "../interop/ui/toast";
import { kedaFixture } from "../lab/kedaFixture";
import { ROUTING_TABLE, routingFixture } from "../lab/routingFixture";
import type { RouteTable } from "../model/requestRouting";
import type { DiagramFile } from "../model/types";
import { makePayload } from "./clipboard";
import { loadLayoutCode } from "./layoutCode";
import { createEditor, type EditorDeps } from "./useEditor";

// The layouts are here, as on an idle canvas; layoutCode.test.ts has them on their way.
beforeAll(loadLayoutCode);

const file = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "First",
  nodes: ["a", "b", "c"].map((id, i) => ({ id, stencil: "service.go", label: id.toUpperCase(), x: 300 * i, y: 0 })),
  edges: [{ id: "ab", from: "a", to: "b" }],
  groups: [{ id: "g", label: "Group", x: 0, y: 900, width: 300, height: 200 }],
});
const at = <T extends { id: string }>(items: readonly T[], id: string) => items.find((n) => n.id === id)!;
const labelOf = (ns: readonly FlowNode[], id: string) => (at(ns, id) as DiagramFlowNode).data.label;
const lined = (es: readonly DiagramFlowEdge[], id: string) => at(es, id).data?.label;
const snapshot = (d: DiagramFile) => {
  const flow = toFlow(d);
  return { flow, getNodes: () => flow.nodes, getEdges: () => flow.edges };
};
const storeOf = (d: DiagramFile) => {
  const { flow, ...reads } = snapshot(d);
  return { ...reads, getNode: (id: string) => at(flow.nodes, id) } as unknown as Parameters<typeof createEditor>[0];
};

/**
 * An editor whose canvas never catches up by itself: what a command wrote is only staged until `hand`. The log has
 * every call it makes, in order, with the document's revision at that moment and `*` while a layout waits.
 */
function open(d: DiagramFile = file(), over: Record<string, unknown> = {}, store = d) {
  const log: string[] = [];
  const wrote = snapshot(d).flow;
  const updates: Record<string, unknown[]> = { nodes: [], edges: [], meta: [] };
  const measures: (() => void)[] = [];
  const say =
    (name: string) =>
    (arg?: unknown): void => {
      const what = typeof arg === "string" ? `${name} ${arg}` : name;
      log.push(`${what} @${editor.api.getDocumentVersion().revision}${editor.api.canUndo(false) ? "*" : ""}`);
    };
  const write =
    <K extends "nodes" | "edges" | "meta">(key: K) =>
    (update: unknown) => {
      say(key)();
      updates[key].push(update);
      wrote[key] = typeof update === "function" ? update(wrote[key]) : update;
    };
  const deps = {
    slug: "first",
    documentId: "one",
    documentKey: "start",
    meta: wrote.meta,
    nodeSize: { width: 100, height: 50 },
    prefs: { snap: true },
    history: Object.fromEntries(
      ["hint", "begin", "end", "undo", "redo", "replace"].map((name) => [name, say(name)]),
    ) as Record<string, unknown>,
    setNodes: write("nodes"),
    setEdges: write("edges"),
    setMeta: write("meta"),
    openInspector: say("inspector"),
    setEditing: () => {},
    fit: say("fit"),
    viewCenter: () => ({ x: 3000, y: 3000 }),
    afterMeasured: (run: () => void) => {
      say("measure")();
      measures.push(run);
      return say("cancel");
    },
    ...over,
  };
  const state = snapshot(d);
  const editor = createEditor(storeOf(store), deps as unknown as EditorDeps, state, () => say("changed")());
  const since = (run: () => void) => {
    log.length = 0;
    run();
    return [...log];
  };
  return {
    ...editor,
    deps,
    say,
    measures,
    updates,
    wrote,
    since,
    version: () => editor.api.getDocumentVersion(),
    /** What a render does once the canvas has these edits (all of them unless told otherwise). */
    hand: (next: DiagramFile | undefined, more: Record<string, unknown> = {}) => {
      const got = next ? snapshot(next) : { getNodes: () => wrote.nodes, getEdges: () => wrote.edges };
      const meta = next ? snapshot(next).flow.meta : wrote.meta;
      editor.updateDeps(storeOf(next ?? d), { ...deps, meta, ...more } as unknown as EditorDeps, got);
    },
  };
}
/** The same, with an Auto-layout waiting for the cards' sizes. */
function waiting(d?: DiagramFile, over?: Record<string, unknown>) {
  const h = open(d, over);
  h.api.autoLayout();
  return h;
}

let toast: MockInstance<typeof toasts.notify>;
beforeEach(() => void (toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0)));
afterEach(() => vi.restoreAllMocks());
const said = () => toast.mock.calls.map(([text]) => text);
/** A route table's refusal is said by code that loads with the first one. */
const refusals = async (count: number) => {
  await vi.dynamicImportSettled();
  expect(toast).toHaveBeenCalledTimes(count);
};
const lastToast = () => toast.mock.calls.at(-1)![1];
const click = () => lastToast()!.action!.run();

describe("the document version", () => {
  it("counts each write at once, and leaves a version already read as it was", () => {
    const h = open();
    const first = h.version();
    h.api.updateNode("a", { label: "A2" }); // The cards, then the lines.
    expect(h.version()).toEqual({ identity: first.identity, revision: 2 });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.updateGroup("g", { label: "Named" });
    h.api.updateMeta({ title: "Second" });
    expect(h.version()).toEqual({ identity: first.identity, revision: 5 });
    expect(h.version().identity).toBe(first.identity);
    expect(first.revision).toBe(0);
  });

  it("isn't changed by a selection, an equal replacement or a refused edit", async () => {
    const h = open(routingFixture());
    const first = h.version();
    h.api.select({ nodeIds: ["kong"], edgeIds: ["app-kong"] });
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    h.api.applyDiagram(h.api.getDiagram());
    await refusals(1);
    expect(h.version()).toBe(first);
    // An equal replacement that starts the history over does count.
    h.api.applyDiagram(h.api.getDiagram(), { resetHistory: true });
    expect(h.version()).toEqual({ identity: first.identity, revision: 1 });
  });
});

describe("the calls an edit makes", () => {
  it("opens the history step, then writes the cards, then the lines", () => {
    const h = open();
    expect(h.since(() => h.api.updateNode("a", { label: "A2" }, { merge: "m" }))).toEqual([
      "hint m @0",
      "nodes @1",
      "edges @2",
    ]);
    expect(h.since(() => h.api.updateEdge("ab", { label: "x" }, { merge: "m" }))).toEqual(["hint m @2", "edges @3"]);
    expect(h.since(() => h.api.updateEdge("ab", { label: "y" }))).toEqual(["hint @3", "edges @4"]);
    expect(h.since(() => h.api.updateGroup("g", { label: "G" }, { merge: "m" }))).toEqual(["hint m @4", "nodes @5"]);
    expect(h.since(() => h.api.updateMeta({ title: "T" }, { merge: "m" }))).toEqual(["hint m @5", "meta @6"]);
    // A deletion or a paste names no step.
    expect(h.since(() => h.api.deleteElements({ nodeIds: ["c"] }))).toEqual(["nodes @7", "edges @8"]);
    expect(h.since(() => h.api.addNode("service.go"))[0]).toMatch(/^begin new:.* @8$/);
    expect(h.since(() => h.api.select({ nodeIds: ["a"] }))).toEqual(["nodes @10", "edges @10"]);
  });

  it("selects without touching what is selected already, or isn't", () => {
    const h = open();
    const picked = () => [...h.wrote.nodes, ...h.wrote.edges].filter((x) => x.selected).map((x) => x.id);
    h.api.select({ nodeIds: ["b"], groupIds: ["g"], edgeIds: ["ab"] });
    expect(picked()).toEqual([at(h.wrote.nodes, "group:g").id, "b", "ab"]);
    h.api.select({ nodeIds: ["a"], edgeIds: ["ab"] });
    expect(picked()).toEqual(["a", "ab"]);
    const { nodes, edges } = h.wrote;
    h.api.select({ nodeIds: ["a", "b"], edgeIds: ["ab"] });
    expect(h.wrote.nodes.map((n, i) => n === nodes[i])).toEqual([true, true, false, true]);
    expect(h.wrote.edges[0]).toBe(edges[0]);
  });

  it("names the step of a new card where the history can't hold it open", () => {
    const h = open();
    h.hand(undefined, { history: { ...h.deps.history, begin: undefined } });
    expect(h.since(() => h.api.addNode("service.go"))).toEqual([
      expect.stringMatching(/^hint new:.* @0$/),
      "nodes @1",
      "edges @2",
    ]);
  });

  it("writes the routes a paste brings before its cards, and nothing when it brings none", () => {
    const d = routingFixture();
    const payload = makePayload(d, ["app"])!;
    const h = open({ ...d, planning: { revision: "p3-a1" }, nodes: d.nodes.slice(2), edges: [] });
    expect(h.since(() => h.api.pastePayload(payload))).toEqual(["meta @1", "nodes @2", "edges @3"]);
    expect(h.api.getDiagram().planning!.requestRoutes).toHaveLength(2);
    const plain = open();
    expect(plain.since(() => plain.api.pastePayload(makePayload(file(), ["a"])!))).toEqual(["nodes @1", "edges @2"]);
  });

  it("hands the canvas the resulting cards and lines, and the metadata as an update", () => {
    const h = open();
    h.api.updateGroup("g", { label: "Named" });
    h.api.connect("b", "c");
    h.api.updateMeta({ title: "Second" });
    expect(Array.isArray(h.updates.nodes[0])).toBe(true);
    expect(Array.isArray(h.updates.edges[0])).toBe(true);
    // Another edit React still has queued must survive.
    const update = h.updates.meta[0] as (meta: object) => object;
    expect(update({ title: "First", description: "queued" })).toEqual({ title: "Second", description: "queued" });
  });

  it("replaces the document after counting it", () => {
    const h = open();
    expect(h.since(() => h.api.applyDiagram({ ...file(), title: "Other" }))).toEqual(["replace @1"]);
    // An equal one is a step only when the history starts over.
    const same = h.api.getDiagram();
    expect(h.since(() => h.api.applyDiagram(same))).toEqual([]);
    expect(h.since(() => h.api.applyDiagram(same, { resetHistory: true }))).toEqual(["replace @2"]);
  });

  it("forgets the last copy with the document it was made in", () => {
    const placed = (replaced: boolean) => {
      const h = open();
      h.api.duplicate({ nodeIds: ["a"] });
      const copy = h.api.getSelection().nodeIds;
      h.hand(undefined);
      // The person moves the copy; Ctrl+D on it repeats that gap, unless the document was replaced meanwhile.
      h.api.updateNode(copy[0], { x: 40, y: 400 });
      h.hand(undefined);
      if (replaced) h.api.applyDiagram({ ...h.api.getDiagram(), title: "Other" });
      h.api.duplicate({ nodeIds: copy });
      return at(h.wrote.nodes, h.api.getSelection().nodeIds[0]).position;
    };
    expect(placed(false)).toEqual({ x: 80, y: 800 });
    expect(placed(true)).not.toEqual(placed(false));
  });

  it("ends a naming before saving it, with every edit still on its way to the canvas", () => {
    let saved!: DiagramFile;
    const h = open(file(), { flushSave: (d: DiagramFile) => void (h.say("save")(), (saved = d)) });
    h.api.updateNode("a", { label: "Typed" });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.updateMeta({ title: "Second" });
    expect(h.since(() => h.api.doneNaming("tag"))).toEqual(["end tag @4", "save @4"]);
    expect([saved.title, saved.nodes[0].label, saved.edges[0].label]).toEqual(["Second", "Typed", "calls"]);
  });
});

describe("staged edits", () => {
  it("are what the next edit starts from, before the canvas has them", () => {
    const h = open();
    h.api.updateNode("a", { label: "A2" });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.updateNode("b", { label: "B2" });
    h.api.updateEdge("ab", { sourceSide: "top" });
    h.api.updateGroup("g", { label: "Named" });
    expect(["a", "b"].map((id) => labelOf(h.wrote.nodes, id))).toEqual(["A2", "B2"]);
    expect(at(h.wrote.edges, "ab").data).toMatchObject({ label: "calls", sourceSide: "top" });
  });

  it("are what a line's edit is checked against", () => {
    const h = open(routingFixture());
    h.api.setNodeProps("kong", { routeTable: undefined });
    expect(h.since(() => h.api.updateEdge("kong-orders", { relation: "depends" }))).toEqual(["hint @2", "edges @3"]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("are what new saved simulations are checked against, cards and lines alike", () => {
    const simulated = (table: RouteTable) => ({
      simulations: [{ id: "s", title: "S", traffic: [], setup: { props: { kong: { routeTable: table } } } }],
    });
    const h = open(routingFixture());
    // The new line isn't on the canvas yet, but a table may already name it.
    const id = h.api.connect("kong", "app")!;
    const table: RouteTable = { rules: [], default: { targets: [{ edgeId: id, weight: 1 }] } };
    expect(h.since(() => h.api.updateMeta(simulated(table)))).toEqual(["hint @1", "meta @2"]);
    // Nor is the new card, which a simulation may already set up.
    const g = open(routingFixture());
    const extra = g.api.addNode("kong")!;
    const line = g.api.connect(extra, "app")!;
    const own: RouteTable = { rules: [], default: { targets: [{ edgeId: line, weight: 1 }] } };
    const [sim] = simulated(own).simulations;
    const simulations = [{ ...sim, setup: { props: { [extra]: { routeTable: own } } } }];
    g.api.updateMeta({ simulations });
    expect(g.api.getDiagram().simulations).toEqual(simulations);
    // Gone in the edit just made: refused, though the canvas still shows it.
    const s = open(routingFixture());
    s.api.setNodeProps("kong", { routeTable: undefined });
    s.api.deleteElements({ edgeIds: ["kong-orders"] });
    toast.mockClear();
    expect(s.since(() => s.api.updateMeta(simulated(structuredClone(ROUTING_TABLE))))).toEqual([]);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("start from the canvas's own state, not from React Flow's store behind it", () => {
    const late = file();
    late.nodes[0].label = "late";
    late.edges[0].label = "late";
    const h = open(file(), {}, late);
    expect(h.api.getDiagram()).toMatchObject({ nodes: [{ label: "A" }, {}, {}], edges: [{ id: "ab" }] });
    expect(h.api.getDiagram().edges[0].label).toBeUndefined();
    expect(h.api.getNode("a")!.label).toBe("A");
    h.api.updateNode("a", { description: "Notes" });
    expect(labelOf(h.wrote.nodes, "a")).toBe("A");
    expect(lined(h.wrote.edges, "ab")).toBeUndefined();
  });

  it("show in the diagram as metadata only: its cards and lines wait for the canvas", () => {
    const h = open();
    h.api.updateNode("a", { label: "A2" });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.updateMeta({ title: "Second" });
    const read = h.api.getDiagram();
    expect([read.title, read.nodes[0].label, read.edges[0].label]).toEqual(["Second", "A", undefined]);
    h.hand(undefined);
    const caught = h.api.getDiagram();
    expect([caught.title, caught.nodes[0].label, caught.edges[0].label]).toEqual(["Second", "A2", "calls"]);
  });

  it("let a listener read new metadata inside the write", () => {
    const titles: string[] = [];
    const h = open(file(), { setMeta: () => void titles.push(h.api.getDiagram().title) });
    h.api.updateMeta({ title: "Second" });
    expect(titles).toEqual(["Second"]);
  });

  it("include a line's edit made inside the write of another", () => {
    let writes = 0;
    let saved!: DiagramFile;
    const h = open(file(), {
      setEdges: () => void (writes++ || h.api.updateEdge("ab", { sourceSide: "top" })),
      flushSave: (d: DiagramFile) => void (saved = d),
    });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.doneNaming("tag");
    expect(saved.edges).toMatchObject([{ label: "calls", sourceSide: "top" }]);
  });

  it("include an edit made inside the write of another", () => {
    let saved!: DiagramFile;
    let writes = 0;
    const h = open(file(), {
      setNodes: () => void (writes++ || h.api.updateGroup("g", { label: "Named" })),
      flushSave: (d: DiagramFile) => void (saved = d),
    });
    h.api.updateGroup("g", { tone: "blue" });
    h.api.doneNaming("tag");
    expect(saved.groups).toMatchObject([{ label: "Named", tone: "blue" }]);
  });

  it("survive a refusal", async () => {
    const h = open(routingFixture());
    h.api.updateNode("app", { label: "App" });
    h.api.updateEdge("app-kong", { label: "uses" });
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    await refusals(1);
    h.api.updateNode("search", { label: "Find" });
    expect([labelOf(h.wrote.nodes, "app"), labelOf(h.wrote.nodes, "search")]).toEqual(["App", "Find"]);
    expect(lined(h.wrote.edges, "app-kong")).toBe("uses");
    expect(h.wrote.edges).toHaveLength(4);
  });

  it("are dropped by every handover: cards, lines and metadata", () => {
    const h = open();
    h.api.updateNode("a", { label: "A2" });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.updateMeta({ title: "Second" });
    h.hand(file());
    h.api.updateNode("b", { label: "B2" });
    expect([labelOf(h.wrote.nodes, "a"), lined(h.wrote.edges, "ab")]).toEqual(["A", undefined]);
    expect(h.api.getDiagram().title).toBe("First");
  });
});

describe("a waiting layout", () => {
  it("is announced once it can be cancelled, and starts over when asked for again", () => {
    const h = open();
    expect(h.since(() => h.api.autoLayout())).toEqual(["changed @0*", "measure @0*"]);
    expect(h.api.canRedo(true)).toBe(false);
    expect(h.api.undoTarget()).toBeUndefined();
    expect(h.since(() => h.api.autoLayout())).toEqual(["cancel @0", "changed @0", "changed @0*", "measure @0*"]);
    expect(h.since(h.measures[0])).toEqual([]);
    expect(h.api.canUndo(false)).toBe(true);
    const ran = h.since(h.measures[1]);
    expect(ran[0]).toBe("changed @0");
    expect(ran.at(-1)).toMatch(/^fit @[1-9]\d*$/);
    expect(h.since(h.measures[1])).toEqual([]);
  });

  it.each<[string, (h: ReturnType<typeof open>) => void, string[]]>([
    [
      "a card",
      (h) => h.api.updateNode("a", { label: "x" }),
      ["hint @0*", "cancel @0", "changed @0", "nodes @1", "edges @2"],
    ],
    ["a line", (h) => h.api.updateEdge("ab", { label: "x" }), ["hint @0*", "cancel @0", "changed @0", "edges @1"]],
    ["a new line", (h) => h.api.connect("b", "c"), ["cancel @0", "changed @0", "edges @1"]],
    ["a boundary", (h) => h.api.updateGroup("g", { label: "x" }), ["cancel @0", "changed @0", "hint @0", "nodes @1"]],
    ["the title", (h) => h.api.updateMeta({ title: "x" }), ["cancel @0", "changed @0", "hint @0", "meta @1"]],
    ["stacking", (h) => h.api.bringToFront(["a"]), ["cancel @0", "changed @0", "nodes @1"]],
    ["Undo", (h) => h.api.undo(), ["cancel @0", "changed @0"]],
    ["Redo", (h) => h.api.redo(), ["cancel @0", "changed @0", "redo @0"]],
    ["a replacement", (h) => h.api.applyDiagram({ ...file(), title: "x" }), ["cancel @0", "changed @0", "replace @1"]],
    ["an equal replacement", (h) => h.api.applyDiagram(h.api.getDiagram()), ["cancel @0", "changed @0"]],
  ])("is cancelled by %s, before it is announced and before the write", (_, act, calls) => {
    const h = waiting();
    expect(h.since(() => act(h))).toEqual(calls);
    expect(h.since(h.measures[0])).toEqual([]);
  });

  it("is cancelled by a new card once that is accepted, before the write", () => {
    const h = waiting();
    expect(h.since(() => h.api.addNode("service.go"))).toEqual([
      expect.stringMatching(/^begin new:.* @0\*$/),
      "cancel @0",
      "changed @0",
      "nodes @1",
      "edges @2",
    ]);
  });

  it("is cancelled by the cards of a paste, not by the routes written before them", () => {
    const d = routingFixture();
    const h = waiting({ ...d, planning: { revision: "p3-a1" }, nodes: d.nodes.slice(2), edges: [] });
    expect(h.since(() => h.api.pastePayload(makePayload(d, ["app"])!))).toEqual([
      "meta @1*",
      "cancel @1",
      "changed @1",
      "nodes @2",
      "edges @3",
    ]);
  });

  it("goes on through a selection, a refused edit and an invalid replacement", async () => {
    const h = waiting(routingFixture());
    expect(h.since(() => h.api.select({ nodeIds: ["kong"] }))).toEqual(["nodes @0*", "edges @0*"]);
    expect(h.since(() => h.api.deleteElements({ edgeIds: ["kong-orders"] }))).toEqual([]);
    expect(h.since(() => h.api.updateEdge("kong-orders", { relation: "depends" }))).toEqual([]);
    // The offer loads later: by then only the last of them is news.
    await refusals(1);
    expect(h.since(() => expect(() => h.api.applyDiagram({} as DiagramFile)).toThrow())).toEqual([]);
    h.hand(undefined);
    expect(h.since(h.measures[0]).at(-1)).toMatch(/^fit/);
  });

  it("undoes nothing itself: the next Undo reaches the history", () => {
    const h = waiting();
    h.api.undo();
    expect(h.since(() => h.api.undo())).toEqual(["undo @0"]);
  });

  it("lays out nothing while the canvas is missing an edit made before it", () => {
    const h = open();
    h.api.updateNode("a", { label: "A2" });
    h.api.autoLayout();
    expect(h.since(h.measures[0])).toEqual(["changed @2"]);
  });

  it("lays out the edits made just before it, once the canvas has them", () => {
    const h = open();
    h.api.updateNode("a", { label: "A2" });
    h.api.updateEdge("ab", { label: "calls" });
    h.api.autoLayout();
    h.hand(undefined);
    expect(h.since(h.measures[0]).at(-1)).toMatch(/^fit/);
  });

  it("does nothing when the document changed some other way meanwhile", () => {
    const h = waiting();
    const dragged = file();
    dragged.nodes[0].x = 40;
    h.hand(dragged);
    expect(h.since(h.measures[0])).toEqual(["changed @0"]);
  });
});

describe("a refused edit", () => {
  const simulated = () => {
    const d = routingFixture();
    d.simulations = [
      { id: "s", title: "S", traffic: [], setup: { props: { kong: { routeTable: structuredClone(ROUTING_TABLE) } } } },
    ];
    return d;
  };
  const tableOf = (ns: readonly FlowNode[]) => (at(ns, "kong") as DiagramFlowNode).data.props?.routeTable as RouteTable;
  const targets = (table: RouteTable) => table.rules.flatMap((r) => r.targets.map((x) => x.edgeId));

  it("changes nothing, says which router needs the connection, and offers to take it out of the table", async () => {
    const h = open(routingFixture());
    expect(h.since(() => h.api.deleteElements({ edgeIds: ["kong-search"] }))).toEqual([]);
    await refusals(1);
    expect(said()).toEqual([translate("routing.targetsGone", { routers: "Gateway", rules: 1 })]);
    expect(lastToast()).toMatchObject({
      kind: "error",
      action: { label: translate("routing.removeTargets"), testId: "toast-routing-repair" },
    });
    const unnamed = routingFixture();
    unnamed.nodes[1].label = "";
    open(unnamed).api.deleteElements({ edgeIds: ["kong-search"] });
    await refusals(2);
    expect(said()[1]).toBe(translate("routing.targetsGone", { routers: "kong", rules: 1 }));
  });

  it("is repaired in a step of its own, with the edits made since", async () => {
    const h = open(routingFixture());
    h.api.deleteElements({ edgeIds: ["kong-orders"] });
    await refusals(1);
    h.api.updateNode("app", { label: "Later" });
    h.api.updateEdge("app-kong", { label: "later" });
    expect(h.since(click)).toEqual(["hint repair:3 @3", "nodes @4", "edges @5"]);
    expect(targets(tableOf(h.wrote.nodes))).toEqual(["kong-canary", "kong-search"]);
    expect((at(h.wrote.nodes, "kong") as DiagramFlowNode).data.props).toMatchObject({ latencyMs: 5, jitter: 0 });
    expect(h.wrote.edges.map((e) => e.id)).toEqual(["app-kong", "kong-canary", "kong-search"]);
    expect([labelOf(h.wrote.nodes, "app"), lined(h.wrote.edges, "app-kong")]).toEqual(["Later", "later"]);
  });

  it.each([undefined, "m"])("doesn't repair a line's edit into the step it was typed in (%s)", async (merge) => {
    const h = open(routingFixture());
    h.api.updateEdge("kong-orders", { relation: "depends" }, { merge });
    await refusals(1);
    h.api.updateEdge("app-kong", { label: "later" }, { merge });
    expect(h.since(click)).toEqual(["hint repair:1 @1", "nodes @2", "edges @3"]);
    expect(at(h.wrote.edges, "kong-orders").data?.relation).toBe("depends");
    expect(lined(h.wrote.edges, "app-kong")).toBe("later");
    expect(targets(tableOf(h.wrote.nodes))).toEqual(["kong-canary", "kong-search"]);
  });

  it("repairs saved simulations with the cards: metadata, then the step, then cards and lines", async () => {
    const h = open(simulated());
    h.api.updateNode("orders", { stencil: "k8s.configmap" }, { merge: "m" });
    await refusals(1);
    expect(h.since(click)).toEqual(["meta @1", "hint repair:1 @1", "nodes @2", "edges @3"]);
    const saved = h.api.getDiagram().simulations![0].setup!.props!.kong.routeTable as RouteTable;
    expect(targets(saved)).toEqual(["kong-canary", "kong-search"]);
    expect(targets(tableOf(h.wrote.nodes))).toEqual(["kong-canary", "kong-search"]);
  });

  it("keeps the routes a paste brings when the repair lets it through, next to repaired simulations", async () => {
    // A peer deleted the connection: the table still names it here.
    const d = simulated();
    const h = open({ ...d, edges: d.edges.filter((e) => e.id !== "kong-orders") });
    const other = routingFixture();
    other.planning!.requestRoutes!.push({ id: "extra", address: { method: "PUT", path: "/extra" } });
    other.nodes[0].props!.trafficMix = { mode: "shares", entries: [{ routeId: "extra", share: 1 }] };
    expect(h.since(() => h.api.pastePayload(makePayload(other, ["app"])!))).toEqual([]);
    await refusals(1);
    expect(h.since(click)).toEqual(["meta @1", "hint repair:1 @1", "nodes @2", "edges @3"]);
    const read = h.api.getDiagram();
    expect(read.planning!.requestRoutes!.map((r) => r.address.path)).toContain("/extra");
    expect(targets(read.simulations![0].setup!.props!.kong.routeTable as RouteTable)).not.toContain("kong-orders");
  });

  it("offers no repair for metadata, which has no edit to run again", () => {
    const h = open(routingFixture());
    const simulations = simulated().simulations!;
    const table = simulations[0].setup!.props!.kong.routeTable as RouteTable;
    table.rules[0].targets[0].edgeId = "gone";
    expect(h.since(() => h.api.updateMeta({ simulations }))).toEqual([]);
    expect(lastToast()).toEqual({ kind: "error" });
    expect(h.api.getDiagram().simulations).toBeUndefined();
    // Neither may the model go that the routes need.
    expect(h.since(() => h.api.updateMeta({ planning: undefined }))).toEqual([]);
    expect(toast).toHaveBeenCalledTimes(2);
  });

  it("explains a resource problem before a routing one", () => {
    const keda = kedaFixture();
    const d = routingFixture();
    // Neither fits: the scaler's source and the table's connection are both gone.
    const broken = {
      ...d,
      nodes: [...d.nodes, ...keda.nodes],
      edges: d.edges.filter((e) => e.id !== "kong-orders"),
    } as DiagramFile;
    const h = open(broken);
    expect(h.since(() => h.api.updateNode("app", { label: "x" }))).toEqual([]);
    expect(toast).toHaveBeenCalledOnce();
    expect(said()[0]).toContain("Change or disable");
    expect(toast.mock.calls[0]).toHaveLength(1);
  });

  it("leads from resources the model doesn't allow to the model's upgrade", () => {
    const h = open();
    h.api.select({ nodeIds: ["a"], edgeIds: ["ab"] });
    expect(h.since(() => h.api.setNodeProps("a", { resources: { cpuRequestMillis: 100 } }))).toEqual([]);
    expect(said()).toEqual([translate("autoscaling.modelRequired")]);
    expect(lastToast()!.action).toMatchObject({
      label: translate("autoscaling.upgrade"),
      testId: "toast-model-upgrade",
    });
    expect(h.since(click)).toEqual(["nodes @0", "edges @0", "inspector autoscaling-upgrade-preview @0"]);
    expect([...h.wrote.nodes, ...h.wrote.edges].filter((x) => x.selected)).toEqual([]);
  });
});

describe("a handover of new props", () => {
  it("keeps the version while the document is the same one, unchanged", () => {
    const h = open();
    const first = h.version();
    h.hand(file(), { prefs: { snap: false } });
    expect(h.version()).toBe(first);
    expect(h.api.prefs).toEqual({ snap: false });
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ["the same document, changed", { documentKey: "next" }, true],
    ["another document", { documentId: "two" }, false],
    ["another diagram", { slug: "second" }, false],
    ["all of them at once", { slug: "second", documentId: "two", documentKey: "next" }, false],
  ])("counts one revision for %s", (_, more, same) => {
    const h = open();
    h.api.updateMeta({ title: "Second" });
    const before = h.version();
    h.hand(file(), more);
    expect(h.version().revision).toBe(before.revision + 1);
    expect(h.version().identity === before.identity).toBe(same);
  });

  it("cancels a waiting layout only for another diagram, while the one it was for is still open", () => {
    const h = waiting();
    expect(h.since(() => h.hand(file(), { documentKey: "next" }))).toEqual([]);
    expect(h.since(() => h.hand(file(), { documentKey: "next", documentId: "two" }))).toEqual([]);
    expect(h.api.canUndo(false)).toBe(true);
    const titles: string[] = [];
    const g = open(file(), { afterMeasured: () => () => void titles.push(g.api.getDiagram().title) });
    g.api.autoLayout();
    const next = { ...file(), title: "Other" };
    expect(g.since(() => g.hand(next, { slug: "second" }))).toEqual(["changed @1"]);
    expect(titles).toEqual(["First"]);
    // What was staged is there for it too, and the canvas still has what it had.
    const seen: unknown[] = [];
    const s = open(file(), {
      afterMeasured: () => () => {
        const { nodes } = s.api.getDiagram();
        s.api.doneNaming("tag");
        seen.push(nodes[0].label);
      },
      flushSave: (d: DiagramFile) => void seen.push(d.nodes[0].label, d.edges[0].label),
    });
    s.api.updateNode("a", { label: "A2" });
    s.api.updateEdge("ab", { label: "calls" });
    s.api.autoLayout();
    const other = file();
    other.nodes[0].label = "other";
    s.hand(other, { slug: "second" });
    expect(seen).toEqual(["A2", "calls", "A"]);
    expect(g.api.getDiagram().title).toBe("Other");
  });

  it("takes the new store, callbacks and settings, and the same api", () => {
    const h = open();
    const { api } = h;
    const next = file();
    next.edges.push({ id: "bc", from: "b", to: "c" });
    next.nodes[0].label = "next";
    h.hand(next, { newId: () => "made" });
    expect(api.getNode("a")!.label).toBe("next");
    expect(api.connect("b", "c")).toBe("bc"); // Found in React Flow's new store.
    expect(api.addNode("service.go")).toBe("made");
    expect(h.api).toBe(api);
  });

  it("keeps reading the state it has when only props are handed over", () => {
    const late = file();
    late.nodes[0].label = "late";
    const h = open(file(), {}, late);
    h.updateDeps(storeOf(late), h.deps as unknown as EditorDeps);
    expect(h.api.getNode("a")!.label).toBe("A");
  });
});
