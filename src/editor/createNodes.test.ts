import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isClear } from "../canvas/placement";
import { getStencil } from "../stencils/registry";
import { toFlow } from "../canvas/convert";
import type { EdgeMark } from "../canvas/edgeMarks";
import type { DiagramFlowEdge, DiagramFlowNode, FlowNode } from "../canvas/types";
import * as toasts from "../interop/ui/toast";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { routingFixture } from "../lab/routingFixture";
import { ANNOTATION_LIMITS } from "../model/annotations";
import type { DiagramFile } from "../model/types";
import { editorHarness } from "../test/editorHarness";
import { CLIP_FORMAT, makePayload, remapPayload, type ClipboardPayload } from "./clipboard";
import {
  centredOn,
  clearMove,
  connectedSpot,
  copiedData,
  copiedSelection,
  duplicateMove,
  midpoint,
  newAnnotation,
  newCard,
  obstaclesOf,
  pastedIds,
  pastedNodes,
  pasteMove,
  payloadBoxes,
  selectionKey,
  stencilData,
} from "./createNodes";
import { createEditor, type EditorDeps } from "./useEditor";

const SIZE = { width: 100, height: 50 };
const at = <T extends { id: string }>(items: readonly T[], id: string) => items.find((n) => n.id === id)!;
const card = (id: string, x: number, y: number, more: object = {}) => ({
  id,
  stencil: "generic.service",
  label: id,
  x,
  y,
  ...more,
});
/** A boundary with a card and a note, two cards outside it, a zone and a text; a→b and b→in. */
const file = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "Create",
  groups: [{ id: "g", label: "G", x: 0, y: 1000, width: 400, height: 300 }],
  nodes: [card("a", 0, 0), card("b", 500, 0), card("in", 50, 1050, { group: "g" })],
  annotations: [
    { id: "zone", kind: "zone", text: "Zone", x: 450, y: -50, width: 300, height: 200 },
    { id: "text", kind: "text", text: "Text", x: 0, y: 200, width: 120, height: 40 },
    { id: "note", kind: "note", text: "Note", group: "g", x: 200, y: 1050, width: 150, height: 90 },
    { id: "shape", kind: "shape", shape: "doc", text: "Shape", color: "purple", x: 0, y: 400, width: 150, height: 90 },
  ],
  edges: [
    { id: "ab", from: "a", to: "b" },
    { id: "bin", from: "b", to: "in" },
  ],
});
const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

describe("where new things go", () => {
  it("centres a box on a point, on the grid", () => {
    expect(centredOn({ x: 103, y: 28 }, { width: 100, height: 50, id: "x" } as typeof SIZE)).toEqual(box(50, 0));
    expect(centredOn({ x: 106, y: 31 }, SIZE)).toEqual(box(60, 10));
    expect(midpoint(box(0, 0), box(300, 100, 200, 150))).toEqual({ x: 225, y: 100 });
  });

  it("stays off cards, notes, shapes and other things' lines, not off what is moved itself", () => {
    const { nodes, edges } = toFlow(file());
    const mark = (edge?: string): EdgeMark => ({ ...box(1, 2, 3, 4), ...(edge ? { edge } : {}) });
    const marks = [mark("ab"), mark("bin"), mark()];
    const names = (skip: string[]) =>
      obstaclesOf(nodes, edges, marks, SIZE, new Set(skip)).map((o) => (o as { id?: string }).id ?? o.edge ?? "line");
    expect(names([])).toEqual(["a", "b", "in", "note", "shape", "ab", "bin", "line"]);
    expect(names(["a", "b"])).toEqual(["in", "note", "shape", "bin", "line"]);
    expect(obstaclesOf(nodes, edges, [], SIZE, new Set())[0]).toEqual({ id: "a", ...box(0, 0) });
  });

  it("moves a box only as far as it must, or past everything", () => {
    expect(clearMove(box(3, 3), [box(200, 0)])).toEqual({ x: 0, y: 0 });
    expect(clearMove(box(0, 0), [box(0, 40)])).toEqual({ x: 0, y: -40 });
    const everywhere = { x: -5000, y: -5000, width: 10_003, height: 10_000 };
    expect(clearMove(box(0, 0), [everywhere])).toEqual({ x: 5040, y: 0 });
  });

  it("puts a copy one gap along the flow, or repeats the last step when there is room", () => {
    const from = box(0, 0);
    expect(duplicateMove(from, undefined, [from])).toEqual({ x: 140, y: 0 });
    expect(duplicateMove(from, undefined, [from], "TB")).toEqual({ x: 0, y: 90 });
    expect(duplicateMove(box(0, 0, 103, 50), undefined, [])).toEqual({ x: 140, y: 0 });
    expect(duplicateMove(from, { x: -304, y: 196 }, [from])).toEqual({ x: 300, y: -200 });
    expect(duplicateMove(from, { x: 0, y: 0 }, [from])).toEqual({ x: 140, y: 0 });
    // 16 px is kept: room for the step, but not for its margin.
    expect(duplicateMove(from, { x: -300, y: 0 }, [from, box(415, 0)])).toEqual({ x: 140, y: 0 });
    expect(duplicateMove(from, { x: -300, y: 0 }, [from, box(416, 0)])).toEqual({ x: 300, y: 0 });
    // The room is measured where the copy lands, on the grid: 304 lands at 300, which leaves enough.
    expect(duplicateMove(from, { x: -304, y: 0 }, [box(417, 0)])).toEqual({ x: 300, y: 0 });
    expect(duplicateMove(from, { x: 0, y: -304 }, [box(0, 367)])).toEqual({ x: 0, y: 300 });
  });

  it("puts a paste's corner on the grid at the wanted place, or the nearest clear one", () => {
    expect(pasteMove(box(13, 7), { x: 204, y: 96 }, [])).toEqual({ x: 187, y: 93 });
    expect(pasteMove(box(13, 7), { x: 204, y: 96 }, [box(200, 130)])).toEqual({ x: 187, y: 53 });
    // Beside something tall it goes sideways.
    expect(pasteMove(box(0, 0), { x: 200, y: 100 }, [box(280, -2000, 100, 4000)])).toEqual({ x: 160, y: 100 });
  });

  it("connects one gap along the wanted side, at the size of what is made", () => {
    const from = { id: "from", ...box(100, 100, 200, 80) };
    const spot = (destination: boolean | "shape" | "stencil", toward: "right" | "left" | "up" | "down" = "right") =>
      connectedSpot(from, destination, SIZE, [from], toward);
    expect(spot(false)).toEqual(box(460, 120));
    expect(spot("stencil", "left")).toEqual(box(-160, 120));
    expect(spot("stencil", "down")).toEqual(box(150, 260));
    expect(spot("stencil", "up")).toEqual(box(150, -30));
    expect(spot(true)).toEqual(box(460, 100, 200, 80));
    expect(spot("shape")).toEqual(box(460, 100, 160, 90));
    // Its margin counts too: a card 10 px below the spot sends it on.
    expect(connectedSpot(from, "stencil", SIZE, [from, box(460, 180)], "right")).toEqual(box(460, 300));
    expect(connectedSpot(from, "stencil", SIZE, [from, box(460, 190)], "right")).toEqual(box(460, 120));
    // A side full for as far as it steps: the nearest clear place, past what fills it.
    const wall = box(200, -2000, 200, 4000);
    expect(connectedSpot(box(0, 0), "stencil", SIZE, [box(0, 0), wall], "right")).toEqual(box(420, 1080));
  });

  it("connects at a drop, but a short drag grows the side it leaves by", () => {
    const from = box(0, 0);
    const drop = (x: number, y: number, others = [from]) =>
      connectedSpot(from, "stencil", SIZE, others, "up", { x, y });
    expect(drop(204, 26)).toEqual(box(150, 0));
    expect(drop(204, 26, [from, box(150, 40)])).toEqual(box(150, -40));
    expect(drop(160, 25)).toEqual(box(260, 0));
    expect(drop(-60, 25)).toEqual(box(-260, 0));
    expect(drop(50, 85)).toEqual(box(0, 130));
    expect(drop(50, -30)).toEqual(box(0, -130));
    // As far across as along: sideways.
    expect(drop(50, 25)).toEqual(box(260, 0));
    expect(drop(80, 55)).toEqual(box(260, 0));
    expect(drop(20, 55)).toEqual(box(-260, 0));
  });
});

describe("what new things are", () => {
  const groups = toFlow(file()).nodes;

  it("takes a stencil's own text and the planning model's first values", () => {
    const s = getStencil("kafka.topic");
    expect(stencilData("kafka.topic", undefined)).toEqual({
      stencil: "kafka.topic",
      label: s.label,
      sublabel: s.defaultSublabel,
      props: undefined,
    });
    expect(stencilData("generic.worker", { revision: "p1" }).props).toMatchObject({ preset: "processor-lesson" });
    // A managed service is told by its stencil, not its role; one that is gone becomes an unknown card.
    expect(stencilData("aws.lambda", { revision: "p3" }).props).toMatchObject({ preset: "lambda-account" });
    expect(stencilData("no.such-thing", undefined).stencil).toBe(getStencil("no.such-thing").id);
  });

  it("copies a card's settings, except a route table naming other connections", () => {
    const data = { stencil: "x", label: "X", group: "g", props: { routeTable: { rules: [] }, nested: { list: [1] } } };
    const copy = copiedData(data);
    expect(copy).toEqual({ stencil: "x", label: "X", group: "g", props: { nested: { list: [1] } } });
    expect(copy.props!.nested).not.toBe(data.props.nested);
    expect(data.props.routeTable).toEqual({ rules: [] });
    expect(copiedData({ stencil: "x", label: "X" }).props).toBeUndefined();
  });

  it("makes a selected card in the boundary around its centre", () => {
    const made = newCard("n", { stencil: "x", label: "X", group: "old" }, box(5, 6), groups, { x: 10, y: 1010 });
    expect(made).toEqual({
      id: "n",
      type: "diagram",
      position: { x: 5, y: 6 },
      selected: true,
      data: { stencil: "x", label: "X", group: "g" },
    });
    expect(newCard("n", { stencil: "x", label: "X", group: "old" }, box(5, 6), groups, { x: 0, y: 0 }).data).toEqual({
      stencil: "x",
      label: "X",
      group: undefined,
    });
  });

  it("makes a selected annotation with its kind's text; only a shape has a shape", () => {
    expect(newAnnotation("z", "zone", box(1, 2), "doc")).toMatchObject({
      id: "z",
      selected: true,
      position: { x: 1, y: 2 },
      width: 100,
      height: 50,
      data: { kind: "zone", text: "Zone" },
    });
    expect(newAnnotation("z", "zone", box(1, 2), "doc").data.shape).toBeUndefined();
    expect(newAnnotation("s", "shape", box(1, 2)).data.shape).toBe("rect");
    expect(newAnnotation("s", "shape", box(1, 2), "doc").data.shape).toBe("doc");
  });
});

describe("a payload's nodes", () => {
  const payload = (nodeIds: string[], groupIds: string[] = [], d = file()) => makePayload(d, nodeIds, groupIds)!;
  const none = { nodes: new Set<string>(), edges: new Set<string>(), groups: new Set<string>() };

  it("measures them where they were copied, cards at their size on the canvas", () => {
    const ns = toFlow(file()).nodes.map((n) => (n.id === "in" ? { ...n, measured: { width: 90, height: 45 } } : n));
    const boxes = payloadBoxes(payload(["a"], ["g"]), (id) => (id === "a" ? undefined : at(ns, id)), SIZE);
    expect(boxes).toEqual([box(0, 0), box(50, 1050, 90, 45), box(200, 1050, 150, 90), box(0, 1000, 400, 300)]);
  });

  it("puts zones under everything, then boundaries, then the rest in their order", () => {
    const d = file();
    d.layerOrder = ["shape", "note", "a"];
    const p = remapPayload(payload(["a", "zone", "shape"], ["g"], d), none, { x: 0, y: 0 });
    const made = pastedNodes(p, [], SIZE);
    expect(made.below.map((n) => n.id)).toEqual(["zone-1"]);
    expect(made.above.map((n) => n.id)).toEqual(["group:g-1", "shape-1", "note-1", "a-1", "in-1"]);
    expect([...made.below, ...made.above].every((n) => n.selected)).toBe(true);
    expect([...made.joining].sort()).toEqual(["a-1", "shape-1", "zone-1"]);
    expect(at(made.above, "in-1").data.group).toBe("g-1");
  });

  it("puts a card in the boundary around its centre, there already or pasted with it", () => {
    const { nodes } = toFlow(file());
    const one = (x: number, y: number, group?: string): ClipboardPayload => ({
      format: CLIP_FORMAT,
      groups: [{ id: "new", label: "New", x: 2000, y: 0, width: 300, height: 300 }],
      nodes: [card("n", x, y, group ? { group } : {})],
      edges: [],
    });
    const groupOf = (p: ClipboardPayload) => at(pastedNodes(p, nodes, SIZE).above, "n").data.group;
    expect(groupOf(one(-50, 975))).toBe("g");
    expect(groupOf(one(-51, 975))).toBeUndefined();
    expect(groupOf(one(0, 974))).toBeUndefined();
    expect(groupOf(one(2100, 100))).toBe("new");
    // Its own boundary goes with it wherever it lies; one it only remembers doesn't.
    expect(groupOf(one(0, 1100, "new"))).toBe("new");
    expect(groupOf(one(0, 0, "g"))).toBeUndefined();
    expect(pastedNodes(one(0, 1100, "new"), nodes, SIZE).joining.size).toBe(0);
    expect([...pastedNodes(one(-50, 975), nodes, SIZE).joining]).toEqual(["n"]);
  });

  it("names every copy, and the selection of the copies", () => {
    const p = payload(["a"], ["g"]);
    const ids = pastedIds(p, remapPayload(p, none, { x: 0, y: 0 }));
    expect([...ids]).toEqual([
      ["a", "a-1"],
      ["in", "in-1"],
      ["note", "note-1"],
      ["group:g", "group:g-1"],
    ]);
    expect(copiedSelection({ nodeIds: ["a", "x"], groupIds: ["g", "h"], edgeIds: ["ab"] }, ids)).toEqual({
      nodeIds: ["a-1", "x"],
      groupIds: ["g-1", "h"],
      edgeIds: [],
    });
    expect(copiedSelection({}, ids)).toEqual({ nodeIds: [], groupIds: [], edgeIds: [] });
    expect(selectionKey({ nodeIds: ["b", "a"], groupIds: ["g"] })).toBe(
      selectionKey({ nodeIds: ["a", "b"], groupIds: ["g"], edgeIds: ["ab"] }),
    );
    expect(selectionKey({ nodeIds: ["g"] })).not.toBe(selectionKey({ groupIds: ["g"] }));
    expect(selectionKey({ groupIds: ["g"] })).not.toBe(selectionKey({}));
    expect(selectionKey({})).toBe("");
  });
});

/** An editor whose React Flow store stays at the first render, and what it does, in order. */
function lagging(d: DiagramFile = file(), over: Record<string, unknown> = {}, create = createEditor) {
  const flow = toFlow(d);
  const log: string[] = [];
  let [nodes, edges, meta] = [flow.nodes, flow.edges, flow.meta];
  const rf = {
    getNodes: () => flow.nodes,
    getEdges: () => flow.edges,
    getNode: (id: string) => at(flow.nodes, id),
  } as unknown as Parameters<typeof createEditor>[0];
  const say =
    (name: string) =>
    (arg?: unknown): void =>
      void log.push(`${name} ${typeof arg === "object" ? JSON.stringify(arg) : (arg ?? "")}`.trim());
  let made = 0;
  const deps = {
    meta,
    nodeSize: SIZE,
    prefs: { snap: true },
    newId: (base: string) => (log.push(`id ${base}`), `${base}#${++made}`),
    history: { hint: say("hint"), begin: say("begin"), end: say("end"), undo: say("undo") },
    setNodes: (ns: FlowNode[]) => void (log.push("nodes"), (nodes = ns)),
    setEdges: (es: DiagramFlowEdge[]) => void (log.push("edges"), (edges = es)),
    setMeta: (m: typeof meta) => void (log.push("meta"), (meta = m)),
    setEditing: say("editing"),
    openInspector: say("inspector"),
    reveal: say("reveal"),
    viewCenter: () => (log.push("centre"), { x: 3000, y: 3000 }),
    edgeMarks: () => (log.push("marks"), []),
    ...over,
  } as unknown as EditorDeps;
  const editor = create(rf, deps);
  return { ...editor, rf, deps, log, start: flow.nodes, nodes: () => nodes, edges: () => edges, meta: () => meta };
}
const dataOf = (ns: FlowNode[], id: string) => (at(ns, id) as DiagramFlowNode).data;

describe("creating", () => {
  let notify: ReturnType<typeof vi.spyOn>;
  beforeEach(() => void (notify = vi.spyOn(toasts, "notify").mockImplementation(() => 0)));
  afterEach(() => vi.restoreAllMocks());

  it("finds the place, takes an id, opens one step, then adds a card", () => {
    const h = lagging();
    expect(h.api.addNode("kafka.topic")).toBe("topic#1");
    expect(h.log).toEqual(["centre", "marks", "id topic", "begin new:topic#1", "nodes", "edges"]);
    expect(h.nodes().at(-1)).toMatchObject({ id: "topic#1", position: { x: 2950, y: 2980 }, selected: true });
    h.api.select({ nodeIds: ["a"], edgeIds: ["ab"] });
    h.log.length = 0;
    h.api.addNode("kafka.topic", { x: 3000, y: 3000 });
    expect(h.log).toEqual(["id topic", "begin new:topic#2", "nodes", "edges"]);
    expect(h.nodes().filter((n) => n.selected)).toEqual([at(h.nodes(), "topic#2")]);
    expect(h.edges().filter((e) => e.selected)).toEqual([]);
    // Both are only staged: the next place is looked for among what the store has.
    h.api.addNode("kafka.topic");
    expect(at(h.nodes(), "topic#3").position).toEqual({ x: 2950, y: 2980 });
  });

  it("keeps a new card off everything in the store, boundaries, texts and lines too", () => {
    for (const centre of [
      { x: 200, y: 1200 },
      { x: 60, y: 220 },
      { x: 600, y: 50 },
    ]) {
      const h = lagging(file(), { viewCenter: () => centre });
      h.api.addNode("kafka.topic");
      expect(h.nodes().at(-1)!.position).not.toEqual(centredOn(centre, SIZE));
    }
    const marked = lagging(file(), { edgeMarks: () => [box(2990, 2990, 20, 20)] });
    marked.api.addNode("kafka.topic");
    expect(marked.nodes().at(-1)!.position).not.toEqual({ x: 2950, y: 2980 });
    expect(marked.nodes().at(-1)!.position).toEqual({ x: 2950, y: 2900 });
  });

  it("never takes an id in use, staged or in the store", () => {
    const h = lagging(file(), { newId: undefined });
    expect([1, 2, 3].map(() => h.api.addNode("kafka.topic", { x: 0, y: 0 }))).toEqual([
      "topic-1",
      "topic-2",
      "topic-3",
    ]);
    const d = file();
    d.edges[0].id = "e-1";
    d.groups!.push({ id: "shape-1", label: "", x: 5000, y: 0, width: 200, height: 200 });
    const t = lagging(d, { newId: undefined });
    expect(t.api.addAnnotation("shape", { at: { x: 0, y: 0 } })).toBe("shape-2");
    t.api.deleteElements({ edgeIds: ["e-1"] });
    // A card's line avoids the ids still in the store, a shape's only those of the document as it now is.
    expect(t.api.createConnected({ from: "a", stencil: "kafka.topic" })!.edge).toBe("e-2");
    expect(t.api.createConnected({ from: "a", shape: "doc" })!.edge).toBe("e-1");
    const drawn = lagging(d, { newId: undefined });
    drawn.api.deleteElements({ edgeIds: ["e-1"] });
    expect(drawn.api.connect("a", "in")).toBe("e-2");
    d.nodes.push(card("e-2", 0, 3000));
    expect(lagging(d, { newId: undefined }).api.connect("a", "in")).toBe("e-3");
    const split = lagging(d, { newId: undefined });
    split.api.insertIntoEdge("bin", "a");
    expect(split.edges().at(-1)!.id).toBe("e-3");
    const twice = lagging(file(), { newId: undefined });
    const made = [1, 2].map(() => twice.api.duplicateInPlace({ nodeIds: ["a"] }).get("a"));
    expect(made).toEqual(["a-1", "a-2"]);
  });

  it("puts an annotation at the pointer, a free place, or around what is selected", () => {
    const pointer = () => ({ x: 1003, y: 603 });
    const h = lagging(file(), { pointer });
    const place = (kind: "text" | "note" | "zone" | "shape", opts?: object) => {
      const id = h.api.addAnnotation(kind, opts)!;
      const n = at(h.nodes(), id);
      return { ...n.position, width: n.width, height: n.height };
    };
    // Text starts under the pointer; the rest centre on it.
    expect(place("text", { atPointer: true })).toEqual(box(1000, 590, 200, 30));
    expect(place("text", { at: { x: 508, y: 15 } })).toEqual(box(500, 0, 200, 30));
    expect(place("text", { at: { x: 511, y: 15 } })).toEqual(box(500, 0, 200, 30));
    expect(place("note", { atPointer: true })).toEqual(box(900, 540, 200, 120));
    expect(place("text")).toEqual(box(2900, 2990, 200, 30));
    // Unlike a card, an annotation keeps off what is only staged.
    expect(place("text")).not.toEqual(box(2900, 2990, 200, 30));
    h.api.select({ nodeIds: ["a", "text", "zone"] });
    expect(place("zone")).toEqual(box(-40, -64, 200, 344));
    expect(h.nodes()[0].data).toMatchObject({ kind: "zone" });
    h.api.select({ nodeIds: ["a"] });
    expect(place("zone", { at: { x: 1000, y: 1000 }, aroundSelection: false })).toEqual(box(760, 850, 480, 300));
    h.api.select({ nodeIds: ["a"] });
    expect(place("note", { at: { x: 1000, y: 1000 } })).toEqual(box(900, 940, 200, 120));
    h.api.addAnnotation("shape", { at: { x: 0, y: 5000 }, shape: "doc" });
    expect(h.nodes().at(-1)!.data).toMatchObject({ kind: "shape", shape: "doc" });
  });

  it("opens an annotation's text before adding it, and closes it when it is refused", () => {
    const h = lagging();
    h.api.addAnnotation("note", { at: { x: 1000, y: 0 } });
    expect(h.log).toEqual([
      "id note",
      'editing {"kind":"annotation","id":"note#1"}',
      "begin new:note#1",
      "nodes",
      "edges",
    ]);
    h.log.length = 0;
    h.api.addAnnotation("shape", { at: { x: 1000, y: 0 } });
    expect(h.log).toEqual(["id shape", "begin new:shape#2", "nodes", "edges"]);
    h.log.length = 0;
    const far = { at: { x: ANNOTATION_LIMITS.maxCoordinate * 2, y: 0 } };
    expect(h.api.addAnnotation("note", far)).toBeNull();
    expect(h.log).toEqual(["id note", 'editing {"kind":"annotation","id":"note#3"}', "editing null"]);
    h.log.length = 0;
    expect(h.api.addAnnotation("shape", far)).toBeNull();
    expect(h.log).toEqual(["id shape"]);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("gives a new card the planning model's first values, alone or in a line", () => {
    const h = lagging({ ...file(), planning: { revision: "p1" } });
    const id = h.api.addNode("generic.worker")!;
    const made = h.api.insertNode("ab", "generic.worker")!;
    for (const x of [id, made.id]) expect(dataOf(h.nodes(), x).props).toMatchObject({ preset: "processor-lesson" });
  });

  it("connects a card: place, its id, its line's id, one step", () => {
    const h = lagging();
    h.api.select({ edgeIds: ["ab"] });
    h.log.length = 0;
    const made = h.api.createConnected({ from: "a", stencil: "kafka.topic", toward: "down", sourceSide: "top" });
    expect(h.log).toEqual(["marks", "id topic", "id e", "begin new:topic#1", "nodes", "edges"]);
    expect(made).toEqual({ id: "topic#1", edge: "e#2", merge: "new:topic#1" });
    expect(at(h.nodes(), "topic#1").position).toEqual({ x: 0, y: 130 });
    expect(at(h.edges(), "e#2")).toMatchObject({ source: "a", target: "topic#1", data: { sourceSide: "top" } });
    expect(h.edges().filter((e) => e.selected)).toEqual([]);
    const planned = lagging({ ...file(), planning: { revision: "p1" } });
    const worker = planned.api.createConnected({ from: "a", stencil: "generic.worker" })!;
    expect(dataOf(planned.nodes(), worker.id).props).toMatchObject({ preset: "processor-lesson" });
  });

  it("connects a shape the same way, and says it is an annotation", () => {
    const h = lagging();
    h.api.select({ edgeIds: ["ab"] });
    h.log.length = 0;
    const made = h.api.createConnected({ from: "a", shape: "doc", toward: "left" });
    expect(h.log).toEqual(["marks", "id shape", "id e", "begin new:shape#1", "nodes", "edges"]);
    expect(made).toEqual({ id: "shape#1", edge: "e#2", merge: "new:shape#1", annotation: true });
    expect(at(h.nodes(), "shape#1")).toMatchObject({ position: { x: -320, y: -20 }, data: { shape: "doc" } });
    expect(h.edges().filter((e) => e.selected)).toEqual([]);
    // Leftwards, the new one feeds the card; no side was asked for.
    expect(at(h.edges(), "e#2")).toMatchObject({ source: "shape#1", target: "a" });
    expect(at(h.edges(), "e#2").data!.sourceSide).toBeUndefined();
    const copy = h.api.createConnected({ from: "shape", clone: true, at: { x: 1000, y: 400 }, toward: "left" })!;
    expect(at(h.nodes(), copy.id)).toMatchObject({
      position: { x: 930, y: 360 },
      width: 150,
      height: 90,
      data: { text: "Shape", color: "purple", shape: "doc" },
    });
    const plain = h.api.createConnected({ from: "shape", shape: "rect", at: { x: 2000, y: 400 } })!;
    expect(at(h.nodes(), plain.id)).toMatchObject({ width: 160, data: { text: "", shape: "rect" } });
    // A drop is always fed by what it came from.
    expect(at(h.edges(), copy.edge!)).toMatchObject({ source: "shape", target: copy.id });
  });

  it("makes nothing from what takes no lines, or when it is refused", () => {
    const h = lagging();
    for (const from of ["text", "note", "zone", "group:g", "gone"])
      expect(h.api.createConnected({ from, stencil: "kafka.topic" })).toBeNull();
    expect(h.api.nextSpot("note")).toBeNull();
    expect(h.api.nextSpot("gone")).toBeNull();
    expect(h.api.insertNode("gone", "kafka.topic")).toBeNull();
    expect(h.log).toEqual([]);
    const far = { x: ANNOTATION_LIMITS.maxCoordinate * 2, y: 0 };
    expect(h.api.createConnected({ from: "a", shape: "doc", at: far })).toBeNull();
    expect(h.log).toEqual(["marks", "id shape", "id e"]);
  });

  it("connects and inserts nothing when the document refuses it", () => {
    const d = routingFixture();
    // The gateway's table sends requests over a line that is gone.
    d.edges = d.edges.filter((e) => e.id !== "kong-orders");
    const h = lagging(d);
    expect(h.api.insertNode("app-kong", "kafka.topic")).toBeNull();
    expect(h.api.createConnected({ from: "app", stencil: "kafka.topic" })).toBeNull();
    expect(h.api.createConnected({ from: "app", shape: "doc" })).toBeNull();
    expect(h.api.addNode("kafka.topic")).toBeNull();
    expect(h.api.addNamed("kafka.topic", { x: 0, y: 0 })).toBeNull();
    expect(h.api.addStencil("kafka.topic")).toBeNull();
    expect(h.api.addAnnotation("shape")).toBeNull();
    // No step is opened for them, and nothing is written.
    expect(h.log.filter((l) => !l.startsWith("id") && l !== "marks" && l !== "centre")).toEqual([]);
    expect(h.nodes()).toBe(h.start);
  });

  it("copies a connected card with its settings and size, into the boundary it lands in", () => {
    const d = routingFixture();
    const h = lagging(d);
    h.start.forEach((n) => (n.measured = n.id === "kong" ? { width: 200, height: 80 } : undefined));
    const plan = h.api.nextSpot("kong", "down", true)!;
    expect([plan.width, plan.height]).toEqual([200, 80]);
    const made = h.api.createConnected({ from: "kong", clone: true, toward: "down" })!;
    expect(at(h.nodes(), made.id).position).toEqual({ x: plan.x, y: plan.y });
    const { routeTable, ...props } = dataOf(h.start, "kong").props!;
    expect(routeTable).toBeDefined();
    expect(dataOf(h.nodes(), made.id).props).toEqual(props);

    const g = lagging();
    g.start.forEach((n) => (n.measured = n.id === "a" ? { width: 200, height: 80 } : undefined));
    // Its centre is just inside, though a nominal card's there would not be.
    const inside = g.api.createConnected({ from: "a", clone: true, at: { x: 300, y: 1290 } })!;
    expect(dataOf(g.nodes(), inside.id).group).toBe("g");
  });

  it("connects a card added in the same step by what it is: a person's request, a dependency", () => {
    const kinds = ["client.user", "service.node"].map((stencil) => {
      const h = lagging();
      const id = h.api.asOne(() => {
        const added = h.api.addNode(stencil, { x: -2000, y: 0 })!;
        h.api.connect(added, "a");
        return added;
      });
      return h.edges().find((e) => e.source === id)!.data!.kind;
    });
    expect(kinds).toEqual(["sync", "async"]);
    const h = lagging();
    h.api.asOne(() => h.api.connect("a", h.api.addNode("prometheus", { x: -2000, y: 0 })!));
    expect(h.edges().at(-1)!.data!.relation).toBe("telemetry");
  });

  it("finds a place outside every boundary, in front of the outermost one around a card", () => {
    const d = file();
    d.groups = [
      { id: "outer", label: "", x: 9900, y: 9900, width: 900, height: 600 },
      { id: "inner", label: "", x: 10000, y: 10000, width: 500, height: 300, group: "outer" },
      { id: "beside", label: "", x: 9200, y: 9900, width: 650, height: 400 },
    ];
    d.nodes.push({ ...card("deep", 10100, 10100), group: "inner" });
    const clear = (toward: "left" | "up") => {
      const spot = lagging(d).api.nextSpot("deep", toward, "outside")!;
      for (const g of d.groups!) expect(isClear(spot, [{ ...g, width: g.width!, height: g.height! }])).toBe(true);
      return spot;
    };
    expect(clear("up").y).toBeLessThan(9900);
    expect(clear("left").x).toBeLessThan(9900);
    // No way given: the way the diagram reads.
    for (const [direction, way] of [
      ["TB", "down"],
      ["LR", "right"],
    ] as const) {
      const { api } = lagging({ ...d, direction });
      expect(api.nextSpot("deep", undefined, "outside")).toEqual(api.nextSpot("deep", way, "outside"));
    }
  });

  it("grows from the staged card, and previews from the one in the store", () => {
    const h = lagging();
    h.api.updateNode("a", { x: 0, y: 2000 });
    expect(h.api.nextSpot("a")).toEqual(box(260, 0));
    const made = h.api.createConnected({ from: "a", stencil: "kafka.topic" })!;
    expect(at(h.nodes(), made.id).position).toEqual({ x: 260, y: 2000 });
  });

  it("goes the way the diagram reads", () => {
    const h = lagging({ ...file(), direction: "TB" });
    expect(h.api.nextSpot("a")).toEqual(box(0, 130));
    const made = h.api.createConnected({ from: "a", stencil: "kafka.topic" })!;
    expect(at(h.nodes(), made.id).position).toEqual({ x: 0, y: 130 });
    expect(at(h.edges(), made.edge!)).toMatchObject({ source: "a", target: made.id });
  });

  it("puts a card into a line near its middle, off everything but that line", () => {
    const over = { edgeMarks: () => [{ ...box(290, 20, 20, 10), edge: "ab" }] };
    const h = lagging(file(), over);
    h.api.select({ edgeIds: ["ab", "bin"] });
    h.log.length = 0;
    expect(h.api.insertNode("ab", "kafka.topic")).toEqual({ id: "topic#1", edge: null, merge: "new:topic#1" });
    expect(h.log).toEqual(["id topic", "id e", "begin new:topic#1", "nodes", "edges"]);
    expect(at(h.nodes(), "topic#1").position).toEqual({ x: 250, y: 0 });
    expect(h.edges().filter((e) => e.selected)).toEqual([]);
    expect(h.edges().map((e) => [e.id, e.source, e.target])).toEqual([
      ["ab", "a", "topic#1"],
      ["e#2", "topic#1", "b"],
      ["bin", "b", "in"],
    ]);
    const other = lagging(file(), { edgeMarks: () => [{ ...box(290, 20, 20, 10), edge: "bin" }] });
    other.api.insertNode("ab", "kafka.topic");
    // 16 px clear, in steps of 20.
    expect(at(other.nodes(), "topic#1").position).toEqual({ x: 250, y: -60 });
    // It looks as far as 800 px.
    const wide = lagging(file(), { edgeMarks: () => [box(-5000, -700, 10_000, 5000)] });
    wide.api.insertNode("ab", "kafka.topic");
    expect(at(wide.nodes(), "topic#1").position).toEqual({ x: 250, y: -780 });
    const dropped = lagging();
    dropped.api.insertNode("ab", "kafka.topic", { x: 100, y: 1100 });
    expect(at(dropped.nodes(), "topic#1")).toMatchObject({ position: { x: 50, y: 1080 }, data: { group: "g" } });
  });

  it("puts a card into a staged line, once both its ends are in the store", () => {
    const h = lagging();
    const made = h.api.connect("a", "in")!;
    h.api.insertNode(made, "kafka.topic");
    expect(h.edges().at(-1)).toMatchObject({ source: "topic#2", target: "in" });
    const line = h.api.createConnected({ from: "a", stencil: "kafka.topic" })!.edge!;
    expect(h.api.insertNode(line, "kafka.topic")).toBeNull();
  });

  it("splits a staged line around a staged card, never around a note", () => {
    const h = lagging();
    const id = h.api.addNode("kafka.topic", { x: 1000, y: 0 })!;
    h.log.length = 0;
    expect(h.api.insertIntoEdge("ab", id)).toBe(true);
    expect(h.log).toEqual(["id e", "hint", "edges"]);
    expect(h.api.insertIntoEdge(h.api.connect("a", "shape")!, id)).toBe(true);
    expect(h.api.insertIntoEdge("ab", "note")).toBe(false);
    expect(h.api.insertIntoEdge("ab", "a")).toBe(false);
    expect(h.api.insertIntoEdge("gone", "in")).toBe(false);
  });

  it("adds a stencil after the one selected thing that takes lines, else on its own", () => {
    const h = lagging();
    h.start.forEach((n) => (n.selected = n.id === "a"));
    h.api.addStencil("kafka.topic");
    expect(h.log.at(-1)).toBe("reveal");
    expect(h.edges().at(-1)).toMatchObject({ source: "a", target: "topic#1" });
    expect(h.nodes()).toHaveLength(h.start.length + 1);
    h.api.select({ nodeIds: ["a"] });
    expect(h.api.stencilAnchor()).toBe("a");
    h.api.select({ nodeIds: ["a"], edgeIds: ["ab"] });
    expect(h.api.stencilAnchor()).toBeUndefined();
    for (const picked of [["note"], ["a", "b"], ["group:g"], ["a", "group:g"], []]) {
      const t = lagging();
      t.start.forEach((n) => (n.selected = picked.includes(n.id)));
      expect(t.api.stencilAnchor()).toBeUndefined();
      expect(t.api.addStencil("kafka.topic")).toBe("topic#1");
      expect(t.edges()).toHaveLength(2);
    }
  });

  it("creates at the card size of the moment", () => {
    const h = lagging();
    h.updateDeps(h.rf, { ...h.deps, nodeSize: { width: 300, height: 100 } });
    h.api.addNode("kafka.topic", { x: 1000, y: 1000 });
    expect(h.nodes().at(-1)!.position).toEqual({ x: 850, y: 950 });
    h.api.insertNode("ab", "kafka.topic", { x: 1000, y: 1000 });
    expect(h.nodes().at(-1)!.position).toEqual({ x: 850, y: 950 });
    expect(h.api.nextSpot("a", "down")).toEqual(box(0, 180, 300, 100));
  });
});

describe("copies", () => {
  let notify: ReturnType<typeof vi.spyOn>;
  beforeEach(() => void (notify = vi.spyOn(toasts, "notify").mockImplementation(() => 0)));
  afterEach(() => vi.restoreAllMocks());

  it("duplicates in one go, in the payload's id order, and shows the copy", () => {
    const h = lagging();
    h.api.duplicate({ nodeIds: ["a", "b"], groupIds: ["g"] });
    expect(h.log).toEqual([
      "marks",
      ...["id g", "id a", "id b", "id in", "id note", "id ab", "id bin"],
      "nodes",
      "edges",
      "reveal",
    ]);
    // No hint: the copy joins no other step and names none.
    expect(h.edges().slice(-2)).toMatchObject([
      { source: "a#2", target: "b#3" },
      { source: "b#3", target: "in#4" },
    ]);
    h.log.length = 0;
    h.api.duplicate({ nodeIds: ["gone"] });
    h.api.duplicate({});
    expect([...h.api.duplicateInPlace({})]).toEqual([]);
    expect(h.log).toEqual([]);
  });

  it("goes the way the diagram reads", () => {
    const h = lagging({ ...file(), direction: "TB" });
    h.api.duplicate({ nodeIds: ["a"] });
    expect(at(h.nodes(), "a#1").position).toEqual({ x: 0, y: 90 });
  });

  it("copies the committed document, and in place without moving or revealing it", () => {
    const h = lagging();
    h.api.updateNode("a", { label: "Staged" });
    h.log.length = 0;
    expect([...h.api.duplicateInPlace({ nodeIds: ["a"] })]).toEqual([["a", "a#1"]]);
    expect(h.log).toEqual(["id a", "nodes", "edges"]);
    expect(at(h.nodes(), "a#1")).toMatchObject({ position: { x: 0, y: 0 }, data: { label: "a" } });
    expect(dataOf(h.nodes(), "a").label).toBe("Staged");
  });

  it("repeats a step only for the copy it made", () => {
    const live = () => {
      const h = lagging({
        ...file(),
        nodes: [card("a", 0, 0), card("b", 0, 700)],
        edges: [],
        annotations: [],
        groups: [],
      });
      const rf = {
        getNodes: h.nodes,
        getEdges: h.edges,
        getNode: (id: string) => at(h.nodes(), id),
      } as unknown as typeof h.rf;
      const catchUp = () => h.updateDeps(rf, h.deps, rf);
      return { ...h, catchUp };
    };
    const h = live();
    h.api.duplicate({ nodeIds: ["a"] });
    h.catchUp();
    h.api.updateNode("a#1", { x: 300, y: 200 });
    h.catchUp();
    h.api.duplicate({ nodeIds: ["a#1"] });
    h.catchUp();
    expect(at(h.nodes(), "a#1#2").position).toEqual({ x: 600, y: 400 });
    h.api.duplicate({ nodeIds: ["b"] });
    expect(at(h.nodes(), "b#3").position).toEqual({ x: 140, y: 700 });
  });

  it("measures and places copies by the store, at the card size of the moment", () => {
    const measured = lagging();
    measured.start.forEach((n) => (n.measured = n.id === "a" ? { width: 200, height: 50 } : undefined));
    measured.api.deleteElements({ nodeIds: ["a"] });
    measured.api.duplicate({ nodeIds: ["a"] });
    expect(at(measured.nodes(), "a#1").position).toEqual({ x: 240, y: 0 });
    const h = lagging();
    h.updateDeps(h.rf, { ...h.deps, nodeSize: { width: 300, height: 100 } });
    h.api.duplicate({ nodeIds: ["a"] });
    // Not to the right, where 300 px would touch b: below.
    expect(at(h.nodes(), "a#1").position).toEqual({ x: 0, y: 140 });
    const b = makePayload(file(), ["b"])!;
    h.api.pastePayload(b, { x: 620, y: 0 });
    expect(at(h.nodes(), "b#2").position).not.toEqual({ x: 620, y: 0 });
    // Where a card is only staged away from, its place is still taken.
    const moved = lagging();
    moved.api.updateNode("b", { x: 9000 });
    moved.api.pastePayload(b, { x: 500, y: 0 });
    expect(at(moved.nodes(), "b#1").position).not.toEqual({ x: 500, y: 0 });
  });

  it("knows a moved pair's own line by the store", () => {
    const h = lagging(file(), { edgeMarks: () => [{ ...box(300, 20, 20, 10), edge: "ab" }] });
    h.api.deleteElements({ edgeIds: ["ab"] });
    h.log.length = 0;
    h.api.keepClear({ nodeIds: ["a", "b"] });
    expect(h.log).toEqual([]);
  });

  it("selects only what it pastes, zones below everything, and grows the boundary it lands in", () => {
    const h = lagging();
    h.start.forEach((n) => (n.selected = true));
    h.edges().forEach((e) => (e.selected = true));
    h.api.pastePayload(makePayload(file(), ["a", "b", "zone"])!, { x: 5000, y: 0 });
    const selected = (items: { id: string; selected?: boolean }[]) => items.filter((n) => n.selected).map((n) => n.id);
    expect(selected(h.nodes())).toEqual(["zone#3", "a#1", "b#2"]);
    expect(selected(h.edges())).toEqual([]);
    expect(h.edges()).toHaveLength(3);
    expect(h.nodes()[0].id).toBe("zone#3");
    h.api.pastePayload(makePayload(file(), ["a"])!, { x: 340, y: 1240 });
    expect(dataOf(h.nodes(), "a#5").group).toBe("g");
    expect(at(h.nodes(), "group:g").width).toBeGreaterThan(400);
  });

  it("asks the store which pasted cards join a boundary, at the card size of the moment", () => {
    const p: ClipboardPayload = {
      format: CLIP_FORMAT,
      groups: [{ id: "new", label: "New", x: 0, y: 0, width: 300, height: 300 }],
      nodes: [card("n", 230, 100)],
      edges: [],
    };
    const paste = (small: boolean, width = 100) => {
      const d = file();
      if (small) d.groups!.push({ id: "small", label: "", x: 5250, y: 90, width: 60, height: 60 });
      const h = lagging(d);
      h.updateDeps(h.rf, { ...h.deps, nodeSize: { width, height: 50 } });
      h.api.deleteElements({ groupIds: ["small"] });
      h.api.pastePayload(p, { x: 5000, y: 0 });
      return [at(h.nodes(), "group:new#1").width, dataOf(h.nodes(), "n#2").group];
    };
    // It already lies in the boundary pasted with it, which stays as copied.
    expect(paste(false)).toEqual([300, "new#1"]);
    // Bound for one only the store still has, it settles into what is there: that one, grown to hold it.
    const [grown, group] = paste(true);
    expect(group).toBe("new#1");
    expect(grown).toBeGreaterThan(300);
    // A wider card's centre is outside.
    expect(paste(false, 200)).toEqual([300, undefined]);
  });

  it("brings the routes a copy uses, once, or explains the model it needs", () => {
    const source = routingFixture();
    const p = makePayload(source, ["app"])!;
    expect(p.requestRoutes?.length).toBeGreaterThan(0);
    const target = { ...routingFixture(), nodes: [], edges: [] } as DiagramFile;
    target.planning!.requestRoutes = [];
    const h = lagging(target);
    h.api.pastePayload(p, { x: 0, y: 0 });
    expect(h.log).toEqual(["marks", "id app", "meta", "nodes", "edges", "reveal"]);
    expect(h.meta().planning!.requestRoutes).toEqual(p.requestRoutes);
    h.api.pastePayload(p, { x: 0, y: 0 });
    expect(h.meta().planning!.requestRoutes).toEqual(p.requestRoutes);
    // The same id with another address is another route: the pasted card uses it under a new id.
    const clash = structuredClone(target);
    clash.planning!.requestRoutes = p.requestRoutes!.map((r) => ({ ...r, address: { ...r.address, path: "/other" } }));
    const c = lagging(clash);
    c.api.pastePayload(p, { x: 0, y: 0 });
    const known = c.meta().planning!.requestRoutes!.map((r) => r.id);
    expect(known).toHaveLength(p.requestRoutes!.length * 2);
    const mix = dataOf(c.nodes(), "app#1").props!.trafficMix as { entries: { routeId: string }[] };
    for (const entry of mix.entries) expect(known.slice(p.requestRoutes!.length)).toContain(entry.routeId);

    // So does a pasted line.
    const lined = structuredClone(routingFixture());
    lined.edges = [
      { id: "calls", from: "orders", to: "search", kind: "sync", props: { requestRouteId: p.requestRoutes![0].id } },
    ];
    const l = lagging(clash);
    l.api.pastePayload(makePayload(lined, ["orders", "search"])!, { x: 0, y: 0 });
    const routes = l.meta().planning!.requestRoutes!;
    expect(routes).toHaveLength(p.requestRoutes!.length + 1);
    expect(l.edges()[0].data!.props!.requestRouteId).toBe(routes.at(-1)!.id);

    for (const planning of [undefined, { revision: "p3" as const }]) {
      const old = lagging({ ...file(), planning });
      old.api.pastePayload(p, { x: 0, y: 0 });
      // A payload that doesn't say which model it needs is found out by what it holds.
      old.api.pastePayload({ ...p, planning: undefined }, { x: 0, y: 0 });
      expect(old.log).toEqual(["marks", "marks", "id app"]);
      expect(old.nodes()).toBe(old.start);
    }
    expect(notify).toHaveBeenCalledTimes(4);
    // Routes nothing uses, a table without them: each is enough to need the model.
    const table = makePayload(source, ["kong", "orders", "canary", "search"])!;
    for (const part of [
      { ...makePayload(file(), ["a"])!, requestRoutes: p.requestRoutes },
      { ...table, planning: undefined, requestRoutes: undefined },
    ]) {
      const old = lagging();
      old.api.pastePayload(part, { x: 0, y: 0 });
      expect(old.nodes()).toBe(old.start);
    }
    expect(notify).toHaveBeenCalledTimes(6);
    for (const [, options] of notify.mock.calls)
      expect(options).toMatchObject({ action: { testId: "toast-model-upgrade" } });
  });

  it("says when a copied router leaves its table behind", () => {
    const h = lagging(routingFixture());
    h.api.duplicate({ nodeIds: ["kong"] });
    expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("route table"), { kind: "info" });
    expect(h.log.at(-1)).toBe("reveal");
  });

  it("says when a copied line leaves its cache condition behind", () => {
    const h = lagging(cacheAsideFixture());
    const fetch = h.edges().find((e) => (e.data!.props?.caller as { onMiss?: string })?.onMiss)!;
    h.api.duplicate({ nodeIds: [fetch.source, fetch.target] });
    expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Cache condition"), { kind: "info" });
  });

  it("refuses more annotations than a diagram may hold, saying nothing", () => {
    const d = file();
    const full = ANNOTATION_LIMITS.maxAnnotations;
    d.annotations = Array.from({ length: full - 1 }, (_, i) => ({
      ...file().annotations![1],
      id: `t${i}`,
    }));
    const h = lagging(d);
    expect(h.api.duplicateInPlace({ nodeIds: ["t0", "t1"] }).size).toBe(0);
    expect(h.log).toEqual([]);
    h.api.duplicate({ nodeIds: ["t0", "t1"] });
    expect(h.log).toEqual(["marks"]);
    expect(h.api.duplicateInPlace({ nodeIds: ["t0"] }).size).toBe(1);
  });
});

describe("the clipboard", () => {
  const system = { text: "" as string | Promise<string>, written: [] as string[], fail: false };
  /** A fresh editor module: its clipboard starts empty, as in a new tab. */
  const tab = async () => {
    vi.resetModules();
    const { createEditor: create } = await import("./useEditor");
    return (d?: DiagramFile, over?: Record<string, unknown>) => lagging(d, over, create);
  };
  beforeEach(() => {
    Object.assign(system, { text: "", written: [], fail: false });
    vi.stubGlobal("navigator", {
      clipboard: {
        readText: async () => {
          if (system.fail) throw new Error("denied");
          return system.text;
        },
        writeText: async (text: string) => {
          system.written.push(text);
          if (system.fail) throw new Error("denied");
        },
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const clip = (over: Partial<ClipboardPayload> = {}) => ({ ...makePayload(file(), ["a"])!, ...over });

  it("copies to this tab and the system, marked when the diagram is private", async () => {
    const h = (await tab())();
    h.api.copy({ nodeIds: ["gone"] });
    expect([h.api.hasClipboard(), system.written]).toEqual([false, []]);
    h.api.copy({ nodeIds: ["a"] });
    expect(h.api.hasClipboard()).toBe(true);
    expect(system.written).toEqual([JSON.stringify(clip(), null, 2)]);
    expect(system.written[0]).not.toContain("private");
    h.api.copy({ nodeIds: ["gone"] });
    expect(h.api.hasClipboard()).toBe(true);
    const hidden = (await tab())(file(), { isPrivate: () => true });
    hidden.api.copy({ nodeIds: ["a"] });
    expect(JSON.parse(system.written[1])).toEqual({ ...clip(), private: true });
    expect(h.log).toEqual([]);
  });

  it("cuts what a boundary holds with it, after copying", async () => {
    system.fail = true;
    const h = (await tab())();
    h.api.cut({ groupIds: ["g"], edgeIds: ["ab"] });
    expect(JSON.parse(system.written[0]).nodes.map((n: { id: string }) => n.id)).toEqual(["in"]);
    expect(h.nodes().map((n) => n.id)).toEqual(["zone", "a", "b", "text", "shape"]);
    expect(h.edges()).toEqual([]);
    // What is copied is what was there, even where a change lands at once.
    const live = editorHarness(file());
    live.deps.setEditing = vi.fn();
    live.api.cut({ nodeIds: ["a"] });
    expect(JSON.parse(system.written[1]).nodes.map((n: { id: string }) => n.id)).toEqual(["a"]);
  });

  it("pastes this tab's copy first, else the system's, else nothing", async () => {
    const open = await tab();
    const h = open();
    for (const text of ["", "not a diagram"]) {
      system.text = text;
      await h.api.paste();
    }
    system.fail = true;
    await h.api.paste();
    expect(h.log).toEqual([]);
    system.fail = false;
    system.text = JSON.stringify(makePayload(file(), ["b"]));
    await h.api.paste({ x: 1000, y: 1000 });
    expect(at(h.nodes(), "b#1").position).toEqual({ x: 1000, y: 1000 });
    // Another diagram of the same tab has its copy too.
    open().api.copy({ nodeIds: ["a"] });
    await h.api.paste({ x: 2000, y: 1000 });
    expect(at(h.nodes(), "a#2").position).toEqual({ x: 2000, y: 1000 });
  });

  it("pastes into the document as it is when the system's answer comes", async () => {
    let answer = (_text: string) => {};
    system.text = new Promise<string>((resolve) => (answer = resolve));
    let hidden = false;
    const makePrivate = vi.fn(() => false);
    const h = (await tab())(file(), { newId: undefined, isPrivate: () => hidden, makePrivate });
    const pasted = h.api.paste({ x: 1000, y: 1000 });
    h.api.deleteElements({ nodeIds: ["b"] });
    const id = h.api.addNode("kafka.topic", { x: 3000, y: 0 })!;
    hidden = true;
    answer(JSON.stringify(clip({ nodes: [card(id, 0, 0)], private: true })));
    await pasted;
    // The edits made meanwhile stay, their ids aren't reused, and the diagram is already private.
    expect(makePrivate).not.toHaveBeenCalled();
    expect(h.nodes().map((n) => n.id)).not.toContain("b");
    expect(h.nodes().filter((n) => n.id.startsWith("topic-"))).toHaveLength(2);
  });

  it("makes the diagram private before private content lands, or doesn't paste", async () => {
    const open = await tab();
    const paste = (over: Record<string, unknown>, p = clip({ private: true })) => {
      const h = open(file(), over);
      h.api.pastePayload(p, { x: 1000, y: 1000 });
      return h.log;
    };
    const landed = ["marks", "id a", "nodes", "edges", "reveal"];
    expect(paste({ makePrivate: () => false })).toEqual([]);
    expect(paste({ makePrivate: () => false }, clip())).toEqual(landed);
    expect(paste({ makePrivate: () => false, isPrivate: () => true })).toEqual(landed);
    expect(paste({})).toEqual(landed);
    const h = open(file(), { makePrivate: () => (h.log.push("private"), true) });
    h.api.pastePayload(clip({ private: true }), { x: 1000, y: 1000 });
    expect(h.log).toEqual(["private", ...landed]);
  });

  it("centres a paste on the pointer, else on the view, or puts its corner where it is told", async () => {
    const open = await tab();
    const where = (over: Record<string, unknown>, to?: { x: number; y: number }) => {
      const h = open(file(), over);
      h.api.pastePayload(clip(), to);
      return h.nodes().find((n) => n.id === "a#1")?.position;
    };
    const pointer = () => ({ x: 1000, y: 700 });
    expect(where({ pointer })).toEqual({ x: 950, y: 680 });
    expect(where({ pointer: () => undefined })).toEqual({ x: 2950, y: 2980 });
    expect(where({ pointer }, { x: 1004, y: 706 })).toEqual({ x: 1000, y: 710 });
    expect(where({ pointer }, { x: 0, y: 0 })).toEqual({ x: 0, y: -80 });
    // Moved by whole steps of the grid: what was off it stays as far off.
    const off = open();
    off.api.pastePayload(clip({ nodes: [card("a", 13, 7)] }), { x: 1000, y: 1000 });
    expect(at(off.nodes(), "a#1").position).toEqual({ x: 1003, y: 997 });
    expect(where({}, { x: NaN, y: 0 })).toBeUndefined();
    expect(where({}, { x: 0, y: Infinity })).toBeUndefined();
    const endless = open();
    const groups = [{ id: "g", label: "", x: 0, y: 0, width: Infinity, height: 10 }];
    endless.api.pastePayload(clip({ groups }), { x: 1000, y: 1000 });
    expect(endless.log).toEqual([]);
  });
});
