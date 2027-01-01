// The layered layout one boundary at a time (docs/research/fewer-crossings.md): what belongs together stays together, so
// lines between parts don't run through other parts.
import { isObstacle } from "../canvas/annotations";
import { union, type Rect } from "../canvas/geometry/rect";
import { findClearTranslation } from "../canvas/placement";
import { sanitizeGroupParents } from "../model/groupHierarchy";
import type { DiagramFile } from "../model/types";
import { boundaryAround, type Box, type Positions } from "./arrange";
import { fitZoom, READABLE } from "./fewestCrossings";
import { compactColumns, layeredLayout } from "./layout";
import type { Order } from "./layerOrder";

/** A diagram whose components have their size. */
export type Nested = Omit<DiagramFile, "nodes"> & { nodes: (Box & { group?: string })[] };

/** What makes a layout less wide: some boundaries read across the flow, or the columns stand in two rows. */
export interface Shape {
  turned?: boolean;
  wrapped?: boolean;
}
export const SHAPES: readonly Shape[] = [{}, { turned: true }, { wrapped: true }, { turned: true, wrapped: true }];

/** A boundary is turned only where that makes it this much shorter: its inside then reads the other way. */
const TURN = 0.7;
/** What a boundary's block is called among the components beside it. */
const BLOCK = "\u0001";
/** Room between blocks. */
const BLOCK_GAP = 100;
/** Room between cards side by side: names are wide, and the overview's chips grow into it. */
const SIDE_GAP = 80;

/** Something written in a boundary has a place already, and the boundary has to stay around it. */
export const canNest = (d: Pick<DiagramFile, "groups" | "annotations">) =>
  !!d.groups?.length && !d.annotations?.some((a) => a.group);

/**
 * Every boundary's contents in columns of their own, innermost first, then the boundaries as blocks beside what's in
 * none, on the lines between them. A member never leaves its boundary, and nothing overlaps. `shape` makes it less wide.
 */
export function nestedLayout(
  { nodes, edges, groups = [], annotations = [], direction }: Nested,
  order: Order,
  { turned, wrapped }: Shape = {},
): Positions {
  const parents = new Map(sanitizeGroupParents(groups, new Set<string>()).map((g) => [g.id, g.group]));
  const home = new Map(nodes.map((n) => [n.id, n.group !== undefined && parents.has(n.group) ? n.group : undefined]));
  /** The boundaries around a component, innermost first, then the canvas. */
  const chain = (id: string) => {
    const out: (string | undefined)[] = [home.get(id)];
    while (out.at(-1) !== undefined) out.push(parents.get(out.at(-1)!));
    return out;
  };
  const chains = new Map(nodes.map((n) => [n.id, chain(n.id)]));
  const units = new Map<string | undefined, Box[]>();
  const add = (at: string | undefined, unit: Box) => units.set(at, [...(units.get(at) ?? []), unit]);
  for (const n of nodes) add(home.get(n.id), { ...n });
  const links = new Map<string | undefined, { from: string; to: string; label?: string }[]>();
  const block = (group: string) => BLOCK + group;
  for (const e of edges) {
    const [from, to] = [chains.get(e.from), chains.get(e.to)];
    if (!from || !to || e.from === e.to) continue;
    // The innermost place that holds both ends, and which of its units each is in.
    const at = from.find((g) => to.includes(g));
    const unit = (id: string, around: readonly (string | undefined)[]) => {
      const i = around.indexOf(at);
      return i ? block(around[i - 1]!) : id;
    };
    links.set(at, [...(links.get(at) ?? []), { from: unit(e.from, from), to: unit(e.to, to), label: e.label }]);
  }
  const offsets = new Map<string, { x: number; y: number }>();
  const inside = innermostFirst(parents);
  for (const at of [...inside, undefined]) {
    const own = units.get(at);
    if (!own) continue;
    const between = links.get(at) ?? [];
    const parts = own.some((u) => u.id.startsWith(BLOCK));
    const lay = (flow: typeof direction) => {
      const placed = layeredLayout({ nodes: own, edges: between, direction: flow, order });
      // Lines between parts run between the blocks.
      compactColumns(own, placed, flow, parts ? BLOCK_GAP : flow === "TB" ? SIDE_GAP : undefined);
      return placed;
    };
    let [flow, placed] = [direction, lay(direction)];
    if (turned && !parts && at !== undefined) {
      const other = direction === "TB" ? "LR" : "TB";
      const across = lay(other);
      const long = (p: Positions) => union(moveTo(own, p))![direction === "TB" ? "height" : "width"];
      if (long(across) < long(placed) * TURN) [flow, placed] = [other, across];
    }
    if (wrapped) placed = twoRows(own, placed, between, flow);
    for (const u of own) Object.assign(u, placed.get(u.id));
    if (at === undefined) continue;
    const box = boundaryAround(own);
    offsets.set(at, box);
    add(parents.get(at), { ...box, id: block(at) });
  }
  // From the outside in: a block's contents move with it.
  const moved = new Map<string | undefined, { x: number; y: number }>([[undefined, { x: 0, y: 0 }]]);
  for (const g of inside.reverse()) {
    const before = offsets.get(g);
    const at = units.get(parents.get(g))?.find((u) => u.id === block(g));
    const outer = moved.get(parents.get(g));
    if (before && at && outer) moved.set(g, { x: outer.x + at.x - before.x, y: outer.y + at.y - before.y });
  }
  // Clear of the notes and shapes, which stay where they are.
  const solid = annotations.filter((a) => isObstacle(a.kind));
  const all = units.get(undefined) ?? [];
  const by = findClearTranslation(all, solid, { step: 40 }) ?? {
    x: 0,
    y: Math.max(...solid.map((a) => a.y + a.height)) + 80 - Math.min(...all.map((u) => u.y)),
  };
  return new Map(
    [...units].flatMap(([g, list]) =>
      list.flatMap((u): [string, { x: number; y: number }][] =>
        home.has(u.id)
          ? [[u.id, { x: u.x + by.x + (moved.get(g)?.x ?? 0), y: u.y + by.y + (moved.get(g)?.y ?? 0) }]]
          : [],
      ),
    ),
  );
}

/** Boundaries, each after the ones inside it. */
function innermostFirst(parents: ReadonlyMap<string, string | undefined>): string[] {
  const depth = (g: string | undefined): number => (g === undefined ? 0 : 1 + depth(parents.get(g)));
  return [...parents.keys()].sort((a, b) => depth(b) - depth(a));
}

/** The order that is already there: every column, or row, as its components and boundaries stand now. */
export function asPlaced({ groups = [] }: Pick<DiagramFile, "groups">, nodes: Nested["nodes"]): Order {
  const parents = new Map(sanitizeGroupParents(groups, new Set<string>()).map((g) => [g.id, g.group]));
  const boxes = new Map<string, Rect>(nodes.map((n) => [n.id, n]));
  const inside = new Map<string | undefined, Box[]>();
  const add = (at: string | undefined, box: Box) => inside.set(at, [...(inside.get(at) ?? []), box]);
  for (const n of nodes) add(n.group, n);
  // As large as they were laid out, or a column of boundaries would look like a row.
  for (const g of innermostFirst(parents)) {
    const own = inside.get(g);
    if (!own) continue;
    const box = { ...boundaryAround(own), id: BLOCK + g };
    boxes.set(box.id, box);
    add(parents.get(g), box);
  }
  const before = (a: string, b: string) => {
    const [p, q] = [boxes.get(a)!, boxes.get(b)!];
    return p.y < q.y + q.height && q.y < p.y + p.height ? p.x - q.x : p.y - q.y;
  };
  return (columns) => columns.forEach((c) => c?.sort(before));
}

const moveTo = (units: readonly Box[], at: Positions) => units.map((u) => ({ ...u, ...at.get(u.id) }));

/**
 * The columns in two rows, read like lines of text, where one row is too long to read on a screen. Of the places to
 * break it that fit about as well, the one with the fewest lines across.
 */
function twoRows(
  units: readonly Box[],
  at: Positions,
  links: readonly { from: string; to: string }[],
  direction: "LR" | "TB" = "LR",
): Positions {
  const [along, across, size] = direction === "LR" ? (["x", "y", "height"] as const) : (["y", "x", "width"] as const);
  const placed = moveTo(units, at);
  const whole = union(placed)!;
  const now = fitZoom(whole.width, whole.height);
  if (now >= READABLE) return at;
  const starts = [...new Set(placed.map((u) => u[along]))].sort((a, b) => a - b);
  const breaks = starts.slice(1).map((start) => {
    const [first, second] = [placed.filter((u) => u[along] < start), placed.filter((u) => u[along] >= start)];
    const [a, b] = [union(first)!, union(second)!];
    const next: Positions = new Map(at);
    for (const u of first) next.set(u.id, { ...at.get(u.id)!, [across]: u[across] - a[across] + whole[across] });
    const down = whole[across] + a[size] + BLOCK_GAP - b[across];
    for (const u of second)
      next.set(u.id, { x: u.x, y: u.y, [along]: u[along] - b[along] + a[along], [across]: u[across] + down });
    const box = union(moveTo(units, next))!;
    const later = new Set(second.map((u) => u.id));
    return {
      next,
      zoom: fitZoom(box.width, box.height),
      cut: links.filter((l) => later.has(l.from) !== later.has(l.to)).length,
    };
  });
  const best = Math.max(0, ...breaks.map((b) => b.zoom));
  if (best < now * 1.1) return at;
  return breaks.filter((b) => b.zoom >= best * 0.9).sort((a, b) => a.cut - b.cut || b.zoom - a.zoom)[0].next;
}
