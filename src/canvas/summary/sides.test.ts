import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile } from "../../model/types";
import { canvasInput, measureFlow } from "../../test/crossings/measure";
import { examples, randomDiagram } from "../../test/crossings/samples";
import { fromFlow, toFlow } from "../convert";
import { warm } from "../edges/useEdgeRoute";
import { auditLayout, countViolations } from "../geometry/audit";
import { Router, type EdgeRoute, type RouteInput } from "../geometry/router";
import { GROUP_PREFIX, isSummaryCard, type DiagramFlowEdge, type FlowNode } from "../types";
import { collapseAll, createProjection, STILL } from "./project";
import { chooseSides, MOST_LINES } from "./sides";

const shipped = new Set(examples.map(([name]) => name));
const look: { captions: boolean; hideDependencies?: boolean } = { captions: false };
const random = [10, 25, 50].flatMap((n) =>
  [1, 2, 3, 4].map((seed): [string, DiagramFile] => [
    `${n} components #${seed}`,
    randomDiagram(n, seed, seed % 2 ? "LR" : "TB"),
  ]),
);
/** Everything collapsed, and each time one boundary that has others beside it. */
const views = [...examples, ...random].flatMap(([name, d]): [string, DiagramFile, string[]][] => {
  const all = collapseAll(toFlow(d).nodes);
  return all.length
    ? ([[name, d, all], ...(all.length > 1 ? [[`${name}, one`, d, [all[1]]] as const] : [])] as never)
    : [];
});
const draw = (d: DiagramFile, ids: readonly string[], how?: typeof look) => {
  const { nodes, edges } = toFlow(d);
  return createProjection()(nodes, edges, new Set(ids), d.direction ?? "LR", undefined, how)!;
};
const audit = (input: RouteInput, routes: ReadonlyMap<string, EdgeRoute>) =>
  countViolations(
    auditLayout({ nodes: input.nodes, edges: input.edges.map((e) => ({ ...e, points: routes.get(e.id)!.points })) }),
  );
const sidesOf = (edges: readonly DiagramFlowEdge[]) =>
  Object.fromEntries(edges.map((e) => [e.id, [e.data?.sourceSide, e.data?.targetSide]]));

/** Cards in two columns, wired crosswise: `ends` are pairs of rows. */
const columns = (rows: number, ends: [number, number][]): DiagramFile => {
  const at = (side: string, i: number) => ({ x: side === "l" ? 0 : 900, y: i * 400 });
  const ids = ["l", "r"].flatMap((side) => Array.from({ length: rows }, (_, i) => [side, i] as const));
  return {
    format: "diagrams/v1",
    title: "Shop",
    groups: ids.map(([s, i]) => ({
      id: `${s}${i}`,
      label: `Part ${s}${i}`,
      tone: "neutral",
      ...at(s, i),
      width: 300,
      height: 170,
    })),
    nodes: ids.map(([s, i]) => ({
      id: `n${s}${i}`,
      stencil: "service.node",
      label: `Service ${s}${i}`,
      x: at(s, i).x + 40,
      y: at(s, i).y + 56,
      group: `${s}${i}`,
    })),
    edges: ends.map(([a, b], i) => ({ id: `e${i}`, from: `nl${a}`, to: `nr${b}` })),
  };
};

describe("the sides of lines at collapsed boundaries", () => {
  it("never cross more often than the router's own, and put nothing on top of anything", () => {
    let [before, after] = [0, 0];
    for (const [name, d, ids] of views) {
      const [plain, chosen] = [draw(d, ids), draw(d, ids, look)];
      const direction = d.direction ?? "LR";
      const [a, b] = [plain, chosen].map((s) => measureFlow(s.nodes, s.edges, direction));
      expect(b.crossings, name).toBeLessThanOrEqual(a.crossings);
      expect(b.throughCards, name).toBeLessThanOrEqual(a.throughCards);
      const [p, q] = [plain, chosen].map((s) => {
        const input = canvasInput(s.nodes, s.edges, direction);
        return audit(input, new Router().route(input));
      });
      expect(q["edge-overlap"], name).toBeLessThanOrEqual(p["edge-overlap"]);
      if (ids.length === 1 || !shipped.has(name)) continue;
      before += a.crossings;
      after += b.crossings;
    }
    // Worth having: the shipped examples, everything collapsed.
    expect(after).toBeLessThan(before * 0.7);
  });

  it("changes nothing but the sides of lines at a card: elsewhere, a side someone chose stays", () => {
    let kept = 0;
    for (const [name, d, ids] of views) {
      const chose = { ...d, edges: d.edges.map((e, i) => (i % 3 ? e : { ...e, sourceSide: "top" as const })) };
      const { nodes, edges } = toFlow(chose);
      const save = () => JSON.stringify(fromFlow({ title: d.title }, nodes, edges));
      const saved = save();
      const args = [nodes, edges, new Set(ids), d.direction ?? "LR", undefined] as const;
      const [plain, chosen] = [createProjection()(...args)!, createProjection()(...args, look)!];
      expect(save(), name).toBe(saved);
      expect(chosen.nodes, name).toEqual(plain.nodes);
      const cards = new Set(chosen.nodes.flatMap((n) => (isSummaryCard(n) ? [n.id] : [])));
      chosen.edges.forEach((e, i) => {
        const was = plain.edges[i];
        if (was.data?.sourceSide || was.data?.targetSide) {
          const own = chose.edges.find((o) => o.id === e.id)!;
          expect([e.data?.sourceSide, e.data?.targetSide], `${name} ${e.id}`).toEqual([own.sourceSide, own.targetSide]);
          expect(cards.has(e.source) || cards.has(e.target), `${name} ${e.id}`).toBe(false);
          kept++;
        }
        if (e === was || JSON.stringify(e) === JSON.stringify(was)) return;
        expect(cards.has(e.source) || cards.has(e.target), `${name} ${e.id}`).toBe(true);
        expect({ ...e, data: { ...e.data, sourceSide: undefined, targetSide: undefined } }).toEqual({
          ...was,
          data: { ...was.data, sourceSide: undefined, targetSide: undefined },
        });
      });
    }
    expect(kept).toBeGreaterThan(20);
  });

  it("only lines that are shown count: hidden dependencies don't", () => {
    const [all, flows] = [
      [
        [0, 3],
        [3, 0],
        [1, 2],
        [2, 1],
      ] as [number, number][],
      [[0, 3]] as [number, number][],
    ];
    const d = columns(4, all);
    const mixed = { ...d, edges: d.edges.map((e, i) => (i ? { ...e, relation: "depends" as const } : e)) };
    const cards = collapseAll(toFlow(d).nodes);
    const sides = (d: DiagramFile, hideDependencies: boolean) =>
      Object.values(sidesOf(draw(d, cards, { ...look, hideDependencies }).edges)).flat();
    expect(sides(mixed, false).some(Boolean)).toBe(true);
    expect(sides(columns(4, flows), true).some(Boolean)).toBe(false);
    expect(sides(mixed, true).some(Boolean)).toBe(false);
    // Nor do they make it too many lines to look at.
    const many = columns(12, [
      ...all,
      ...Array.from({ length: MOST_LINES }, (_, i): [number, number] => [i % 12, (i * 5 + Math.floor(i / 12)) % 12]),
    ]);
    const busy = {
      ...many,
      edges: many.edges.map((e, i) => (i < all.length ? e : { ...e, relation: "depends" as const })),
    };
    const every = collapseAll(toFlow(busy).nodes);
    const shown = draw(busy, every, { ...look, hideDependencies: true }).edges;
    expect(shown.length).toBeGreaterThan(MOST_LINES);
    expect(Object.values(sidesOf(shown)).flat().some(Boolean)).toBe(true);
  });

  it("keeps both ends of every line on their cards", () => {
    for (const [name, d, ids] of views) {
      const s = draw(d, ids, look);
      const input = canvasInput(s.nodes, s.edges, d.direction ?? "LR");
      const routes = new Router().route(input);
      const rects = new Map(input.nodes.map((n) => [n.id, n.rect]));
      for (const e of input.edges)
        for (const [id, p] of [
          [e.source, routes.get(e.id)!.points[0]],
          [e.target, routes.get(e.id)!.points.at(-1)!],
        ] as const) {
          const r = rects.get(id)!;
          const out = Math.max(r.x - p.x, p.x - r.x - r.width, r.y - p.y, p.y - r.y - r.height);
          expect(out, `${name} ${e.id}`).toBeGreaterThan(-20);
          expect(out, `${name} ${e.id}`).toBeLessThan(12);
        }
    }
  });

  it("gives the same picture every time, and the canvas the paths it already found", () => {
    for (const [name, d, ids] of views) {
      const [a, b] = [draw(d, ids, look), draw(structuredClone(d), ids, look)];
      expect(b.edges, name).toEqual(a.edges);
      if (!warm.router) continue;
      const input = canvasInput(b.nodes, b.edges, d.direction ?? "LR");
      expect([...warm.router.route(input)], name).toEqual([...new Router().route(input)]);
      warm.router = undefined;
    }
  });

  it("does as well when everything runs the other way", () => {
    const flip = (d: DiagramFile): DiagramFile => ({
      ...d,
      direction: "TB",
      groups: d.groups!.map((g) => ({ ...g, x: g.y * 2, y: g.x })),
      nodes: d.nodes.map((n) => ({ ...n, x: n.y * 2 + 40, y: n.x + 16 })),
    });
    const mirror = (d: DiagramFile): DiagramFile => ({
      ...d,
      groups: d.groups!.map((g) => ({ ...g, x: -g.x - g.width })),
      nodes: d.nodes.map((n) => ({ ...n, x: -n.x - 220 })),
    });
    const crossings = (d: DiagramFile, how?: typeof look) => {
      const s = draw(d, collapseAll(toFlow(d).nodes), how);
      return measureFlow(s.nodes, s.edges, d.direction ?? "LR").crossings;
    };
    const d = columns(4, [
      [0, 3],
      [3, 0],
      [1, 2],
      [2, 1],
      [0, 1],
      [3, 2],
    ]);
    for (const turned of [d, mirror(d), flip(d), mirror(flip(d))])
      expect(crossings(turned, look)).toBeLessThan(crossings(turned));
  });

  it("leaves a picture without crossings, and one with too many lines, to the router", () => {
    const tidy = draw(
      columns(3, [
        [0, 0],
        [1, 1],
        [2, 2],
      ]),
      ["l0", "l1", "l2", "r0", "r1", "r2"],
      look,
    );
    expect(tidy.edges.every((e) => !e.data?.sourceSide)).toBe(true);
    const s = draw(randomDiagram(50, 1), collapseAll(toFlow(randomDiagram(50, 1)).nodes));
    const input = canvasInput(s.nodes, s.edges, "LR");
    const many = Array.from({ length: MOST_LINES + 1 }, (_, i) => ({
      ...input.edges[i % input.edges.length],
      id: `${i}`,
    }));
    const router = new Router();
    expect(chooseSides({ ...input, edges: many }, new Set(many.map((e) => e.id)), router)).toBeUndefined();
    expect(router.lastRouted).toBe(0);
  });

  it("does a counted amount of work", () => {
    for (const [name, d, ids] of views) {
      const s = draw(d, ids);
      const input = canvasInput(s.nodes, s.edges, d.direction ?? "LR");
      const router = new Router();
      const route = router.route.bind(router);
      let searched = 0;
      vi.spyOn(router, "route").mockImplementation((i) => {
        const out = route(i);
        searched += router.lastRouted;
        return out;
      });
      chooseSides(input, new Set(input.edges.map((e) => e.id)), router);
      // The drawing the canvas needs anyway, the tries, and the last try, which may go over.
      expect(searched, name).toBeLessThanOrEqual(2 * input.edges.length + 24);
    }
  });
});

describe("while things move in a room", () => {
  afterEach(() => vi.useRealTimers());
  const d = columns(4, [
    [0, 3],
    [3, 0],
    [1, 2],
    [2, 1],
    [0, 1],
    [3, 2],
  ]);
  const all = new Set(collapseAll(toFlow(d).nodes));
  const { nodes, edges } = toFlow(d);
  const moved = (by: number): FlowNode[] =>
    nodes.map((n) =>
      n.id === `${GROUP_PREFIX}r3` || n.id === "nr3"
        ? { ...n, position: { x: n.position.x, y: n.position.y - by } }
        : n,
    );

  it("every line keeps its sides, and they're chosen once more at the end", () => {
    vi.useFakeTimers();
    const redraw = vi.fn();
    const project = createProjection(redraw);
    const run = (list: FlowNode[]) => project(list, edges, all, "LR", undefined, look)!;
    const start = sidesOf(run(nodes).edges);
    expect(Object.values(start).flat().some(Boolean)).toBe(true);
    let last = nodes;
    for (let by = 100; by <= 1500; by += 100) {
      last = moved(by);
      expect(sidesOf(run(last).edges)).toEqual(start);
      vi.advanceTimersByTime(STILL / 2);
    }
    expect(redraw).not.toHaveBeenCalled();
    vi.advanceTimersByTime(STILL);
    expect(redraw).toHaveBeenCalledTimes(1);
    // The same as for somebody who opens it now.
    expect(sidesOf(run(last).edges)).toEqual(
      sidesOf(createProjection()(last, edges, all, "LR", undefined, look)!.edges),
    );
    vi.runAllTimers();
    expect(redraw).toHaveBeenCalledTimes(1);
  });

  it("a line that comes or goes is looked at right away", () => {
    vi.useFakeTimers();
    const redraw = vi.fn();
    const project = createProjection(redraw);
    project(nodes, edges, all, "LR", undefined, look);
    const fewer = edges.slice(1);
    expect(sidesOf(project(nodes, fewer, all, "LR", undefined, look)!.edges)).toEqual(
      sidesOf(createProjection()(nodes, fewer, all, "LR", undefined, look)!.edges),
    );
    vi.runAllTimers();
    expect(redraw).not.toHaveBeenCalled();
  });
});
