// The layered layout one boundary at a time (docs/research/fewer-crossings.md): what belongs together stays together, so
// lines between parts don't run through other parts.
import { isObstacle } from "../canvas/annotations";
import { findClearTranslation } from "../canvas/placement";
import { sanitizeGroupParents } from "../model/groupHierarchy";
import type { DiagramFile } from "../model/types";
import { boundaryAround, type Box, type Positions } from "./arrange";
import { compactColumns, layeredLayout } from "./layout";
import type { Order } from "./layerOrder";

/** A diagram whose components have their size. */
export type Nested = Omit<DiagramFile, "nodes"> & { nodes: (Box & { group?: string })[] };

/** Something written in a boundary has a place already, and the boundary has to stay around it. */
export const canNest = (d: Pick<DiagramFile, "groups" | "annotations">) =>
  !!d.groups?.length && !d.annotations?.some((a) => a.group);

/**
 * Every boundary's contents in columns of their own, innermost first, then the boundaries as blocks beside what's in
 * none, on the lines between them. A member never leaves its boundary, and nothing overlaps.
 */
export function nestedLayout(
  { nodes, edges, groups = [], annotations = [], direction }: Nested,
  order: Order,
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
  const block = (group: string) => `\u0001${group}`;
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
  const depth = (g: string | undefined): number => (g === undefined ? 0 : 1 + depth(parents.get(g)));
  const inside = [...groups.map((g) => g.id)].sort((a, b) => depth(b) - depth(a));
  for (const at of [...inside, undefined]) {
    const own = units.get(at);
    if (!own) continue;
    const placed = layeredLayout({ nodes: own, edges: links.get(at) ?? [], direction, order });
    // Lines between parts run between the blocks.
    compactColumns(own, placed, direction, own.some((u) => offsets.has(u.id.slice(1))) ? 100 : undefined);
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
