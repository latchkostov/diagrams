import { estimateCardSize } from "../nodes/size";
import { GROUP_PREFIX, isDiagramNode, isGroupNode, isSummaryCard, type FlowNode } from "../types";

// What sits in which boundary. Apart from the rest of the summary (./code), because the canvas asks before anything is
// collapsed: whether there's something in a boundary to collapse.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const nominal = (n: FlowNode) =>
  isDiagramNode(n) ? estimateCardSize(n.data.label, n.data.sublabel) : { width: 0, height: 0 };
/** A backdrop's own size; a component's as drawn (the document gives it none). */
export const boxOf = (n: FlowNode): Box => {
  const own = isDiagramNode(n) ? undefined : n;
  const { width, height } = nominal(n);
  return {
    x: n.position.x,
    y: n.position.y,
    width: own?.width ?? n.measured?.width ?? width,
    height: own?.height ?? n.measured?.height ?? height,
  };
};
const holds = (a: Box, b: Box) =>
  a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;

/**
 * Which boundary everything sits in, as flow id → boundary id. Its `group`, or, for what never got one (a file from
 * before boundaries could nest), the smallest boundary drawn around it: people see it inside.
 */
export function owners(nodes: readonly FlowNode[]) {
  const groups = nodes
    .filter(isGroupNode)
    .map((n) => ({ id: n.data.groupId, box: boxOf(n) }))
    .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);
  const known = new Set(groups.map((g) => g.id));
  const owner = new Map<string, string>();
  for (const n of nodes) {
    let group = n.data.group;
    if (!group || !known.has(group)) {
      const box = boxOf(n);
      const area = box.width * box.height;
      const self = isGroupNode(n) ? n.data.groupId : undefined;
      group = groups.find((g) => g.id !== self && g.box.width * g.box.height > area && holds(g.box, box))?.id;
    }
    if (group) owner.set(n.id, group);
  }
  return owner;
}

/** The boundaries around something, innermost first. */
export function around(id: string, owner: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (let at = owner.get(id); at !== undefined && !out.includes(at); at = owner.get(GROUP_PREFIX + at)) out.push(at);
  return out;
}

const filledBy = new WeakMap<readonly FlowNode[], ReadonlySet<string>>();
/** The boundaries with a component somewhere in them: the ones a card can stand for. Also of what's drawn, cards included. */
export function filled(nodes: readonly FlowNode[]): ReadonlySet<string> {
  const known = filledBy.get(nodes);
  if (known) return known;
  const owner = owners(nodes);
  const out = new Set<string>();
  for (const n of nodes) if (counts(n)) for (const g of around(n.id, owner)) out.add(g);
  filledBy.set(nodes, out);
  return out;
}
const counts = (n: FlowNode) => isDiagramNode(n) || isSummaryCard(n);

/**
 * Whether one of them does, asked on every change while a boundary is selected: it stops at the first component that
 * says it's in it, and only looks further when none does.
 */
export const canCollapse = (nodes: readonly FlowNode[], id: string) =>
  nodes.some((n) => n.data.group === id && counts(n)) || filled(nodes).has(id);
