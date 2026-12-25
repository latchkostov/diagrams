import { boundsOf, findFree, FLOW_GAP, isClear, placeToward, towardOf, type Box } from "../canvas/placement";
import { estimateCardSize } from "../canvas/nodes/size";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";

// Where new components go: beside what calls them, in the first free place. Nothing moves, and nothing is covered:
// neither cards, notes and boundaries nor the lines someone bent by hand.

/** A new card this near to a column (or, in a diagram that runs down, a row) of others lines up with it. */
const NEARLY = 40;
/** Room around a new card. Cards on the canvas can be a little larger than their text says. */
const MARGIN = 32;

const cardOf = (n: Pick<DiagramNode, "label" | "sublabel" | "x" | "y">): Box => ({
  x: n.x,
  y: n.y,
  ...estimateCardSize(n.label, n.sublabel),
});

function obstacles(d: DiagramFile): Box[] {
  return [
    ...d.nodes.map(cardOf),
    ...(d.groups ?? []),
    ...(d.annotations ?? []),
    ...d.edges.flatMap((e) =>
      (e.waypoints ?? []).slice(1).map((p, i) => {
        const q = e.waypoints![i];
        const [x, y] = [Math.min(p.x, q.x), Math.min(p.y, q.y)];
        return { x, y, width: Math.max(1, Math.abs(p.x - q.x)), height: Math.max(1, Math.abs(p.y - q.y)) };
      }),
    ),
  ];
}

/** The new components of a diagram, each with a place. `added`: the connections that come with them. */
export function placed(d: DiagramFile, nodes: readonly DiagramNode[], added: readonly DiagramEdge[]): DiagramNode[] {
  if (!nodes.length) return [];
  const taken = obstacles(d);
  const at = new Map<string, Box>(d.nodes.map((n) => [n.id, cardOf(n)]));
  const waiting = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, DiagramNode>();
  const callers = new Map<string, string[]>();
  const called = new Map<string, string[]>();
  for (const e of added) {
    callers.set(e.to, [...(callers.get(e.to) ?? []), e.from]);
    called.set(e.from, [...(called.get(e.from) ?? []), e.to]);
  }
  const put = (n: DiagramNode, near?: { box: Box; side: "downstream" | "upstream" }) => {
    const size = estimateCardSize(n.label, n.sublabel);
    const all = boundsOf(taken);
    const below = { x: (all?.x ?? 40) + size.width / 2, y: (all ? all.y + all.height + 80 : 40) + size.height / 2 };
    const boxAt = (c: { x: number; y: number }): Box => ({
      x: c.x - size.width / 2,
      y: c.y - size.height / 2,
      ...size,
    });
    let centre = near ? placeToward(near.box, size, taken, towardOf(d.direction, near.side), MARGIN, FLOW_GAP) : below;
    if (near && !isClear(boxAt(centre), taken, MARGIN))
      centre = findFree(centre, size, taken, { margin: MARGIN, step: 40, maxRings: 40 }) ?? below;
    const box = boxAt(centre);
    box.x = Math.round(box.x / 10) * 10;
    box.y = Math.round(box.y / 10) * 10;
    const down = d.direction === "TB";
    const along = down ? "y" : "x";
    const [line] = [...at.values()]
      .map((b) => b[along])
      .filter((p) => Math.abs(p - box[along]) < NEARLY)
      .sort((a, b) => Math.abs(a - box[along]) - Math.abs(b - box[along]));
    if (line !== undefined && isClear({ ...box, [along]: line }, taken, MARGIN)) box[along] = line;
    taken.push(box);
    at.set(n.id, box);
    out.set(n.id, { ...n, x: box.x, y: box.y });
    waiting.delete(n.id);
  };
  const boxOf = (ids: readonly string[] | undefined) => ids?.map((id) => at.get(id)).find((b) => b !== undefined);
  while (waiting.size) {
    const list = [...waiting.values()];
    const next = list.find((n) => boxOf(callers.get(n.id))) ?? list.find((n) => boxOf(called.get(n.id)));
    if (!next) {
      put(list[0]);
      continue;
    }
    const caller = boxOf(callers.get(next.id));
    put(next, caller ? { box: caller, side: "downstream" } : { box: boxOf(called.get(next.id))!, side: "upstream" });
  }
  return nodes.map((n) => out.get(n.id)!);
}

/** The place a component was shown at, or another when something is there by now. */
export function stillFree(d: DiagramFile, nodes: readonly DiagramNode[]): boolean {
  const taken = obstacles(d);
  return nodes.every((n) => isClear(cardOf(n), taken, 0));
}
