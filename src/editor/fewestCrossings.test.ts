import { describe, expect, it, vi } from "vitest";
import { placeNew } from "../ai/place";
import { estimateCardSize } from "../canvas/nodes/size";
import { prng } from "../lab/generators";
import type { DiagramFile } from "../model/types";
import { examples, randomDiagram } from "../test/crossings/samples";
import type { Positions } from "./arrange";
import { allOrders, costOf, fewestCrossings, follow, MOST_LINES, type Picture } from "./fewestCrossings";
import { improveOrder, ORDERS } from "./layerOrder";
import { layeredLayout } from "./layout";
import { autoLayout } from "./layouts";
import { canNest, nestedLayout } from "./nestedLayout";
import { tidyLayout } from "./tidy";
import { planBoundaryRefits } from "./boundaryFit";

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
/** The picture of a layout, with the boundaries around their contents. */
const picture = (d: DiagramFile, places: Positions): Picture => {
  const nodes = at(d, places);
  const fitted = planBoundaryRefits(d.groups ?? [], [...nodes, ...(d.annotations ?? [])]);
  const groups = (d.groups ?? []).map((g) => ({ ...g, ...fitted.get(g.id) }));
  return { nodes, groups, edges: d.edges, direction: d.direction };
};
/** By the measure it was chosen by. */
const judge = (d: DiagramFile, places: Positions) => follow(picture(d, places), true);
const touching = (boxes: ReturnType<typeof at>) =>
  boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
      .map((b) => `${a.id} ${b.id}`),
  );
const before = (d: DiagramFile) => layeredLayout({ nodes: d.nodes, edges: d.edges, direction: d.direction, order: 0 });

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

  it("gives the same places every time", () => {
    for (const [name, d] of diagrams) expect([...autoLayout(structuredClone(d))], name).toEqual([...autoLayout(d)]);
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

describe("a whole diagram placed for an agent", () => {
  it("overlaps nothing, keeps members in their boundary, and gives the same places every time", () => {
    for (const [name, d] of diagrams) {
      const ids = d.nodes.map((n) => n.id);
      const placed = placeNew(d, ids, "full");
      expect(placeNew(structuredClone(d), ids, "full"), name).toEqual(placed);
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
});

describe("one boundary at a time", () => {
  it("nothing overlaps, and no boundary is around a stranger", () => {
    for (const [name, d] of diagrams.filter(([, d]) => canNest(d))) {
      const places = nestedLayout({ ...d, nodes: sized(d) }, 1);
      expect([...places.keys()].sort(), name).toEqual(d.nodes.map((n) => n.id).sort());
      const drawn = picture(d, places);
      expect(touching(at(d, places)), name).toEqual([]);
      expect(follow(drawn, false).strangers, name).toBe(0);
    }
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
      improveOrder(next, links, ORDERS - 1);
      expect(next.map((c) => [...c].sort())).toEqual(columns);
      expect(straight(next, links)).toBeLessThanOrEqual(straight(columns, links));
    }
  });

  it("doesn't depend on which way a line points, or on lines drawn twice", () => {
    for (let order = 0; order < ORDERS; order++) {
      const { columns, links } = layers(order + 7);
      const [a, b] = [columns.map((c) => [...c]), columns.map((c) => [...c])];
      improveOrder(a, links, order);
      improveOrder(
        b,
        [...links, ...links].map(({ from, to }, i) => (i % 2 ? { from, to } : { from: to, to: from })),
        order,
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
    improveOrder(columns, links);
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

  it("whichever layout comes first, the one chosen is never worse", () => {
    for (const [name, d] of diagrams.filter(([, d]) => d.edges.length <= 30))
      for (const start of [1, 2, 3]) {
        const orders = [start, 0, 1, 2, 3].map((order) => () => layeredLayout({ ...d, order }));
        const chosen = fewestCrossings(orders, (p) => picture(d, p))!;
        expect(costOf(judge(d, chosen)), name).toBeLessThanOrEqual(costOf(judge(d, orders[0]())));
      }
  });

  it("keeps the first unless another is better, and gives up when there's no room for it", () => {
    expect(choose([clear, structuredClone(clear), crossed])).toBe(clear);
    expect(choose([crossed, null])).toBe(crossed);
    expect(choose([null, clear])).toBeNull();
  });

  it("tries fewer orders of a big diagram", () => {
    expect(allOrders(10)).toEqual([0, 1, 2, 3]);
    expect(allOrders(65)).toEqual([0, 1]);
  });

  it("leaves a diagram with too many lines to check as it was, without trying anything", () => {
    const lines = (count: number) => ({
      ...crossed,
      edges: Array.from({ length: count }, (_, i) => crossed.edges[i % 2]),
    });
    const other = vi.fn(() => clear);
    const many = lines(MOST_LINES + 1);
    expect(fewestCrossings<Picture>([() => many, other], (p) => p)).toBe(many);
    expect(other).not.toHaveBeenCalled();
    fewestCrossings<Picture>([() => lines(MOST_LINES), other], (p) => p);
    expect(other).toHaveBeenCalled();
  });
});
