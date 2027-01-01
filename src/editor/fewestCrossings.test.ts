import { describe, expect, it, vi } from "vitest";
import { fitGroups, placeNew } from "../ai/place";
import { placeWhole } from "../ai/placeWhole";
import { layoutChips } from "../canvas/chipLayout";
import { toFlow } from "../canvas/convert";
import { union } from "../canvas/geometry/rect";
import { Router } from "../canvas/geometry/router";
import { estimateCardSize } from "../canvas/nodes/size";
import { isDiagramNode } from "../canvas/types";
import { prng } from "../lab/generators";
import type { DiagramFile } from "../model/types";
import { examples, randomDiagram } from "../test/crossings/samples";
import type { Positions } from "./arrange";
import {
  allOrders,
  costOf,
  fewestCrossings,
  fitZoom,
  follow,
  keptBends,
  MOST,
  READABLE,
  ROUTED,
  type Picture,
} from "./fewestCrossings";
import { ORDERS } from "./layerOrder";
import { layeredLayout } from "./layout";
import { autoLayout, laidOut, pictureOf, planTidy } from "./layouts";
import { canNest, nestedLayout, SHAPES } from "./nestedLayout";
import { tidyLayout } from "./tidy";

const random = [10, 25, 50].flatMap((n) =>
  [1, 2, 3].map((seed): [string, DiagramFile] => [
    `${n} components #${seed}`,
    randomDiagram(n, seed, seed % 2 ? "LR" : "TB"),
  ]),
);
// Those with too many lines to route several times in a test are measured by src/test/crossings/report.test.ts.
const diagrams = [...examples, ...random].filter(([, d]) => d.edges.length <= 60);

const sized = (d: DiagramFile) => d.nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
const at = (d: DiagramFile, places: Positions) => sized(d).map((n) => ({ ...n, ...places.get(n.id) }));
/** The picture of a layout: the boundaries around their contents, and the notes that lines go around. */
const picture = (d: DiagramFile, places: Positions): Picture => pictureOf(d)(places);
/** By the measure it was chosen by. */
const judge = (d: DiagramFile, places: Positions) => follow(picture(d, places), true);
const touching = (boxes: ReturnType<typeof at>) =>
  boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
      .map((b) => `${a.id} ${b.id}`),
  );
/** The layout there was before, in whole pixels, as the file has it. */
const before = (d: DiagramFile): Positions =>
  new Map(
    [...layeredLayout({ nodes: d.nodes, edges: d.edges, direction: d.direction })].map(([id, { x, y }]) => [
      id,
      { x: Math.round(x), y: Math.round(y) },
    ]),
  );

describe("Auto-layout", () => {
  it("never comes out worse than it did, and nothing overlaps", () => {
    let [was, is] = [0, 0];
    for (const [name, d] of diagrams) {
      const places = autoLayout(d);
      const [a, b] = [judge(d, before(d)), judge(d, places)];
      expect(b.crossings + b.tangled, name).toBeLessThanOrEqual(a.crossings + a.tangled);
      expect(b.covered, name).toBeLessThanOrEqual(a.covered);
      expect(costOf(b), name).toBeLessThanOrEqual(costOf(a));
      expect(touching(at(d, places)), name).toEqual([]);
      was += a.crossings;
      is += b.crossings;
    }
    expect(is).toBeLessThan(was * 0.9);
  });

  it("bends that go when their ends move don't count", () => {
    for (const [name, d] of examples) {
      const bend = { x: 5000, y: -3000 };
      const bent = { ...d, edges: d.edges.map((e, i) => (i % 2 ? e : { ...e, waypoints: [bend] })) };
      expect([...autoLayout(bent)], name).toEqual([...autoLayout(d)]);
    }
  });

  // In parts, so none of them takes long on a busy machine.
  it.each([0, 1, 2, 3])(
    "a second time is never worse than the first, and a drawing is always laid out (%i)",
    (part) => {
      for (const [name, d] of [...examples, ...random].filter((_, i) => i % 4 === part)) {
        const press = (d: DiagramFile) => {
          const places = autoLayout(d);
          return fitGroups({
            ...d,
            nodes: d.nodes.map((n) => ({ ...n, ...places.get(n.id) })),
            edges: d.edges.map(({ waypoints: _, ...e }) => e),
          });
        };
        const cost = (d: DiagramFile) => costOf(judge(d, new Map(d.nodes.map((n) => [n.id, n]))));
        const once = press(d);
        expect(laidOut(once), name).not.toBeNull();
        // The file has whole pixels: a fraction would move a card the second time, and its line would lose its bends.
        for (const n of once.nodes) expect([n.x, n.y].map(Math.round), `${name} ${n.id}`).toEqual([n.x, n.y]);
        expect(cost(press(once)), name).toBeLessThanOrEqual(cost(once) + 1);
        // However good the drawing is: one card out of place, and it's no layout any more.
        const [first, ...rest] = once.nodes;
        expect(laidOut({ ...once, nodes: [{ ...first, x: first.x + 50 }, ...rest] }), name).toBeNull();
      }
    },
  );

  it("gives the same places every time", () => {
    for (const [name, d] of diagrams) expect([...autoLayout(structuredClone(d))], name).toEqual([...autoLayout(d)]);
  });

  const drawing = (places: Record<string, [number, number]>, lines: string[], more: Partial<DiagramFile> = {}) => ({
    format: "diagrams/v1" as const,
    title: "Drawn by hand",
    nodes: Object.entries(places).map(([id, [x, y]]) => ({ id, stencil: "service.node", label: id, x, y })),
    edges: lines.map((l) => ({ id: l, from: l[0], to: l[1] })),
    ...more,
  });
  const placed = (d: DiagramFile, places: Positions): DiagramFile => ({
    ...d,
    nodes: d.nodes.map((n) => ({ ...n, ...places.get(n.id) })),
  });

  it("a line against the flow is laid out, unless it closes a loop", () => {
    const back = drawing({ a: [760, 40], b: [400, 40], c: [40, 40] }, ["ab", "bc"]);
    const reversed = drawing({ a: [40, 40], b: [400, 40], c: [760, 40] }, ["ab", "cb"]);
    for (const d of [back, reversed]) {
      expect(laidOut(d)).toBeNull();
      const at = autoLayout(d);
      for (const { from, to } of d.edges) expect(at.get(from)!.x).toBeLessThan(at.get(to)!.x);
    }
    const loop = drawing({ a: [40, 40], b: [400, 40], c: [760, 40] }, ["ab", "bc", "ca"]);
    expect(laidOut(loop)).not.toBeNull();
    // The command opens a loop at one line only: with two of the three against the flow, it isn't one of its layouts.
    expect(laidOut(drawing({ a: [40, 40], b: [400, 40], c: [760, 40] }, ["ac", "cb", "ba"]))).toBeNull();
    // The other direction's layout isn't this one's.
    expect(laidOut({ ...loop, direction: "TB" })).toBeNull();
  });

  it("whatever it leaves as it is runs along the flow, but for loops", () => {
    const rand = prng(11);
    const pick = (n: number) => Math.floor(rand() * n);
    let [kept, loops] = [0, 0];
    for (let run = 0; run < 1500; run++) {
      const ids = [..."abcdefg"].slice(0, 2 + pick(6));
      const lines = ids.flatMap(() => {
        const [a, b] = [ids[pick(ids.length)], ids[pick(ids.length)]];
        return a === b ? [] : [a + b];
      });
      const direction = rand() < 0.5 ? "LR" : "TB";
      const at = Object.fromEntries(ids.map((id) => [id, [pick(4) * 360 + 40, pick(4) * 120 + 40]] as const));
      const d = drawing(at as Record<string, [number, number]>, [...new Set(lines)], { direction });
      // Placed on a grid, or as a layout of much the same diagram: a few lines turned around, or the other direction.
      const other = {
        ...d,
        edges: d.edges.map((e) => (rand() < 0.3 ? { ...e, from: e.to, to: e.from } : e)),
        direction: rand() < 0.8 ? direction : direction === "LR" ? "TB" : "LR",
      } as const;
      const hand = rand() < 0.2 ? d : placed(d, before(other));
      const after = autoLayout(hand);
      if (hand.nodes.some((n) => off(n, after.get(n.id)))) continue;
      kept++;
      const along = (id: string) => after.get(id)![direction === "LR" ? "x" : "y"];
      const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
        from === to ||
        (!seen.has(from) && !!seen.add(from) && d.edges.some((e) => e.from === from && reaches(e.to, to, seen)));
      for (const { from, to } of d.edges)
        if (reaches(to, from)) loops++;
        else expect(along(from), `run ${run}: ${from} to ${to}`).toBeLessThan(along(to));
    }
    expect(kept).toBeGreaterThan(300);
    expect(loops).toBeGreaterThan(50);
  });

  it("knows its own layouts, in both directions and with a boundary in another", () => {
    const d: DiagramFile = {
      ...drawing({ s: [0, 0], a: [0, 0], b: [900, 900] }, ["sa", "sb"]),
      groups: ["outer", "inner"].map((id) => ({ id, label: id, x: 0, y: 0, width: 100, height: 100 })),
    };
    d.groups![1].group = "outer";
    d.nodes[1].group = "inner";
    for (const direction of ["LR", "TB"] as const)
      for (const order of ORDERS)
        for (const shape of SHAPES) {
          const own = { ...d, direction };
          const at = nestedLayout({ ...own, nodes: sized(own) }, order, shape);
          expect(laidOut(placed(own, at)), direction).not.toBeNull();
        }
    for (const [name, e] of diagrams)
      for (const direction of ["LR", "TB"] as const) {
        const own = { ...e, direction };
        expect(laidOut(placed(own, before(own))), `${name} ${direction}`).not.toBeNull();
      }
  });

  it("puts a layout in its corner, in whole pixels, wherever all of it stands", () => {
    expect([...autoLayout(drawing({ a: [500, 500] }, []))]).toEqual([["a", { x: 40, y: 40 }]]);
    const once = placed(examples[0][1], autoLayout(examples[0][1]));
    const apart = { ...once, nodes: once.nodes.map((n) => ({ ...n, x: n.x + 300.4, y: n.y - 77.7 })) };
    expect([...autoLayout(apart)]).toEqual([...autoLayout(once)]);
  });

  it("does as well from top to bottom", () => {
    let [was, is] = [0, 0];
    for (const [, d] of diagrams) {
      const turned: DiagramFile = { ...d, direction: d.direction === "TB" ? "LR" : "TB" };
      was += judge(turned, before(turned)).crossings;
      is += judge(turned, autoLayout(turned)).crossings;
    }
    expect(is).toBeLessThan(was * 0.95);
  });
});

describe("Tidy up", () => {
  it("overlaps nothing, stays where it was, and gives the same places every time", () => {
    for (const [name, d] of diagrams) {
      const tidy = () => tidyLayout({ nodes: sized(d), edges: d.edges, direction: d.direction });
      const places = tidy();
      if (!places) continue;
      expect(touching(at(d, places)), name).toEqual([]);
      expect([...tidy()!], name).toEqual([...places]);
      const corner = (list: readonly { x: number; y: number }[]) => [
        Math.min(...list.map((n) => n.x)),
        Math.min(...list.map((n) => n.y)),
      ];
      // On the grid.
      corner(at(d, places)).forEach((v, i) => expect(Math.abs(v - corner(d.nodes)[i]), name).toBeLessThanOrEqual(10));
    }
  });
});

const off = (n: { x: number; y: number }, to?: { x: number; y: number }) => !!to && (to.x !== n.x || to.y !== n.y);
/** Tidy up as the canvas calls it: `picked` move, the rest stays. */
const tidied = (d: DiagramFile, picked: (id: string) => boolean) => {
  const { nodes, edges } = toFlow(d);
  const chosen = nodes.filter(isDiagramNode).filter((n) => picked(n.id));
  return planTidy(nodes, chosen, edges, d.direction, { width: 220, height: 72 })?.pos;
};

describe("Tidy up on the canvas", () => {
  it("bends count only where both ends stay", () => {
    const bend = { x: 5000, y: -3000 };
    const bent = (d: DiagramFile, which: (e: DiagramFile["edges"][number]) => boolean) => ({
      ...d,
      edges: d.edges.map((e) => (which(e) ? { ...e, waypoints: [bend] } : e)),
    });
    let moved = 0;
    for (const [name, d] of diagrams) {
      const half = new Set(d.nodes.filter((_, i) => i % 2).map((n) => n.id));
      for (const picked of [(id: string) => half.has(id), () => true]) {
        const plain = tidied(d, picked);
        if (!plain) continue;
        const went = new Set(d.nodes.filter((n) => off(n, plain.get(n.id))).map((n) => n.id));
        moved += went.size;
        const now = tidied(
          bent(d, (e) => went.has(e.from) || went.has(e.to)),
          picked,
        )!;
        expect([...now], name).toEqual([...plain]);
      }
    }
    expect(moved).toBeGreaterThan(200);
  });
});

describe("a whole diagram placed for an agent", () => {
  it("overlaps nothing, keeps members in their boundary, and gives the same places every time", () => {
    for (const [name, d] of diagrams) {
      const ids = d.nodes.map((n) => n.id);
      const placed = placeWhole(d, ids, "full");
      expect(placeWhole(structuredClone(d), ids, "full"), name).toEqual(placed);
      expect(touching(sized(placed)), name).toEqual([]);
      const groups = new Map(placed.groups?.map((g) => [g.id, g]));
      for (const n of sized(placed)) {
        const g = groups.get(n.group ?? "");
        if (!g) continue;
        expect(n.x >= g.x && n.y >= g.y, `${name} ${n.id}`).toBe(true);
        expect(n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height, `${name} ${n.id}`).toBe(true);
      }
    }
  });

  it("does at least as well as with boundaries left out of it", () => {
    // Few enough lines for every layout to be routed.
    for (const [name, d] of diagrams.filter(([, d]) => canNest(d) && d.edges.length <= 25)) {
      const ids = d.nodes.map((n) => n.id);
      const flat = [undefined, ...ORDERS].map(
        (order) => () => placeNew(d, ids, "full", [], [], [], (nodes) => layeredLayout({ ...d, nodes, order })),
      );
      const drawn = (d: DiagramFile) => pictureOf(d)(new Map(d.nodes.map((n) => [n.id, n])));
      const [a, b] = [fewestCrossings(flat, drawn)!, placeWhole(d, ids, "full")].map((d) =>
        costOf(follow(drawn(d), true)),
      );
      expect(b, name).toBeLessThanOrEqual(a + 1);
    }
  });
});

describe("one boundary at a time", () => {
  it("nothing overlaps, and no boundary is around a stranger", () => {
    for (const [name, d] of diagrams.filter(([, d]) => canNest(d))) {
      for (const shape of SHAPES) {
        const places = nestedLayout({ ...d, nodes: sized(d) }, ORDERS[0], shape);
        const what = `${name} ${JSON.stringify(shape)}`;
        expect([...places.keys()].sort(), what).toEqual(d.nodes.map((n) => n.id).sort());
        const drawn = picture(d, places);
        expect(touching(at(d, places)), what).toEqual([]);
        expect(follow(drawn, false).strangers, what).toBe(0);
      }
    }
  });

  const parts = (count: number, size: number): DiagramFile => {
    const id = (g: number, i: number) => `${g}-${i}`;
    const each = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
    return {
      format: "diagrams/v1",
      title: "Parts in a row",
      groups: each(count, (g) => ({ id: `g${g}`, label: `Part ${g}`, x: 0, y: 0, width: 100, height: 100 })),
      nodes: each(count, (g) =>
        each(size, (i) => ({ id: id(g, i), stencil: "service.node", label: id(g, i), x: 0, y: 0, group: `g${g}` })),
      ).flat(),
      edges: each(count * size - 1, (k) => ({
        id: `e${k}`,
        from: id(Math.floor(k / size), k % size),
        to: id(Math.floor((k + 1) / size), (k + 1) % size),
      })),
    };
  };
  const fit = (d: DiagramFile, places: Positions) => {
    const { nodes, groups = [] } = picture(d, places);
    const all = union([...nodes, ...groups])!;
    return fitZoom(all.width, all.height);
  };

  it("a long row of parts is turned or broken in two, and Auto-layout takes what can be read", () => {
    const d = parts(5, 4);
    const [plain, turned, wrapped] = SHAPES.map((s) => nestedLayout({ ...d, nodes: sized(d) }, ORDERS[0], s));
    expect(fit(d, plain)).toBeLessThan(READABLE / 1.5);
    expect(fit(d, turned)).toBeGreaterThan(fit(d, plain) * 1.5);
    expect(fit(d, wrapped)).toBeGreaterThan(fit(d, plain) * 1.5);
    expect(fit(d, autoLayout(d))).toBeGreaterThan(fit(d, plain) * 1.5);
    // The second row starts under the first, and the break is between parts.
    const x = (id: string) => wrapped.get(id)!.x;
    expect(new Set([0, 1, 2, 3, 4].map((g) => x(`${g}-0`))).size).toBeLessThan(5);
  });

  it("a boundary that is turned and still too long is broken in two as well", () => {
    const [, turned, , both] = SHAPES.map((s) =>
      nestedLayout({ ...parts(1, 20), nodes: sized(parts(1, 20)) }, ORDERS[0], s),
    );
    expect(fit(parts(1, 20), turned)).toBeLessThan(READABLE);
    expect(fit(parts(1, 20), both)).toBeGreaterThan(fit(parts(1, 20), turned) * 1.5);
  });

  it("a component may be called like a boundary", () => {
    const d = parts(5, 4);
    // "ng0" is a component of its own part, not the block of part "g0".
    const called = (id: string) => (id === "3-1" ? "ng0" : id);
    const same: DiagramFile = {
      ...d,
      nodes: d.nodes.map((n) => ({ ...n, id: called(n.id) })),
      edges: d.edges.map((e) => ({ ...e, from: called(e.from), to: called(e.to) })),
    };
    for (const shape of SHAPES) {
      const [a, b] = [d, same].map((d) => nestedLayout({ ...d, nodes: sized(d) }, ORDERS[0], shape));
      for (const [id, place] of a) expect(b.get(called(id)), id).toEqual(place);
    }
  });

  it("what can be read in one row stays in one row", () => {
    const d = parts(2, 2);
    const [plain, , wrapped] = SHAPES.map((s) => nestedLayout({ ...d, nodes: sized(d) }, ORDERS[0], s));
    expect(fit(d, plain)).toBeGreaterThan(READABLE);
    expect([...wrapped]).toEqual([...plain]);
  });
});

describe("the order within columns", () => {
  const layers = (seed: number) => {
    const rand = prng(seed);
    const columns = Array.from({ length: 4 }, (_, c) => Array.from({ length: 6 }, (_, i) => `${c}-${i}`));
    const links = Array.from({ length: 26 }, () => {
      const c = Math.floor(rand() * 3);
      const to = Math.min(3, c + 1 + Math.floor(rand() * 2));
      return { from: `${c}-${Math.floor(rand() * 6)}`, to: `${to}-${Math.floor(rand() * 6)}` };
    });
    return { columns, links };
  };
  const straight = (columns: string[][], links: { from: string; to: string }[]) =>
    follow(
      {
        nodes: columns.flatMap((ids, c) =>
          ids.map((id, i) => ({ id, x: c * 400, y: (i - (ids.length - 1) / 2) * 120, width: 220, height: 72 })),
        ),
        edges: links,
      },
      false,
    ).crossings;

  it("never gets worse, and every component stays in its column", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { columns, links } = layers(seed);
      // Without a price for cards in the way, crossings are nearly all that counts.
      const next = columns.map((c) => [...c]);
      ORDERS.at(-1)!(next, links);
      expect(next.map((c) => [...c].sort())).toEqual(columns);
      expect(straight(next, links)).toBeLessThanOrEqual(straight(columns, links));
    }
  });

  it("doesn't depend on which way a line points, or on lines drawn twice", () => {
    for (const [i, order] of ORDERS.entries()) {
      const { columns, links } = layers(i + 7);
      const [a, b] = [columns.map((c) => [...c]), columns.map((c) => [...c])];
      order(a, links);
      order(
        b,
        [...links, ...links].map(({ from, to }, i) => (i % 2 ? { from, to } : { from: to, to: from })),
      );
      // The first of two equal lines decides the order they're looked at in, which is the same here.
      expect(b).toEqual(a);
    }
  });

  it("untangles lines that cross for no reason", () => {
    const columns = [
      ["a", "b", "c"],
      ["x", "y", "z"],
    ];
    const links = [
      { from: "a", to: "z" },
      { from: "b", to: "y" },
      { from: "c", to: "x" },
    ];
    ORDERS[0](columns, links);
    expect(straight(columns, links)).toBe(0);
  });
});

describe("choosing between layouts", () => {
  const card = (id: string, x: number, y: number) => ({ id, x, y, width: 220, height: 72 });
  const crossed = {
    nodes: [card("a", 0, 0), card("b", 0, 300), card("c", 600, 0), card("d", 600, 300)],
    edges: [
      { from: "a", to: "d" },
      { from: "b", to: "c" },
    ],
  };
  const clear = { ...crossed, nodes: [card("a", 0, 0), card("b", 0, 300), card("d", 600, 0), card("c", 600, 300)] };
  const covered = { ...clear, nodes: [...clear.nodes, card("e", 0, 20)] };
  const choose = (list: (Picture | null)[]) =>
    fewestCrossings(
      list.map((p) => () => p),
      (p) => p,
    );

  it("takes the one that crosses less, but not one that covers a card", () => {
    expect(choose([crossed, clear])).toBe(clear);
    expect(choose([crossed, covered])).toBe(crossed);
  });

  /** Two rows of cards, joined in pairs, `apart` px from one column to the next. */
  const spread = (apart: number): Picture => ({
    nodes: Array.from({ length: 12 }, (_, i) => card(`${i}`, Math.floor(i / 2) * apart, (i % 2) * 120)),
    edges: Array.from({ length: 10 }, (_, i) => ({ from: `${i}`, to: `${i + 2}` })),
  });

  it("size costs nothing while every name can be read on a laptop, and more the smaller it gets", () => {
    const unread = (apart: number) => follow(spread(apart), true).unread;
    expect([360, 500, 630].map(unread)).toEqual([0, 0, 0]);
    expect(unread(800)).toBeGreaterThan(0);
    expect(unread(1600)).toBeGreaterThan(unread(800) * 2);
  });

  it("a few crossings less aren't worth a picture nobody can read", () => {
    const wide = (p: Picture): Picture => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, x: n.x * 20 })) });
    expect(choose([crossed, clear])).toBe(clear);
    expect(choose([crossed, wide(clear)])).toBe(crossed);
  });

  it("the overview names every card down to that size, and not much below it", () => {
    const names = ["Notification router", "fulfillment-queue", "Payment workflow", "RequestShipment"];
    const cards = names.flatMap((label, r) =>
      Array.from({ length: 4 }, (_, c) => ({ id: `${r}${c}`, label, x: c * 360, y: r * 120, width: 220, height: 72 })),
    );
    const lost = (zoom: number) => {
      const chips = layoutChips(cards, zoom, (s, px) => s.length * px * 0.57);
      const drawn = cards.map((c) => {
        const chip = chips.get(c.id)!;
        return { id: c.id, x: c.x + chip.x, y: c.y + chip.y, width: chip.width, height: chip.height };
      });
      const cut = cards.filter((c) => chips.get(c.id)!.lines.replaceAll("\n", " ") !== c.label).length;
      return cut + touching(drawn as ReturnType<typeof at>).length;
    };
    expect(lost(READABLE)).toBe(0);
    expect(lost(READABLE - 0.1)).toBeGreaterThan(0);
  });

  it("whichever layout comes first, the one chosen is never worse", () => {
    for (const [name, d] of diagrams.filter(([, d]) => d.edges.length <= 30))
      for (const start of ORDERS) {
        const orders = [start, undefined, ...ORDERS].map((order) => () => layeredLayout({ ...d, order }));
        const chosen = fewestCrossings(orders, (p) => picture(d, p))!;
        expect(costOf(judge(d, chosen)), name).toBeLessThanOrEqual(costOf(judge(d, orders[0]())));
      }
  });

  it("keeps the first unless another is better, and gives up when there's no room for it", () => {
    expect(choose([clear, structuredClone(clear), crossed])).toBe(clear);
    expect(choose([crossed, null])).toBe(crossed);
    expect(choose([null, clear])).toBeNull();
  });

  it("copies of a layout don't use up the tries", () => {
    // Enough lines for two tries. By straight lines `poor` looks best, but it covers a card.
    const edges = Array.from({ length: ROUTED / 4 }, (_, i) => crossed.edges[i % 2]);
    const e = card("e", 900, 900);
    const all = (nodes: Picture["nodes"]) => ({ nodes, edges });
    const first = all([...crossed.nodes, e]);
    const poor = all([card("a", 0, 0), card("b", 0, 100), card("d", 300, 0), card("c", 300, 100), card("e", 0, 20)]);
    const good = all([...clear.nodes, e]);
    expect(choose([first, poor, good])).toBe(good);
    expect(choose([first, poor, structuredClone(poor), structuredClone(poor), good])).toBe(good);
    // Nor do copies of the first, which aren't routed again.
    const route = vi.spyOn(Router.prototype, "route");
    expect(choose([first, structuredClone(first)])).toBe(first);
    expect(route).toHaveBeenCalledTimes(1);
    route.mockRestore();
  });

  it("tries fewer orders of a big diagram", () => {
    expect(allOrders(10)).toEqual(ORDERS);
    expect(allOrders(65)).toEqual([ORDERS[0]]);
  });

  it("leaves a diagram with too many lines or components to check as it was, without trying anything", () => {
    const lines = (count: number) => ({
      ...crossed,
      edges: Array.from({ length: count }, (_, i) => crossed.edges[i % 2]),
    });
    const other = vi.fn(() => clear);
    const cards = (count: number) => ({
      ...crossed,
      nodes: Array.from({ length: count }, (_, i) => crossed.nodes[i] ?? card(`${i}`, i * 300, 900)),
    });
    for (const many of [lines(MOST + 1), cards(MOST + 1)]) {
      expect(fewestCrossings<Picture>([() => many, other], (p) => p)).toBe(many);
      expect(other).not.toHaveBeenCalled();
    }
    for (const fine of [lines(MOST), cards(MOST)]) {
      fewestCrossings<Picture>([() => fine, other], (p) => p);
      expect(other).toHaveBeenCalled();
      other.mockClear();
    }
  });

  it("a line counts with the bends it keeps, and by its own way without them", () => {
    const around = [
      { x: 350, y: 36 },
      { x: 350, y: 900 },
      { x: 470, y: 900 },
      { x: 470, y: 36 },
    ];
    // Through the other line, and by a long way round.
    const bent = (waypoints?: typeof around): Picture => ({
      ...clear,
      edges: [{ from: "a", to: "d", waypoints }, clear.edges[1]],
    });
    for (const routed of [true, false]) {
      const [plain, there] = [follow(bent(), routed), follow(bent(around), routed)];
      expect(plain.crossings).toBe(0);
      expect(there.crossings).toBeGreaterThan(0);
      expect(there.length).toBeGreaterThan(plain.length + 1500);
    }
    // They go where an end moves, as the layout commands do it.
    const { edges } = bent(around);
    expect(keptBends(edges, () => false)).toEqual(edges);
    for (const id of ["a", "d"]) expect(keptBends(edges, (n) => n === id)[0].waypoints).toBeUndefined();
    expect(keptBends(edges, (n) => n === "b")[0].waypoints).toBe(around);
  });
});
