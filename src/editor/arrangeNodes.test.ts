import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { toFlow } from "../canvas/convert";
import type { DiagramFlowEdge, DiagramFlowNode, FlowNode } from "../canvas/types";
import { toast } from "../interop/ui/toastRuntime";
import type { DiagramFile } from "../model/types";
import { editorHarness } from "../test/editorHarness";
import {
  arrangementOperands,
  boxOf,
  changedText,
  gridNudge,
  isBackdrop,
  isSolid,
  movedSince,
  placeNodes,
  placeTidied,
  positionDeltas,
  refitsOf,
  resized,
  selectionOf,
  shiftNodes,
  stepClear,
  toBack,
  toFront,
  withContents,
} from "./arrangeNodes";
import { loadLayoutCode } from "./layoutCode";
import { planTidy } from "./layouts";
import { createEditor, type EditorDeps } from "./useEditor";

// The layouts are here, as on an idle canvas; layoutCode.test.ts has them on their way.
beforeAll(loadLayoutCode);

const SIZE = { width: 100, height: 50 };
/** An outer boundary around an inner one with a card, a free card, and one of each annotation. */
const file = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "Arrange",
  groups: [
    { id: "outer", label: "Outer", x: 0, y: 0, width: 800, height: 600 },
    { id: "inner", label: "Inner", group: "outer", x: 100, y: 100, width: 300, height: 200 },
  ],
  nodes: [
    { id: "card", stencil: "service.go", label: "Card", group: "inner", x: 150, y: 150 },
    { id: "free", stencil: "service.go", label: "Free", x: 1000, y: 100 },
  ],
  annotations: [
    { id: "zone", kind: "zone", text: "Zone", x: 900, y: 50, width: 300, height: 200 },
    { id: "text", kind: "text", text: "Text", group: "outer", x: 20, y: 500, width: 120, height: 40 },
    { id: "note", kind: "note", text: "Note", x: 1000, y: 400, width: 150, height: 90 },
    { id: "shape", kind: "shape", shape: "rect", text: "Shape", x: 1300, y: 400, width: 150, height: 90 },
  ],
  edges: [],
});
const scene = () => toFlow(file()).nodes;
const at = (ns: readonly FlowNode[], id: string) => ns.find((n) => n.id === id)!;
const ids = (ns: readonly FlowNode[]) => ns.map((n) => n.id);
const places = (ns: readonly FlowNode[]) => Object.fromEntries(ns.map((n) => [n.id, n.position]));
const patched = (ns: FlowNode[], id: string, patch: object) =>
  ns.map((n) => (n.id === id ? ({ ...n, ...patch } as FlowNode) : n));

describe("what an arrangement works on", () => {
  it("measures a node by its measured size, then its own, then the renderer's", () => {
    const card = at(scene(), "card");
    expect(boxOf(card, SIZE)).toEqual({ id: "card", x: 150, y: 150, width: 100, height: 50 });
    const own = { ...card, width: 7, height: 8 };
    expect(boxOf(own, SIZE)).toMatchObject({ width: 7, height: 8 });
    expect(boxOf({ ...own, measured: { width: 9, height: 10 } }, SIZE)).toMatchObject({ width: 9, height: 10 });
  });

  it("tells the backdrops from what things stay off; a text is neither", () => {
    expect(ids(scene().filter(isBackdrop)).sort()).toEqual(["group:inner", "group:outer", "zone"]);
    expect(ids(scene().filter((n) => isSolid(n))).sort()).toEqual(["card", "free", "note", "shape"]);
  });

  it("takes the outermost selected subtrees, by model id", () => {
    const pick = (nodeIds: string[], groupIds: string[]) =>
      ids(arrangementOperands(scene(), { nodeIds, groupIds })).sort();
    expect(pick(["card", "text", "free"], ["inner"])).toEqual(["free", "group:inner", "text"]);
    expect(pick(["card", "text", "free"], ["outer", "inner"])).toEqual(["free", "group:outer"]);
    expect(pick([], ["group:inner"])).toEqual([]);
    // A boundary is an operand only as a boundary, never by its canvas id among the nodes.
    expect(pick(["free", "group:inner"], [])).toEqual(["free"]);
  });

  it("takes plain ids as nodes and annotations, never boundaries", () => {
    expect(ids(arrangementOperands(scene(), ["card", "zone", "group:inner", "gone"])).sort()).toEqual(["card", "zone"]);
  });

  it("reads nodes as a selection, boundaries by their model id", () => {
    const some = scene().filter((n) => ["group:inner", "card", "note"].includes(n.id));
    expect(selectionOf(some)).toEqual({ nodeIds: ["card", "note"], groupIds: ["inner"] });
  });
});

describe("moving", () => {
  it("measures only real moves, along either axis", () => {
    const pos = new Map([
      ["card", { x: 150, y: 150 }],
      ["free", { x: 990, y: 100 }],
      ["note", { x: 1000, y: 425 }],
    ]);
    expect(Object.fromEntries(positionDeltas(scene(), pos))).toEqual({
      free: { x: -10, y: 0 },
      note: { x: 0, y: 25 },
    });
  });

  it("measures a drag from where it started, keeping what ended where it was", () => {
    const origins = new Map([
      ["card", { x: 150, y: 150 }],
      ["free", { x: 990, y: 130 }],
      ["gone", { x: 0, y: 0 }],
    ]);
    expect(Object.fromEntries(movedSince(scene(), origins))).toEqual({
      card: { x: 0, y: 0 },
      free: { x: 10, y: -30 },
    });
  });

  it("carries a boundary's contents with the nearest moved boundary, except what has its own place", () => {
    const ns = scene();
    const outer = new Map([["group:outer", { x: 10, y: -20 }]]);
    expect(Object.fromEntries(withContents(ns, outer))).toEqual({
      "group:outer": { x: 10, y: -20 },
      "group:inner": { x: 110, y: 80 },
      card: { x: 160, y: 130 },
      text: { x: 30, y: 480 },
    });
    const both = new Map(outer).set("group:inner", { x: 200, y: 100 });
    expect(withContents(ns, both).get("card")).toEqual({ x: 250, y: 150 });
    expect(withContents(ns, new Map(outer).set("card", { x: 1, y: 2 })).get("card")).toEqual({ x: 1, y: 2 });
  });

  it("carries nothing when no boundary moves, or only another one does", () => {
    const ns = scene();
    const still = new Map([
      ["group:outer", { x: 0, y: 0 }],
      ["free", { x: 5, y: 5 }],
    ]);
    expect([...withContents(ns, still)]).toEqual([...still]);
    const inner = withContents(ns, new Map([["group:inner", { x: 0, y: 0 }]]));
    expect([...inner.keys()].sort()).toEqual(["card", "group:inner"]);
  });

  it("ends on boundaries that contain each other", () => {
    const loop = patched(scene(), "group:outer", { data: { ...at(scene(), "group:outer").data, group: "inner" } });
    const other = {
      ...at(loop, "group:outer"),
      id: "group:x",
      data: { ...at(loop, "group:outer").data, groupId: "x" },
    };
    const ns = [...loop, { ...other, data: { ...other.data, group: undefined } } as FlowNode];
    expect([...withContents(ns, new Map([["group:x", { x: 9, y: 9 }]])).keys()]).toEqual(["group:x"]);
  });

  it("places and shifts by id, leaving everything else the same object", () => {
    const ns = scene();
    const to = { x: 1000, y: 7 };
    const placed = placeNodes(
      ns,
      new Map([
        ["free", to],
        ["card", { x: 150, y: 150 }],
      ]),
    );
    expect(at(placed, "free").position).toBe(to);
    const shifted = shiftNodes(ns, new Set(["free"]), { x: 3, y: -4 });
    expect(at(shifted, "free").position).toEqual({ x: 1003, y: 96 });
    for (const next of [placed, shifted]) expect(next.filter((n, i) => n !== ns[i]).map((n) => n.id)).toEqual(["free"]);
    expect(places(ns)).toEqual(places(scene()));
  });

  it("resizes only the boundary named by its model id", () => {
    const rects = new Map(["inner", "card"].map((id) => [id, { x: 1, y: 2, width: 3, height: 4 }]));
    const ns = scene();
    const next = ns.map((n) => resized(n, rects));
    expect(at(next, "group:inner")).toMatchObject({ position: { x: 1, y: 2 }, width: 3, height: 4 });
    expect(next.filter((n, i) => n !== ns[i])).toHaveLength(1);
  });

  it("nudges the selection's corner to the next grid line, or a big step with Shift", () => {
    // The corner of three things: the first is neither the leftmost nor the topmost.
    const corner = { free: { x: 1006, y: 104 }, note: { x: 1003, y: 50 }, shape: { x: 1010, y: 8 } };
    const odd = Object.entries(corner).reduce(
      (ns, [id, position]) => patched(ns, id, { position, selected: true }),
      scene(),
    );
    expect(gridNudge(odd, 1, 0, false)).toEqual({ x: 7, y: 0 });
    expect(gridNudge(odd, 0, 1, false)).toEqual({ x: 0, y: 2 });
    expect(gridNudge(odd, 1, -1, true)).toEqual({ x: 47, y: -48 });
    expect(gridNudge(scene(), 1, 1, false)).toBeUndefined();
  });

  it("orders without losing or reordering the rest: front over all, back over the backdrops", () => {
    const ns = scene();
    const some = new Set(["group:inner", "card", "zone"]);
    const rest = ids(ns).filter((id) => !some.has(id));
    const picked = ids(ns).filter((id) => some.has(id));
    expect(ids(toFront(ns, some))).toEqual([...rest, ...picked]);
    const back = toBack(ns, new Set(["group:inner", "note", "zone"]));
    const backdrops = ids(ns.filter(isBackdrop));
    expect(ids(back)).toEqual([
      ...backdrops.filter((id) => id !== "group:outer"),
      "group:outer",
      "note",
      ...ids(ns.filter((n) => !isBackdrop(n) && n.id !== "note")),
    ]);
  });
});

describe("tidying", () => {
  const cards = (list: { id: string; x: number; y: number; group?: string; label?: string }[], more?: object) =>
    toFlow({
      format: "diagrams/v1",
      title: "Tidy",
      nodes: list.map((n) => ({ stencil: "service.go", label: n.id, ...n })),
      edges: [],
      ...more,
    }).nodes;
  const edge = (source: string, target: string, label?: string) =>
    ({ id: `${source}${target}`, source, target, data: { label } }) as DiagramFlowEdge;
  const plan = (ns: FlowNode[], names: string[], edges: DiagramFlowEdge[], direction?: "LR" | "TB", size = SIZE) =>
    planTidy(ns, ns.filter((n) => names.includes(n.id)) as DiagramFlowNode[], edges, direction, size);

  it("lays the picked cards out along the diagram's direction, left to right by default", () => {
    const ns = cards([
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 10, y: 10 },
    ]);
    for (const direction of ["LR", undefined] as const) {
      const { pos } = plan(ns, ["a", "b"], [edge("a", "b")], direction)!;
      expect(pos.get("b")!.x - pos.get("a")!.x).toBeGreaterThan(100);
      expect(pos.get("b")!.y).toBe(pos.get("a")!.y);
    }
    const down = plan(ns, ["a", "b"], [edge("a", "b")], "TB")!.pos;
    expect(down.get("b")!.y - down.get("a")!.y).toBeGreaterThan(50);
    expect(down.get("b")!.x).toBe(down.get("a")!.x);
    const back = plan(ns, ["a", "b"], [edge("b", "a")], "LR")!.pos;
    expect(back.get("a")!.x).toBeGreaterThan(back.get("b")!.x);
  });

  it("keeps room for a named line and for the current card size", () => {
    const ns = cards([
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 10, y: 10 },
    ]);
    const gap = (label?: string, size = SIZE) => {
      const { pos } = plan(ns, ["a", "b"], [edge("a", "b", label)], "LR", size)!;
      return pos.get("b")!.x - pos.get("a")!.x;
    };
    expect(gap("sends every new order")).toBeGreaterThan(gap());
    expect(gap(undefined, { width: 400, height: 50 })).toBeGreaterThan(gap() + 200);
  });

  it("lands clear of cards, notes and shapes that stay, and ignores text and zones", () => {
    const place = (annotation?: object) => {
      const ns = cards(
        [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 10, y: 10 },
        ],
        annotation ? { annotations: [{ id: "x", text: "X", x: 0, y: 0, width: 90, height: 40, ...annotation }] } : {},
      );
      return [...plan(ns, ["a", "b"], [edge("a", "b")])!.pos];
    };
    const alone = place();
    expect(place({ kind: "text" })).toEqual(alone);
    expect(place({ kind: "zone" })).toEqual(alone);
    expect(place({ kind: "note" })).not.toEqual(alone);
    expect(place({ kind: "shape", shape: "rect" })).not.toEqual(alone);
  });

  it("grows a boundary to keep its cards, never over what isn't its own, or gives up", () => {
    const group = { id: "g", label: "G", x: 0, y: 0, width: 200, height: 200 };
    const list = [
      { id: "a", x: 20, y: 60, group: "g" },
      { id: "b", x: 40, y: 80, group: "g" },
    ];
    const ns = cards(list, { groups: [group] });
    const { pos, grow } = plan(ns, ["a", "b"], [edge("a", "b")])!;
    expect(grow.get("g")!.width).toBeGreaterThan(200);
    const next = placeTidied(ns, { pos, grow });
    expect(at(next, "group:g").width).toBe(grow.get("g")!.width);
    expect(at(next, "b").position).toBe(pos.get("b"));
    // The first card is already where the plan puts it.
    expect(pos.get("a")).toEqual({ x: 20, y: 60 });
    expect(at(next, "a")).toBe(at(ns, "a"));
    // Boxed in on every side: a card in no boundary lies along each one.
    const wall = (id: string, x: number, y: number) => ({ id, x, y });
    const walls = [
      ...[0, 1, 2].flatMap((i) => [wall(`t${i}`, i * 100 - 50, -60), wall(`u${i}`, i * 100 - 50, 210)]),
      ...[0, 1, 2, 3].flatMap((i) => [wall(`l${i}`, -110, i * 60), wall(`r${i}`, 210, i * 60)]),
    ];
    const boxed = cards([...list, ...walls], { groups: [group] });
    expect(plan(boxed, ["a", "b"], [edge("a", "b")])).toBeNull();
  });

  it("looks on when a boundary can't grow at the first place, over a card that hasn't been measured", () => {
    const group = { id: "g", label: "G", x: 0, y: 0, width: 300, height: 200 };
    const list = [
      { id: "a", x: 100, y: 60, group: "g" },
      { id: "b", x: 110, y: 70, group: "g" },
    ];
    const tidy = (others: { id: string; x: number; y: number }[]) =>
      plan(cards([...list, ...others], { groups: [group] }), ["a", "b"], [edge("a", "b")], "TB")!;
    const free = tidy([]);
    expect(free.pos.get("a")).toEqual({ x: 100, y: 60 });
    expect(free.grow.get("g")!.height).toBeGreaterThan(230);
    // Its corner is outside the grown boundary; its body reaches in.
    const { pos, grow } = tidy([{ id: "c", x: -60, y: 230 }]);
    expect(pos.get("a")).not.toEqual({ x: 100, y: 60 });
    expect(grow.get("g")!.y + grow.get("g")!.height).toBeLessThanOrEqual(230);
  });

  it("doesn't count where a tidied card was against the boundary that grows there", () => {
    const list = [
      { id: "a", x: 100, y: 90, group: "g" },
      { id: "b", x: 170, y: 90 },
    ];
    const ns = cards(list, { groups: [{ id: "g", label: "G", x: 0, y: 0, width: 150, height: 150 }] });
    const { pos, grow } = plan(ns, ["a", "b"], [edge("a", "b")])!;
    expect(pos.get("a")).toEqual({ x: 100, y: 90 });
    expect(grow.get("g")!.width).toBeGreaterThan(170);
  });

  it("lands clear of the whole of a card that hasn't been measured", () => {
    const tidy = (others: { id: string; x: number; y: number }[]) =>
      plan(cards([{ id: "a", x: 0, y: 0 }, { id: "b", x: 10, y: 10 }, ...others]), ["a", "b"], [edge("a", "b")])!.pos;
    expect(tidy([]).get("a")).toEqual({ x: 0, y: 0 });
    expect(tidy([{ id: "c", x: -90, y: 0 }]).get("a")).not.toEqual({ x: 0, y: 0 });
  });

  it("never moves a boundary, whatever its canvas id is called in the plan", () => {
    const ns = scene();
    const pos = new Map([["group:inner", { x: 1, y: 1 }]]);
    expect(placeTidied(ns, { pos, grow: new Map() }).every((n, i) => n === ns[i])).toBe(true);
  });

  it("fits every boundary to its contents bottom-up, at the current card size", () => {
    const refits = refitsOf(scene(), SIZE);
    expect([...refits.keys()].sort()).toEqual(["inner", "outer"]);
    expect(refits.get("inner")).toEqual({ x: 110, y: 86, width: 180, height: 154 });
    const empty = cards([], {
      groups: [
        { id: "outer", label: "", x: 0, y: 0, width: 9, height: 9 },
        { id: "inner", label: "", group: "outer", x: 0, y: 0, width: 9, height: 9 },
      ],
    }).map((n) => ({ ...n, width: undefined, height: undefined }));
    expect(refitsOf(empty, SIZE).get("outer")).toMatchObject({ width: 180, height: 154 });
    expect(refitsOf(scene(), { width: 200, height: 90 }).get("inner")).toMatchObject({ width: 280, height: 194 });
  });
});

describe("a text that grew", () => {
  const rect = { x: 20, y: 500, width: 120, height: 40 };

  it("is a text whose own box isn't the one it had", () => {
    const ns = patched(scene(), "text", { measured: { width: 1, height: 1 } });
    expect(changedText(ns, "text", undefined)).toEqual(rect);
    expect(changedText(ns, "text", { ...rect })).toBeNull();
    for (const key of ["x", "y", "width", "height"] as const)
      expect(changedText(ns, "text", { ...rect, [key]: 1 }), key).toEqual(rect);
    for (const id of ["gone", "card", "note", "group:outer"]) expect(changedText(ns, id, undefined), id).toBeNull();
  });

  const b = { x: 0, y: 0, width: 100, height: 20 };
  const near = { x: 103, y: 0, width: 50, height: 20 };
  const above = { x: 0, y: 23, width: 50, height: 20 };

  it("steps off what it now covers or nearly touches, and says which", () => {
    expect(stepClear(b, undefined, [near], [])!.hit).toBe("node");
    expect(stepClear(b, undefined, [above], [])!.hit).toBe("node");
    expect(stepClear(b, undefined, [{ x: -53, y: -23, width: 50, height: 20 }], [])!.hit).toBe("node");
    expect(stepClear(b, undefined, [], [near])!.hit).toBe("edge");
    expect(stepClear(b, undefined, [near], [near])!.hit).toBe("node");
    expect(stepClear(b, undefined, [{ ...near, x: 105 }], [{ ...above, y: 25 }])).toBeNull();
    const before = { x: -54.5, y: 0, width: 50, height: 20 };
    const under = { x: 0, y: -24.5, width: 50, height: 20 };
    expect(stepClear(b, undefined, [before, under], [])).toBeNull();
  });

  it("stays over what it covered before", () => {
    expect(stepClear(b, { ...b, width: 101 }, [near], [])).toBeNull();
    expect(stepClear(b, { ...b, width: 50 }, [near], [])!.hit).toBe("node");
  });

  it("goes to the nearest place clear of the nodes and the lines, on whole pixels", () => {
    const { position } = stepClear({ ...b, x: 0.4, y: 0.4 }, undefined, [near], [])!;
    // A multiple of the 10 px step from 0.4, clear of the card by 12.
    expect(position).toEqual({ x: -10, y: 0 });
    const line = { x: -40, y: 0, width: 25, height: 20 };
    const other = stepClear({ ...b, x: 0.4, y: 0.4 }, undefined, [near], [line])!.position;
    expect(other).not.toEqual(position);
    expect(Number.isInteger(other.x) && Number.isInteger(other.y)).toBe(true);
  });

  it("looks as far as 400 px, and stays when nowhere near is free", () => {
    const tall = { x: -5000, y: -290, width: 10_000, height: 600 };
    expect(Math.abs(stepClear(b, undefined, [tall], [])!.position.y)).toBeGreaterThan(300);
    // Open only upwards: 400 px is the last step tried.
    const wall = (y: number) => ({ x: -5000, y, width: 10_000, height: 9000 });
    expect(stepClear(b, undefined, [wall(-365)], [])!.position).toEqual({ x: 0, y: -400 });
    expect(stepClear(b, undefined, [wall(-375)], [])).toBeNull();
    expect(stepClear(b, undefined, [{ x: -5000, y: -5000, width: 10_000, height: 10_000 }], [])).toBeNull();
  });
});

/** An editor whose React Flow store stays at the first render, recording every step it takes in order. */
function lagging(d: DiagramFile, over: Partial<EditorDeps> = {}) {
  const flow = toFlow(d);
  const log: string[] = [];
  let nodes = flow.nodes;
  let edges = flow.edges;
  const rf = {
    getNodes: () => flow.nodes,
    getEdges: () => flow.edges,
    getNode: (id: string) => at(flow.nodes, id),
  } as unknown as Parameters<typeof createEditor>[0];
  const deps = {
    meta: flow.meta,
    nodeSize: SIZE,
    prefs: { snap: true },
    history: { hint: (merge?: string) => log.push(`hint ${merge ?? ""}`.trim()) },
    setNodes: (ns: FlowNode[]) => void (log.push("nodes"), (nodes = ns)),
    setEdges: (es: DiagramFlowEdge[]) => void (log.push("edges"), (edges = es)),
    edgeMarks: () => (log.push("marks"), []),
    fit: () => log.push("fit"),
    ...over,
  } as unknown as EditorDeps;
  return { ...createEditor(rf, deps), rf, deps, log, nodes: () => nodes, edges: () => edges, start: flow.nodes };
}

describe("the editor around them", () => {
  afterEach(() => toast.dismiss());
  const bent = (): DiagramFile => ({
    ...file(),
    edges: [{ id: "e", from: "card", to: "free", waypoints: [{ x: 500, y: 50 }] }],
  });

  it("moves what the store has selected, over edits React has not committed yet", () => {
    const h = lagging(bent());
    h.start.forEach((n) => (n.selected = ["group:inner", "free"].includes(n.id)));
    h.api.updateNode("free", { label: "Renamed" });
    h.log.length = 0;
    h.api.moveSelection(5, -5);
    expect(h.log).toEqual(["hint nudge", "edges", "nodes"]);
    expect(at(h.nodes(), "free")).toMatchObject({ position: { x: 1005, y: 95 }, data: { label: "Renamed" } });
    expect(at(h.nodes(), "card").position).toEqual({ x: 155, y: 145 });
    expect(at(h.nodes(), "group:outer")).toBe(at(h.start, "group:outer"));
    expect(h.edges()[0].data!.waypoints).toEqual([{ x: 505, y: 45 }]);
  });

  it("opens no step and moves nothing without a selection", () => {
    const h = lagging(bent());
    h.api.moveSelection(5, 5);
    h.api.nudge(1, 0, false);
    expect(h.log).toEqual([]);
  });

  it("nudges by the grid with Snapping on, and by 1 or 10 px with it off", () => {
    const step = (snap: boolean, far: boolean) => {
      const h = lagging(file(), { prefs: { snap } as EditorDeps["prefs"] });
      const free = at(h.start, "free");
      Object.assign(free, { selected: true, position: { x: 1003, y: 104 } });
      h.api.nudge(1, -1, far);
      const { x, y } = at(h.nodes(), "free").position;
      return [x - 1003, y - 104];
    };
    expect(step(true, false)).toEqual([7, -4]);
    expect(step(true, true)).toEqual([47, -54]);
    expect(step(false, false)).toEqual([1, -1]);
    expect(step(false, true)).toEqual([10, -10]);
  });

  it("moves a dropped selection clear with its lines, in the drop's own step, or not at all", () => {
    const d = bent();
    d.nodes[0] = { ...d.nodes[0], x: 1050, y: 110, group: undefined };
    d.edges[0].to = "card";
    const h = lagging(d);
    h.api.keepClear({ nodeIds: ["card"] });
    expect(h.log).toEqual(["marks", "edges", "nodes"]);
    const card = at(h.nodes(), "card").position;
    expect(card).not.toEqual({ x: 1050, y: 110 });
    expect(h.edges()[0].data!.waypoints).toEqual([{ x: 500 + card.x - 1050, y: 50 + card.y - 110 }]);
    const clear = lagging(file());
    clear.api.keepClear({ nodeIds: ["card"] });
    clear.api.keepClear({ nodeIds: [] });
    expect(clear.log).toEqual(["marks"]);
  });

  it("moves clear along one axis alone, sideways or down", () => {
    const moved = (wall: { x: number; y: number; width: number; height: number }) => {
      const d = file();
      d.annotations = [{ id: "wall", kind: "note", text: "", ...wall }];
      const h = lagging(d);
      h.api.keepClear({ nodeIds: ["free"] });
      const { x, y } = at(h.nodes(), "free").position;
      return [x - 1000, y - 100];
    };
    const [sideX, sideY] = moved({ x: 1080, y: -900, width: 100, height: 2000 });
    expect(sideX).toBeLessThan(0);
    expect(sideY).toBe(0);
    const [downX, downY] = moved({ x: 0, y: 30, width: 2000, height: 90 });
    expect(downX).toBe(0);
    expect(downY).not.toBe(0);
  });

  it("carries a drag's lines from the staged places, committing only lines", () => {
    const h = lagging({ ...bent(), edges: [{ ...bent().edges[0], from: "free" }] });
    h.api.carryRoutes(new Map([["free", { x: 990, y: 130 }]]));
    expect(h.log).toEqual(["edges"]);
    expect(h.edges()[0].data!.waypoints).toEqual([{ x: 510, y: 20 }]);
  });

  it("lines things up from the store, spread across the line, over staged edits", () => {
    const placed = (run: (api: ReturnType<typeof lagging>["api"]) => void) => {
      const h = lagging(file());
      h.api.updateNode("free", { label: "Renamed" });
      h.log.length = 0;
      run(h.api);
      expect(h.log).toEqual(["nodes"]);
      expect(at(h.nodes(), "free").data).toMatchObject({ label: "Renamed" });
      return places(h.nodes());
    };
    const operands = { nodeIds: ["free", "note", "shape"], groupIds: [] };
    for (const mode of ["left", "center", "right"] as const) {
      const p = placed((api) => api.align({ ...operands, nodeIds: ["zone", "free"] }, mode));
      expect(p.free.y - p.zone.y, mode).toBeGreaterThanOrEqual(240);
    }
    const top = placed((api) => api.align({ ...operands, nodeIds: ["zone", "free"] }, "top"));
    expect(top.free.y).toBe(top.zone.y);
    expect(top.free.x - top.zone.x).toBeGreaterThanOrEqual(340);
    // Equal gaps of 25 px sideways and of 80 px down between the first and the last.
    const across = placed((api) => api.distribute(operands, "h"));
    expect([across.free.x, across.note.x, across.shape.x]).toEqual([1000, 1125, 1300]);
    const down = placed((api) => api.distribute(operands, "v"));
    expect([down.free.y, down.note.y, down.shape.y]).toEqual([100, 230, 400]);
    // Three in one row that don't fit between the outer two step apart instead of overlapping.
    const row = { ...file(), groups: [], annotations: [] };
    row.nodes = ["a", "b", "c"].map((id, i) => ({ id, stencil: "service.go", label: id, x: i * 60, y: 0 }));
    const tight = lagging(row);
    tight.api.distribute(["a", "b", "c"], "h");
    expect(tight.nodes().map((n) => n.position.x)).toEqual([0, 140, 280]);
  });

  it("takes places from the store and moves from the staged ones", () => {
    const h = lagging({ ...bent(), edges: [{ ...bent().edges[0], to: "card" }] });
    h.start.forEach((n) => (n.selected = ["group:inner", "free"].includes(n.id)));
    h.api.moveSelection(5, 0);
    h.api.align({ nodeIds: ["free"], groupIds: [] }, "left");
    expect(at(h.nodes(), "free").position).toEqual({ x: 1000, y: 100 });
    // The boundary goes back to where the store has it, and takes its card and the card's line back with it.
    h.api.align({ nodeIds: [], groupIds: ["inner"] }, "left");
    expect(at(h.nodes(), "group:inner").position).toEqual({ x: 100, y: 100 });
    expect(at(h.nodes(), "card").position).toEqual({ x: 150, y: 150 });
    expect(h.edges()[0].data!.waypoints).toEqual([{ x: 500, y: 50 }]);
    expect(h.log.slice(-2)).toEqual(["edges", "nodes"]);
    h.api.moveSelection(7, 0);
    h.api.carryRoutes(new Map([["card", { x: 150, y: 150 }]]));
    expect(h.edges()[0].data!.waypoints).toEqual([{ x: 514, y: 50 }]);
  });

  it("measures a nudge in the store, and a tidied card's move from its staged place", () => {
    const h = lagging(file());
    Object.assign(at(h.start, "free"), { selected: true, position: { x: 1003, y: 100 } });
    h.api.moveSelection(2, 0);
    h.api.nudge(1, 0, false);
    expect(at(h.nodes(), "free").position.x).toBe(1012);

    const d = bent();
    d.nodes = ["a", "b", "c"].map((id, i) => ({
      id,
      stencil: "service.go",
      label: id,
      x: 2000 + i * 9,
      y: 2000 + i * 900,
    }));
    d.edges = [{ id: "ac", from: "a", to: "c", waypoints: [{ x: 1, y: 1 }] }];
    const reset = (staged: boolean) => {
      const t = lagging(d);
      if (staged) t.start.forEach((n) => (n.selected = n.id === "a"));
      t.api.moveSelection(5, 0);
      t.api.tidy(["a", "b"]);
      expect(at(t.nodes(), "a").position).toEqual({ x: 2000, y: 2000 });
      return !t.edges()[0].data!.waypoints;
    };
    // The tidy leaves this card where the store has it: its line is reset only if a staged edit had moved it.
    expect([reset(true), reset(false)]).toEqual([true, false]);
  });

  it("selects all and moves the selection as the store has them, not what React has yet to commit", () => {
    const h = lagging(bent());
    const id = h.api.addNode("service.go", { x: 3000, y: 3000 });
    const edge = h.api.connect("free", "note");
    h.api.selectAll();
    const selection = h.api.getSelection();
    expect(selection.nodeIds).toContain("free");
    expect(selection.nodeIds).not.toContain(id);
    expect(selection.edgeIds).toEqual(["e"]);
    expect(edge).not.toBeNull();

    const m = lagging(file());
    m.start.forEach((n) => (n.selected = n.id === "free"));
    m.api.select({ nodeIds: ["note"] });
    m.api.moveSelection(10, 0);
    expect(at(m.nodes(), "free").position).toEqual({ x: 1010, y: 100 });
    expect(at(m.nodes(), "note").position).toEqual({ x: 1000, y: 400 });
  });

  it("looks for a clear place from the store, whatever is staged", () => {
    const d = file();
    d.annotations = [{ id: "wall", kind: "note", text: "", x: 1050, y: 100, width: 100, height: 50 }];
    const h = lagging(d);
    h.start.forEach((n) => (n.selected = n.id === "free"));
    h.api.moveSelection(5000, 0);
    h.api.keepClear({ nodeIds: ["free"] });
    // Clear already where it is staged, but not in the store: it is moved by what the store needs.
    expect(at(h.nodes(), "free").position).not.toEqual({ x: 6000, y: 100 });

    const added = lagging(d);
    added.api.addNode("service.go", { x: 200, y: 175 });
    const before = added.nodes();
    added.api.keepClear({ nodeIds: ["card"] });
    expect(added.nodes()).toBe(before);
  });

  it("lets a text lie under a card, but moves a grown text off another text", () => {
    const d = file();
    d.nodes = [d.nodes[1]];
    d.annotations = [
      { id: "text", kind: "text", text: "Text", x: 1010, y: 110, width: 120, height: 40 },
      { id: "other", kind: "text", text: "Other", x: 1110, y: 110, width: 120, height: 40 },
    ];
    const h = lagging(d);
    h.api.keepClear({ nodeIds: ["free"] });
    expect(h.log).toEqual(["marks"]);
    const texts = lagging({ ...d, nodes: [] });
    expect(texts.api.keepTextClear("text", { x: 1010, y: 110, width: 40, height: 40 })).toBe("node");
  });

  it("compares a grown text's box in the store, not a staged one", () => {
    const d = file();
    const box = { x: 700, y: 110, width: 120, height: 40 };
    d.annotations = [{ id: "text", kind: "text", text: "Text", ...box }];
    const h = lagging(d);
    h.api.updateAnnotation("text", { x: 1010 });
    expect(h.api.keepTextClear("text", box)).toBeNull();
  });

  it("tidies by the lines in the store, not by one still staged", () => {
    const d = file();
    d.groups = [];
    d.annotations = [];
    d.nodes = ["a", "b"].map((id, i) => ({ id, stencil: "service.go", label: id, x: i * 10, y: i * 10 }));
    const tidied = (connected: "file" | "staged" | "no") => {
      const h = lagging({ ...d, edges: connected === "file" ? [{ id: "ab", from: "a", to: "b" }] : [] });
      if (connected === "staged") h.api.connect("a", "b");
      h.api.tidy(["a", "b"]);
      return places(h.nodes());
    };
    expect(tidied("file")).not.toEqual(tidied("no"));
    expect(tidied("staged")).toEqual(tidied("no"));
  });

  it.each(["transferBoundary", "moveIntoBoundary"] as const)(
    "%s takes staged cards, and their lines from their staged places",
    async (command) => {
      const d = file();
      d.edges = [{ id: "loop", from: "free", to: "free", waypoints: [{ x: 1000, y: 100 }] }];
      const h = lagging(d, { announceSelection: () => {} });
      h.start.forEach((n) => (n.selected = n.id === "free"));
      h.api.moveSelection(70, 30);
      h.api.updateNode("free", { label: "Renamed" });
      const added = h.api.addNode("service.go", { x: 1070, y: 230 })!;
      expect(await h.api[command](["free", added], "outer")).toBe(true);
      const free = at(h.nodes(), "free");
      expect(free.data).toMatchObject({ label: "Renamed", group: "outer" });
      expect(at(h.nodes(), added).data.group).toBe("outer");
      // The bend started on the card's corner and stays there.
      expect(h.edges()[0].data!.waypoints).toEqual([free.position]);
    },
  );

  it("arranges at the card size of the moment", () => {
    const h = lagging(file());
    h.updateDeps(h.rf, { ...h.deps, nodeSize: { width: 400, height: 50 } });
    h.api.align({ nodeIds: ["free", "note"], groupIds: [] }, "right");
    // 400 px wide from 1000: the note, 150 px wide, ends where it does.
    expect(at(h.nodes(), "note").position.x).toBe(1250);
  });

  it("does nothing at all for an empty arrangement", () => {
    const h = lagging(bent());
    h.api.align([], "left");
    h.api.distribute(["group:inner"], "h");
    expect(h.log).toEqual([]);
    expect(h.api.getDocumentVersion().revision).toBe(0);
  });

  it("tidies as one step, and says so only when there is no room", () => {
    const d = bent();
    d.nodes = ["a", "b"].map((id, i) => ({ id, stencil: "service.go", label: id, x: 2000 + i * 10, y: 2000 }));
    d.edges = [{ id: "ab", from: "a", to: "b", waypoints: [{ x: 1, y: 1 }] }];
    const h = lagging(d);
    vi.spyOn(Date, "now").mockReturnValueOnce(42);
    expect(h.api.tidy(["a", "b", "note"])).toBe(true);
    vi.restoreAllMocks();
    expect(h.log).toEqual(["hint tidy:42", "edges", "nodes"]);
    expect(h.edges()[0].data!.waypoints).toBeUndefined();
    expect(at(h.nodes(), "note")).toBe(at(h.start, "note"));

    toast.dismiss();
    const none = lagging(d);
    expect(none.api.tidy(["a", "note"])).toBe(false);
    expect(toast.current).toBeNull();
    d.annotations = [{ id: "all", kind: "note", text: "", x: -20_000, y: -20_000, width: 40_000, height: 40_000 }];
    const full = lagging(d);
    expect(full.api.tidy(["a", "b"])).toBe(false);
    expect(toast.current).not.toBeNull();
    expect([...none.log, ...full.log]).toEqual([]);
  });

  it("tidies along the diagram's direction, at the card size of the moment", () => {
    const d = file();
    d.direction = "TB";
    d.groups = [];
    d.annotations = [];
    d.nodes = ["a", "b"].map((id, i) => ({ id, stencil: "service.go", label: id, x: i * 10, y: 0 }));
    d.edges = [{ id: "ab", from: "a", to: "b" }];
    const drop = (height: number) => {
      const h = lagging(d);
      h.updateDeps(h.rf, { ...h.deps, nodeSize: { width: 100, height } });
      h.api.tidy(["a", "b"]);
      const p = places(h.nodes());
      expect(p.a.x).toBe(p.b.x);
      return p.b.y - p.a.y;
    };
    expect(drop(50)).toBeGreaterThan(50);
    expect(drop(500)).toBeGreaterThan(500);
  });

  it("moves a grown text in a step of its own, reading the lines only when it changed", () => {
    const d = file();
    d.annotations = [
      { id: "text", kind: "text", text: "Text", x: 900, y: 110, width: 120, height: 40 },
      { id: "zone", kind: "zone", text: "", x: 800, y: 0, width: 600, height: 400 },
    ];
    const h = lagging(d);
    const box = { x: 900, y: 110, width: 120, height: 40 };
    expect(h.api.keepTextClear("text", box)).toBeNull();
    expect(h.log).toEqual([]);
    expect(h.api.keepTextClear("text", { ...box, width: 80 })).toBe("node");
    expect(h.log).toEqual(["marks", "hint keep-text-clear", "nodes"]);
    expect(at(h.nodes(), "text").position).not.toEqual({ x: 900, y: 110 });
    expect(at(h.nodes(), "free")).toBe(at(h.start, "free"));
    expect(lagging(d).api.keepTextClear("text", { ...box, width: 110 })).toBeNull();

    const edge = lagging(
      { ...d, nodes: [], edges: [] },
      { edgeMarks: () => [{ x: 1010, y: 120, width: 9, height: 9, edge: "e" }] },
    );
    expect(edge.api.keepTextClear("text")).toBe("edge");
    const unmarked = lagging({ ...d, nodes: [] }, { edgeMarks: undefined });
    expect(unmarked.api.keepTextClear("text")).toBeNull();
    expect(unmarked.log).toEqual([]);
  });

  it("moves a card into a boundary off the notes in it, growing the boundary, and carries its line", async () => {
    const move = async (notes: { x: number; y: number }[]) => {
      const d = file();
      d.groups = [{ id: "g", label: "", x: 0, y: 0, width: 300, height: 200 }];
      d.nodes = [{ ...d.nodes[1] }];
      d.annotations = notes.map((n, i) => ({ id: `note${i}`, kind: "note", text: "", width: 220, height: 120, ...n }));
      d.annotations = d.annotations.map((n) => ({ ...n, group: "g" }));
      d.edges = [{ id: "loop", from: "free", to: "free", waypoints: [{ x: 1000, y: 100 }] }];
      const h = lagging(d, { announceSelection: () => {} });
      expect(await h.api.transferBoundary(["free"], "g")).toBe(true);
      const { x, y } = at(h.nodes(), "free").position;
      expect(h.edges()[0].data!.waypoints).toEqual([{ x, y }]);
      return { x, y, group: at(h.nodes(), "group:g") };
    };
    const alone = await move([]);
    const beside = await move([{ x: 40, y: 40 }]);
    expect(beside).not.toMatchObject({ x: alone.x, y: alone.y });
    expect(beside.x >= 260 || beside.y >= 160 || beside.x <= -60 || beside.y <= -10).toBe(true);
    expect([beside.group.width, beside.group.height]).not.toEqual([300, 200]);
  });

  it("puts a card in a boundary with its line", async () => {
    const h = lagging({ ...bent(), edges: [{ ...bent().edges[0], from: "free" }] });
    expect(await h.api.moveIntoBoundary(["free"], "inner")).toBe(true);
    const { x, y } = at(h.nodes(), "free").position;
    expect(x).toBeLessThan(500);
    expect(h.edges()[0].data!.waypoints).toEqual([{ x: x - 500, y: y - 50 }]);
  });

  it("restacks the staged nodes without a step of its own", () => {
    const h = lagging(file());
    h.api.updateNode("card", { label: "Renamed" });
    h.log.length = 0;
    h.api.bringToFront(["card"]);
    expect(h.nodes().at(-1)).toMatchObject({ id: "card", data: { label: "Renamed" } });
    h.api.sendToBack(["card"]);
    expect(ids(h.nodes().filter((n) => !isBackdrop(n)))[0]).toBe("card");
    expect(h.log).toEqual(["nodes", "nodes"]);
  });

  it("lays out, refits the boundaries that hold something, then fits the view", () => {
    const h = lagging(file());
    h.api.autoLayout();
    expect(h.log).toEqual(["nodes", "hint", "nodes", "fit"]);
    // Around where the layout just put the card, not where the store still has it.
    const { x, y } = at(h.nodes(), "card").position;
    expect({ x, y }).not.toEqual({ x: 150, y: 150 });
    expect(at(h.nodes(), "group:inner")).toMatchObject({ position: { x: x - 40, y: y - 64 }, width: 180, height: 154 });
    const flat = lagging({ ...file(), groups: [], nodes: [file().nodes[1]], annotations: [] });
    flat.api.autoLayout();
    expect(flat.log).toEqual(["nodes", "fit"]);
  });

  it("reads the selection from the staged nodes, boundaries by model id", () => {
    const h = editorHarness(file());
    h.api.selectAll();
    expect(h.api.getSelection()).toEqual({
      nodeIds: ids(h.nodes().filter((n) => n.type !== "boundary")),
      groupIds: expect.arrayContaining(["outer", "inner"]),
      edgeIds: [],
    });
    h.api.select({ nodeIds: ["card"], groupIds: ["inner"] });
    expect(h.api.getSelection()).toEqual({ nodeIds: ["card"], groupIds: ["inner"], edgeIds: [] });
    const staged = lagging(file());
    staged.api.select({ groupIds: ["outer"] });
    expect(staged.api.getSelection()).toEqual({ nodeIds: [], groupIds: ["outer"], edgeIds: [] });
  });
});
