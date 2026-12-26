import type { ReactFlowInstance } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { estimateCardSize } from "../canvas/nodes/size";
import { fromFlow, toFlow } from "../canvas/convert";
import { overlaps, type Box } from "../canvas/placement";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import { seededRandom } from "../collab/random";
import { HistoryController } from "../editor/historyController";
import { createEditor, type EditorDeps } from "../editor/useEditor";
import type { CanvasSnapshot } from "../editor/useHistory";
import { createEngine } from "../sim/engine";
import { validateDiagram } from "../interop/native";
import type { DiagramFile, DiagramNode, Simulation } from "../model/types";
import { PATTERNS, patternDiagram, type PatternId, type PatternShape } from "./catalog";
import { placePattern, type PatternTarget } from "./place";

const IDS = Object.keys(PATTERNS) as PatternId[];
const SIZE = { width: 220, height: 72 };

/** The real editor and history, without a browser. */
function open(d: DiagramFile, center = { x: 0, y: 0 }) {
  let state: CanvasSnapshot = toFlow(d);
  const history = new HistoryController(state, 0);
  let time = 0;
  const rf = {
    getNodes: () => state.nodes,
    getNode: (id: string) => state.nodes.find((n) => n.id === id),
    getEdges: () => state.edges,
  } as ReactFlowInstance<FlowNode, DiagramFlowEdge>;
  const steps = history.history.entries.length;
  const deps = {
    slug: "patterns",
    editing: true,
    meta: state.meta,
    setMeta: (v: unknown) => void (state = { ...state, meta: typeof v === "function" ? v(state.meta) : v }),
    setNodes: (v: unknown) => void (state = { ...state, nodes: typeof v === "function" ? v(state.nodes) : v }),
    setEdges: (v: unknown) => void (state = { ...state, edges: typeof v === "function" ? v(state.edges) : v }),
    nodeSize: SIZE,
    viewCenter: () => center,
    history: { hint: () => {}, canUndo: false, canRedo: false },
  } as unknown as EditorDeps;
  const { api, updateDeps } = createEditor(rf, deps);
  const file = () => fromFlow(state.meta, state.nodes, state.edges);
  return {
    file,
    add(id: PatternId, to: PatternTarget = {}) {
      let placed: ReturnType<typeof placePattern> | undefined;
      const ok = api.addPiece((c) => (placed = placePattern(id, c, to)));
      updateDeps(rf, { ...deps, meta: state.meta });
      history.commit(state, undefined, ++time);
      return { ok, ...placed! };
    },
    undo() {
      state = history.step("undo", { nodes: [], edges: [] })!;
      return file();
    },
    steps: () => history.history.entries.length - steps,
    selected: () => state.nodes.filter((n) => n.selected).map((n) => n.id),
    selectedEdges: () => state.edges.filter((e) => e.selected).map((e) => e.id),
  };
}

const boxOf = (n: DiagramNode): Box => {
  const { width, height } = estimateCardSize(n.label, n.sublabel);
  return { x: n.x, y: n.y, width: Math.max(width, SIZE.width), height: Math.max(height, SIZE.height) };
};
const grown = (b: Box, by: number): Box => ({
  x: b.x - by,
  y: b.y - by,
  width: b.width + by * 2,
  height: b.height + by * 2,
});
const contains = (a: Box, b: Box) =>
  b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

const base = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p4-w3", requestRoutes: [] },
  title: "A small shop",
  nodes: [],
  edges: [],
  ...over,
});
const card = (id: string, x: number, y: number, stencil = "generic.service", group?: string): DiagramNode => ({
  id,
  stencil,
  label: id,
  x,
  y,
  ...(group ? { group } : {}),
});
const pair = () =>
  base({
    nodes: [card("checkout", 0, 0), card("billing", 400, 0)],
    edges: [{ id: "tell", from: "checkout", to: "billing", kind: "async", label: "Order placed" }],
  });

/** What has to hold wherever a pattern goes. */
function expectSound(id: PatternId, before: DiagramFile, after: DiagramFile, into?: string) {
  expect(validateDiagram(after)).toMatchObject({ ok: true });
  // What was there is there, as it was: only the connection it went into changes, and a boundary may grow.
  const old = new Set(before.nodes.map((n) => n.id));
  expect(after.nodes.filter((n) => old.has(n.id))).toEqual(before.nodes);
  expect(after.annotations).toEqual(before.annotations);
  for (const e of before.edges) if (e.id !== into) expect(after.edges.find((x) => x.id === e.id)).toEqual(e);
  for (const g of before.groups ?? []) {
    const now = after.groups!.find((x) => x.id === g.id)!;
    expect({ ...now, x: g.x, y: g.y, width: g.width, height: g.height }).toEqual(g);
    expect(contains(now, g)).toBe(true);
  }
  // Clear of every card and note, and of each other.
  const added = after.nodes.filter((n) => !old.has(n.id));
  const solid = [...before.nodes.map(boxOf), ...(before.annotations ?? []).filter((a) => a.kind !== "zone")];
  for (const [i, n] of added.entries()) {
    for (const s of solid) expect(overlaps(grown(boxOf(n), 10), s), `${id}: ${n.label} on something`).toBe(false);
    for (const o of added.slice(i + 1)) expect(overlaps(boxOf(n), boxOf(o)), `${n.label} on ${o.label}`).toBe(false);
  }
  // In one boundary or in none, never half in, and a boundary that grew reached nothing that isn't its own.
  if (!added.length) return expect(after.groups).toEqual(before.groups);
  const homes = new Set(added.map((n) => n.group));
  expect(homes.size).toBe(1);
  const [home] = homes;
  const holding = new Set<string>();
  for (let g = home; g; g = after.groups!.find((x) => x.id === g)!.group) holding.add(g);
  for (const g of after.groups ?? [])
    for (const n of added)
      if (holding.has(g.id)) expect(contains(g, boxOf(n)), `${n.label} pokes out of ${g.id}`).toBe(true);
      else expect(overlaps(g, boxOf(n)), `${n.label} on boundary ${g.id}`).toBe(false);
  for (const g of after.groups ?? [])
    for (const n of before.nodes) {
      const was = before.groups!.find((x) => x.id === g.id)!;
      if (!overlaps(was, boxOf(n))) expect(overlaps(g, boxOf(n)), `${g.id} grew onto ${n.id}`).toBe(false);
    }
}

describe.each(IDS)("%s", (id) => {
  const shape: PatternShape = PATTERNS[id];

  it.each(["LR", "TB"] as const)("reads without overlaps in a %s diagram", (direction) => {
    const e = open(base({ direction }));
    const before = e.file();
    e.add(id);
    expectSound(id, before, e.file());
    expect(e.file().nodes).toHaveLength(Object.keys(shape.parts).length);
    expect(e.selected()).toHaveLength(Object.keys(shape.parts).length);
    // It plays as it does in the catalogue: the same settings, under its own new ids.
    expect(e.file().nodes.map((n) => [n.stencil, n.label])).toEqual(
      patternDiagram(id).nodes.map((n) => [n.stencil, n.label]),
    );
    expect(e.steps()).toBe(1);
    expect(JSON.stringify(e.undo())).toBe(JSON.stringify(before));
  });

  it("follows a component, which takes its caller's place, or its own", () => {
    const e = open(pair());
    const before = e.file();
    const { parts, join } = e.add(id, { after: "billing" });
    const after = e.file();
    expectSound(id, before, after);
    expect(join?.start.id).toBe("billing");
    const yours = shape.host?.part ?? shape.starter;
    expect(parts.get(yours)).toBe("billing");
    for (const made of [shape.starter, yours])
      expect(after.nodes.some((n) => n.label === shape.parts[made].label)).toBe(false);
    const added = after.nodes.filter((n) => !before.nodes.some((o) => o.id === n.id));
    const next = Object.values(shape.links)
      .filter((l) => l.from === yours && parts.has(l.to))
      .map((l) => parts.get(l.to)!);
    expect(after.edges.filter((x) => x.from === "billing").map((x) => x.to)).toEqual(next);
    // Beside it, not somewhere: one gap on, and level, or one above and one below.
    const at = after.nodes.filter((n) => next.includes(n.id));
    expect(at.map((n) => n.x)).toEqual(at.map(() => 400 + 220 + 160));
    expect(at.reduce((sum, n) => sum + n.y, 0)).toBe(0);
    if (!shape.host) expect(Math.min(...added.map((n) => n.x))).toBe(400 + 220 + 160);
  });

  it("goes into a connection when both ends have a part in it", () => {
    const e = open(pair());
    const before = e.file();
    const { join, parts } = e.add(id, { into: "tell" });
    const after = e.file();
    // Nobody waits for an answer here, so nobody can do without one, or look elsewhere first.
    if (["cache-aside", "circuit-breaker", "cqrs"].includes(id)) {
      expect(join).toBeUndefined();
      expectSound(id, before, after);
      return;
    }
    expectSound(id, before, after, "tell");
    const own = after.edges.find((x) => x.id === "tell")!;
    expect(own.label).toBe("Order placed");
    expect(own).toMatchObject(shape.host ? { to: "billing" } : { from: "checkout" });
    expect([...parts.values()]).toContain(shape.host ? own.from : own.to);
    expect(after.edges.some((x) => x.to === "billing" && [...parts.values()].includes(x.from))).toBe(true);
    // The two are connected through the pattern only.
    expect(after.edges.some((x) => x.from === "checkout" && x.to === "billing")).toBe(false);
    expect(JSON.stringify(e.undo())).toBe(JSON.stringify(before));
  });
});

describe("on a connection that stays", () => {
  const call = (over: Partial<DiagramFile["edges"][number]> = {}, stencil = "generic.service") => {
    const d = pair();
    d.nodes[1].stencil = stencil;
    d.edges[0] = { id: "tell", from: "checkout", to: "billing", kind: "sync", label: "Charge", ...over };
    return d;
  };
  const caller = {
    retry: { maxAttempts: 2, backoffMs: 100, strategy: "fixed", retryOn: ["transient"] },
    deadlineMs: 700,
  };

  it("a circuit breaker draws nothing, selects the connection and keeps what it says", () => {
    const e = open(call({ props: { caller, networkDelayMs: 3 }, sourceSide: "bottom", targetSide: "top" }));
    const before = e.file();
    const { ok, join } = e.add("circuit-breaker", { into: "tell" });
    expect([ok, join?.how.way]).toEqual([true, "settings"]);
    expect(validateDiagram(e.file())).toMatchObject({ ok: true });
    expect(e.file().nodes).toEqual(before.nodes);
    const { breaker, fallback } = PATTERNS["circuit-breaker"].links.reviews.props.caller;
    expect(e.file().edges).toEqual([
      { ...before.edges[0], props: { networkDelayMs: 3, caller: { ...caller, breaker, fallback } } },
    ]);
    expect(e.selected()).toEqual([]);
    expect(e.selectedEdges()).toEqual(["tell"]);
    expect(e.steps()).toBe(1);
    expect(JSON.stringify(e.undo())).toBe(JSON.stringify(before));
  });

  it("your own breaker or fallback wins, and only the other is added", () => {
    const fallback = { latencyMs: 90 };
    const e = open(call({ props: { caller: { fallback } } }));
    e.add("circuit-breaker", { into: "tell" });
    const now = e.file().edges[0].props!.caller as Record<string, unknown>;
    expect(now.fallback).toEqual(fallback);
    expect(Object.keys(now).sort()).toEqual(["breaker", "fallback"]);
    expect(open(e.file()).add("circuit-breaker", { into: "tell" }).join?.how.way).toBe("there");
  });

  it.each(["LR", "TB"] as const)("cache-aside adds a cache beside the database (%s)", (direction) => {
    const d = { ...call({ props: { caller } }, "generic.database"), direction };
    if (direction === "TB") Object.assign(d.nodes[1], { x: 0, y: 300 });
    const e = open(d);
    const before = e.file();
    const { parts, join } = e.add("cache-aside", { into: "tell" });
    const after = e.file();
    expectSound("cache-aside", before, after, "tell");
    expect(join?.how.way).toBe("onto");
    expect(after.nodes).toHaveLength(3);
    const lookup = after.edges.find((x) => x.to === parts.get("cache"))!;
    expect(lookup).toMatchObject({ from: "checkout", kind: "sync" });
    expect(after.edges.find((x) => x.id === "tell")).toEqual({
      ...before.edges[0],
      props: { caller: { ...caller, onMiss: lookup.id } },
    });
    // In line with the database, one place over.
    const [db, cache] = [after.nodes[1], after.nodes[2]];
    expect([cache.x, cache.y]).toEqual(direction === "TB" ? [db.x - 280, db.y] : [db.x, db.y - 140]);
    expect(JSON.stringify(e.undo())).toBe(JSON.stringify(before));
  });

  it("the read model is drawn around your service and its database", () => {
    const e = open(call({}, "generic.database"));
    const before = e.file();
    const { parts } = e.add("cqrs", { into: "tell" });
    const after = e.file();
    expectSound("cqrs", before, after, "tell");
    expect(after.edges.find((x) => x.id === "tell")).toEqual(before.edges[0]);
    expect(after.nodes).toHaveLength(2 + 5);
    const at = (part: string) => after.nodes.find((n) => n.id === parts.get(part))!;
    expect(at("changes").y).toBe(0);
    expect(at("view")).toMatchObject({ x: 400, y: 140 });
  });
});

describe("what it doesn't join", () => {
  it("a dependency, a dead-letter route, a note or a boundary: it's added by itself", () => {
    const d = pair();
    d.nodes.push(card("vault", 0, 300, "azure.key-vault"));
    d.edges.push({ id: "secret", from: "checkout", to: "vault", kind: "async", relation: "secret" });
    d.edges.push({ id: "dead", from: "billing", to: "vault", kind: "async", props: { dlq: true } });
    d.annotations = [{ id: "note", kind: "note", text: "Later", x: 0, y: 600, width: 200, height: 100 }];
    for (const to of [{ into: "secret" }, { into: "dead" }, { after: "note" }, { after: "gone" }]) {
      const e = open(d);
      const before = e.file();
      const r = e.add("outbox", to);
      expect(r.join, JSON.stringify(to)).toBeUndefined();
      expect(r.parts.size).toBe(7);
      expectSound("outbox", before, e.file());
    }
  });

  it("a call into a queue or a topic", () => {
    const d = pair();
    d.nodes[1].stencil = "generic.queue";
    for (const kind of ["sync", "async"] as const) {
      d.edges[0].kind = kind;
      expect(open(d).add("circuit-breaker", { into: "tell" }).join).toBeUndefined();
    }
    expect(open(d).add("publish-subscribe", { into: "tell" }).join).toBeDefined();
  });

  it("a queue's way out for what it gave up on, known only by the other one's name", () => {
    const d = pair();
    d.nodes[0].stencil = d.nodes[1].stencil = "generic.queue";
    expect(open(d).add("publish-subscribe", { into: "tell" }).join).toBeDefined();
    d.nodes[1].label = "Dead-letter queue";
    expect(open(d).add("publish-subscribe", { into: "tell" }).join).toBeUndefined();
    d.edges[0].props = { dlq: false };
    expect(open(d).add("publish-subscribe", { into: "tell" }).join).toBeDefined();
  });
});

describe("the connection it goes into", () => {
  const routeTable = { rules: [], default: { targets: [{ edgeId: "tell", weight: 100 }] } };
  const saved = (over: Partial<Simulation>): Partial<DiagramFile> => ({
    simulations: [{ id: "s1", title: "Busy", traffic: [], ...over }],
  });
  it.each<[string, Partial<DiagramFile>]>([
    ["the component", { nodes: [{ ...card("checkout", 0, 0), props: { routeTable } }, card("billing", 400, 0)] }],
    ["a simulation's setup", saved({ setup: { props: { checkout: { routeTable } } } })],
    [
      "a simulation's timeline",
      saved({ timeline: [{ atMs: 1000, action: { do: "props", node: "checkout", props: { routeTable } } }] }),
    ],
  ])("still leaves the one whose route table sends to it, in %s", (_, over) => {
    for (const id of IDS) {
      const e = open({ ...pair(), ...over });
      const before = e.file();
      const { ok, join } = e.add(id, { into: "tell" });
      expect(ok, id).toBe(true);
      const after = e.file();
      expectSound(id, before, after, "tell");
      expect(after.simulations).toEqual(before.simulations);
      expect(after.edges.find((x) => x.id === "tell")?.from, id).toBe("checkout");
      // What B hears is still called what you called it.
      if (join) expect(after.edges.filter((x) => x.label === "Order placed").length, id).toBe(1);
      if (id === "outbox") expect(after.edges.find((x) => x.label === "Order placed")?.to).toBe("billing");
    }
  });

  it("keeps what the caller says about it", () => {
    const d = pair();
    d.nodes[0].stencil = "generic.topic";
    d.edges[0].props = { group: "billing", groupOrigin: "inferred", filter: ["OrderPlaced"] };
    d.edges[0].sourceSide = "bottom";
    d.edges[0].targetSide = "top";
    const e = open(d);
    const { parts } = e.add("outbox", { into: "tell" });
    const [first, last] = [
      e.file().edges.find((x) => x.id === "tell")!,
      e.file().edges.find((x) => x.to === "billing")!,
    ];
    expect(first).toMatchObject({ kind: "async", sourceSide: "bottom" });
    expect(first.props).toMatchObject({ group: parts.get("orders"), filter: ["OrderPlaced"] });
    expect(first.targetSide).toBeUndefined();
    expect(last).toMatchObject({ targetSide: "top", from: parts.get("events") });
  });

  it("keeps a caller's timeout on a call that stays a call", () => {
    const d = pair();
    Object.assign(d.edges[0], { kind: "sync", props: { caller: { wait: "blocking", deadlineMs: 700 } } });
    const first = (id: PatternId) => {
      const e = open(d);
      e.add(id, { into: "tell" });
      return e.file().edges.find((x) => x.id === "tell")!;
    };
    expect(first("rate-limiter")).toMatchObject({ kind: "sync", props: { caller: { deadlineMs: 700 } } });
    expect(first("load-levelling")).toMatchObject({ kind: "async" });
    expect(first("load-levelling").props?.caller).toBeUndefined();
  });
});

describe("in a boundary", () => {
  const shop = (width: number) =>
    base({
      groups: [{ id: "shop", label: "Shop", x: -40, y: -64, width, height: 400 } as never],
      nodes: [card("checkout", 0, 0, "generic.service", "shop")],
    });
  it("goes in whole when there's room", () => {
    const d = shop(3000);
    Object.assign(d.groups![0], { y: -200, height: 600 });
    const e = open(d);
    const before = e.file();
    e.add("circuit-breaker", { after: "checkout" });
    expectSound("circuit-breaker", before, e.file());
    expect(e.file().nodes.every((n) => n.group === "shop")).toBe(true);
    expect(e.file().groups).toEqual(before.groups);
  });
  it("grows it when there isn't", () => {
    const e = open(shop(320));
    const before = e.file();
    e.add("circuit-breaker", { after: "checkout" });
    expectSound("circuit-breaker", before, e.file());
    expect(e.file().nodes.every((n) => n.group === "shop")).toBe(true);
    expect(e.file().groups![0].width).toBeGreaterThan(320);
    expect(JSON.stringify(e.undo())).toBe(JSON.stringify(before));
  });
  it("grows the boundary around it too", () => {
    const d = shop(320);
    d.groups = [
      { id: "cloud", label: "Cloud", x: -80, y: -130, width: 420, height: 520 } as never,
      { ...d.groups![0], group: "cloud" },
    ];
    const e = open(d);
    const before = e.file();
    e.add("cache-aside", { after: "checkout" });
    expectSound("cache-aside", before, e.file());
    expect(e.file().nodes.at(-1)!.group).toBe("shop");
  });
  it("stays out when growing would reach a neighbour on every side", () => {
    const d = shop(320);
    const wall = (id: string, x: number, y: number) => card(id, x, y);
    for (let y = -600; y <= 900; y += 100) d.nodes.push(wall(`l${y}`, -320, y), wall(`r${y}`, 330, y));
    d.nodes.push(wall("top", 0, -200), wall("under", 0, 420));
    const e = open(d);
    const before = e.file();
    e.add("cache-aside", { after: "checkout" });
    expectSound("cache-aside", before, e.file());
    expect(e.file().nodes.at(-1)!.group).toBeUndefined();
  });
});

it("never lands on anything in random diagrams, changes nothing there, and Undo gives the same file", () => {
  const random = seededRandom(20261225);
  const upTo = (n: number) => Math.floor(random() * n);
  const seen = { alone: 0, after: 0, to: 0, into: 0, onto: 0, settings: 0, inside: 0, grew: 0 };
  const stencils = [
    "generic.service",
    "generic.service",
    "generic.queue",
    "generic.database",
    "generic.topic",
    "client.browser",
  ];
  for (let run = 0; run < 400; run++) {
    const d = base({ direction: random() < 0.3 ? "TB" : "LR" });
    // Cards on a jittered grid, some of the places left empty; crowded in one run, sparse in the next.
    const [columns, rows, fill] = [1 + upTo(7), 1 + upTo(7), 0.3 + random() * 0.7];
    const gap = { x: 20 + upTo(200), y: 20 + upTo(120) };
    for (let c = 0; c < columns; c++)
      for (let r = 0; r < rows; r++)
        if (random() < fill)
          d.nodes.push(
            card(`n${c}-${r}`, c * (260 + gap.x) + upTo(2) * 10, r * (72 + gap.y), stencils[upTo(stencils.length)]),
          );
    for (let i = 0; i < d.nodes.length; i++) {
      const [a, b] = [d.nodes[i], d.nodes[upTo(d.nodes.length)]];
      if (a !== b) d.edges.push({ id: `e${i}`, from: a.id, to: b.id, kind: random() < 0.5 ? "sync" : "async" });
    }
    // A boundary around some neighbouring columns, sometimes in another one.
    if (random() < 0.6 && d.nodes.length) {
      const left = upTo(columns);
      const width = 1 + upTo(columns - left);
      const rect = {
        x: left * (260 + gap.x) - 10,
        y: -40,
        width: width * (260 + gap.x) + 10 - Math.max(0, gap.x - 20),
        height: rows * (72 + gap.y) + 40,
      };
      d.groups = [{ id: "inner", label: "Inner", ...rect } as never];
      for (const n of d.nodes) {
        const c = { x: n.x + 110, y: n.y + 36 };
        if (c.x > rect.x && c.x < rect.x + rect.width) n.group = "inner";
      }
      if (random() < 0.4) {
        d.groups.unshift({ id: "outer", label: "Outer", ...grown(rect, 60) } as never);
        d.groups[1].group = "outer";
        for (const n of d.nodes) if (!n.group && contains(d.groups[0], boxOf(n))) n.group = "outer";
      }
    }
    if (random() < 0.4)
      d.annotations = [{ id: "note", kind: "note", text: "Later", x: -500, y: upTo(400), width: 200, height: 120 }];
    // A service that calls its database, often enough: some patterns are added to just that.
    const chosen = d.edges[upTo(d.edges.length)];
    if (chosen && random() < 0.4) {
      chosen.kind = "sync";
      d.nodes.find((n) => n.id === chosen.from)!.stencil = "generic.service";
      d.nodes.find((n) => n.id === chosen.to)!.stencil = "generic.database";
    }
    if (validateDiagram(d).ok === false) throw new Error("the test made an invalid diagram");

    const id = IDS[run % IDS.length];
    const point = { x: upTo(columns * 300), y: upTo(rows * 140) };
    const e = open(d, point);
    const before = e.file();
    const what = upTo(4);
    const to: PatternTarget =
      what === 0 || !d.nodes.length
        ? {}
        : what === 1
          ? { at: point }
          : what === 2 || !d.edges.length
            ? { after: d.nodes[upTo(d.nodes.length)].id }
            : { into: chosen.id };
    const { ok, join } = e.add(id, to);
    expect(ok).toBe(true);
    expectSound(id, before, e.file(), join?.edge?.id);
    const way = join?.how.way ?? "alone";
    if (way === "there") throw new Error("nothing has a pattern yet");
    seen[way]++;
    if (e.file().nodes.at(-1)!.group) seen.inside++;
    if (JSON.stringify(e.file().groups) !== JSON.stringify(before.groups)) seen.grew++;
    expect(e.steps()).toBe(1);
    expect(JSON.stringify(e.undo())).toBe(JSON.stringify(before));
  }
  // The runs did all of it.
  for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThanOrEqual(5);
});

describe("joined, it still works", () => {
  it.each(IDS.filter((id) => (PATTERNS[id] as PatternShape).ender))("%s, between two services", (id) => {
    const d = pair();
    d.nodes.push(card("people", -400, 0, "client.browser"));
    d.nodes[2].props = { ratePerSec: 4 };
    d.edges.unshift({ id: "order", from: "people", to: "checkout", kind: "sync" });
    const e = open(d);
    e.add(id, { into: "tell" });
    const engine = createEngine({ seed: 3 });
    engine.load(e.file());
    engine.setTraffic(true);
    engine.step(30_000);
    engine.setTraffic(false);
    engine.step(60_000);
    const { nodes, inSystem } = engine.snapshot();
    expect(inSystem).toBe(0);
    expect(nodes.checkout.processed).toBe(120);
    // A cache spares the database most reads, a saga refunds some orders, and the new system takes a tenth.
    const share = { "cache-aside": 0.1, saga: 0.6, strangler: 0.7 }[id as string] ?? 1;
    expect(nodes.billing.processed).toBeGreaterThanOrEqual(120 * share);
    expect(engine.lostTotal()).toBe(0);
  });
});
