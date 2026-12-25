import type { DiagramEdge, DiagramFile, DiagramGroup, DiagramNode, EdgeRelation } from "../../model/types";
import { isDependency, relationOf } from "../../model/relations";
import { layeredLayout } from "../../editor/layout";
import { estimateCardSize } from "../../canvas/nodes/size";

// Prototype for docs/design-review/2026-12-24-c4-views-plan.md: which cards and connections are drawn when some
// boundaries are collapsed. Pure, and never part of the saved diagram. Not used outside the Lab.

/** How collapsed boundaries are laid out: the three candidates the plan compares. */
export type SummaryLayout = "kept" | "squeezed" | "arranged";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SystemCard extends Rect {
  group: DiagramGroup;
  /** Every node inside, nested boundaries included. */
  members: DiagramNode[];
}

export interface RolledEdge {
  id: string;
  from: string;
  to: string;
  kind: "async" | "sync";
  relation?: EdgeRelation;
  label?: string;
  /** The diagram's own connections this one stands for. */
  members: string[];
}

export interface Summary {
  cards: SystemCard[];
  /** Boundaries still open, refitted when the layout moved what's in them. */
  frames: DiagramGroup[];
  nodes: DiagramNode[];
  edges: (DiagramEdge | RolledEdge)[];
  /** The diagram's connection → the one drawn for it; missing when it's inside a collapsed boundary. */
  drawnAs: Map<string, string>;
}

export const CARD_ID = "system:";
const CARD = { width: 280, height: 116 };
const PAD = { x: 40, top: 56, bottom: 40 };
/** Clear room the squeeze leaves between two things: enough for a connection's label along the flow. */
const GAP = { x: 150, y: 56 };

const holds = (a: Rect, b: Rect) =>
  a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;

/** What each boundary sits in. Files from before boundaries could nest only show it, by one box inside another. */
const parents = (d: DiagramFile) => {
  const groups = d.groups ?? [];
  const area = (g: DiagramGroup) => g.width * g.height;
  const around = (g: DiagramGroup) =>
    groups.filter((o) => area(o) > area(g) && holds(o, g)).sort((a, b) => area(a) - area(b))[0]?.id;
  return new Map(groups.map((g) => [g.id, g.group ?? around(g)]));
};

/** A boundary and everything it sits in, innermost first. */
function ancestry(id: string | undefined, parent: ReadonlyMap<string, string | undefined>): string[] {
  const out: string[] = [];
  for (let at = id; at !== undefined && parent.has(at) && !out.includes(at); at = parent.get(at)) out.push(at);
  return out;
}

/**
 * What "Collapse all" collapses: the outermost boundaries, except that one holding more than half of the diagram is
 * the frame around the picture, not a part of it, so the boundaries inside it collapse instead.
 */
export function collapseAll(d: DiagramFile): string[] {
  const parent = parents(d);
  const held = new Map<string, number>();
  for (const n of d.nodes) for (const g of ancestry(n.group, parent)) held.set(g, (held.get(g) ?? 0) + 1);
  const isFrame = (id: string) =>
    (held.get(id) ?? 0) * 2 > d.nodes.length && [...parent].some(([child, p]) => p === id && held.has(child));
  return (d.groups ?? [])
    .filter((g) => held.has(g.id) && !isFrame(g.id) && ancestry(g.group, parent).every(isFrame))
    .map((g) => g.id);
}

export function summarize(d: DiagramFile, collapsed: ReadonlySet<string>, layout: SummaryLayout): Summary {
  const parent = parents(d);
  // The outermost collapsed boundary around a node is the card that stands for it.
  const cardOf = (group: string | undefined) =>
    ancestry(group, parent)
      .filter((id) => collapsed.has(id))
      .at(-1);
  const members = new Map<string, DiagramNode[]>();
  const nodes: DiagramNode[] = [];
  const shownAs = new Map<string, string>();
  for (const n of d.nodes) {
    const card = cardOf(n.group);
    shownAs.set(n.id, card === undefined ? n.id : CARD_ID + card);
    if (card === undefined) nodes.push(n);
    else members.set(card, [...(members.get(card) ?? []), n]);
  }
  const cards: SystemCard[] = [];
  const frames: DiagramGroup[] = [];
  for (const g of d.groups ?? []) {
    const card = cardOf(g.id);
    if (card === undefined) frames.push(g);
    else if (card === g.id) {
      const box =
        layout === "kept"
          ? { x: g.x, y: g.y, width: g.width, height: g.height }
          : { x: g.x + (g.width - CARD.width) / 2, y: g.y + (g.height - CARD.height) / 2, ...CARD };
      cards.push({ group: g, members: members.get(g.id) ?? [], ...box });
    }
  }

  const drawnAs = new Map<string, string>();
  const rolled = new Map<string, RolledEdge>();
  const edges: Summary["edges"] = [];
  for (const e of d.edges) {
    const from = shownAs.get(e.from);
    const to = shownAs.get(e.to);
    // (A connection ending on a shape annotation is documentation; the prototype leaves annotations out.)
    if (from === undefined || to === undefined || from === to) continue;
    if (from === e.from && to === e.to) {
      edges.push(layout === "kept" ? e : { ...e, waypoints: undefined });
      drawnAs.set(e.id, e.id);
      continue;
    }
    // One line per direction and per way of talking. Dependencies share one line: at this level it says "needs".
    const kind = e.kind ?? "async";
    const what = isDependency(e) ? "depends" : kind;
    const id = `rolled:${from}>${to}:${what}`;
    const line = rolled.get(id);
    if (line) line.members.push(e.id);
    else {
      const relation = isDependency(e) ? relationOf(e) : undefined;
      rolled.set(id, { id, from, to, kind, ...(relation ? { relation } : {}), members: [e.id] });
    }
    drawnAs.set(e.id, id);
  }
  const byId = new Map(d.edges.map((e) => [e.id, e]));
  for (const line of rolled.values()) {
    const own = line.members.map((id) => byId.get(id)!);
    if (line.relation && own.some((e) => relationOf(e) !== line.relation)) line.relation = "depends";
    // A single connection keeps its words; several say how many they are.
    line.label = own.length === 1 ? own[0].label : `${own.length} connections`;
    edges.push(line);
  }

  const summary = { cards, frames, nodes, edges, drawnAs };
  if (layout === "squeezed") return squeeze(summary);
  if (layout === "arranged") return arrange(summary, d.direction ?? "LR");
  return summary;
}

const sizeOf = (n: DiagramNode) => estimateCardSize(n.label, n.sublabel);

/** A map of one axis that shortens every stretch nothing stands on to `gap`, keeping order and alignment. */
function shorten(spans: [number, number][], gap: number): (v: number) => number {
  const merged: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return (v) => {
    let cut = 0;
    for (let i = 1; i < merged.length; i++) {
      const start = merged[i - 1][1];
      const room = merged[i][0] - start;
      const excess = Math.max(0, room - gap);
      if (v >= merged[i][0]) cut += excess;
      else {
        // Inside the stretch (an open boundary's edge): it keeps its share of what's left.
        if (v > start) cut += (excess * (v - start)) / room;
        break;
      }
    }
    return Math.round(v - cut);
  };
}

function squeeze(s: Summary): Summary {
  const boxes: Rect[] = [...s.cards, ...s.nodes.map((n) => ({ x: n.x, y: n.y, ...sizeOf(n) }))];
  const fx = shorten(
    boxes.map((b) => [b.x, b.x + b.width]),
    GAP.x,
  );
  const fy = shorten(
    boxes.map((b) => [b.y, b.y + b.height]),
    GAP.y,
  );
  const at = <T extends { x: number; y: number }>(v: T): T => ({ ...v, x: fx(v.x), y: fy(v.y) });
  const cards = s.cards.map(at);
  const nodes = s.nodes.map(at);
  const frames = s.frames.map((g) => ({
    ...at(g),
    width: fx(g.x + g.width) - fx(g.x),
    height: fy(g.y + g.height) - fy(g.y),
  }));
  // An open boundary closes up around what's left in it, innermost first. It never grows past where it was drawn.
  const depth = new Map(
    frames.map((g) => [g.id, ancestry(g.group, new Map(frames.map((f) => [f.id, f.group]))).length]),
  );
  for (const g of [...frames].sort((a, b) => depth.get(b.id)! - depth.get(a.id)!)) {
    const inside: Rect[] = [
      ...cards.filter((c) => c.group.group === g.id),
      ...nodes.filter((n) => n.group === g.id).map((n) => ({ x: n.x, y: n.y, ...sizeOf(n) })),
      ...frames.filter((f) => f.group === g.id),
    ];
    if (!inside.length) continue;
    const left = Math.max(g.x, Math.min(...inside.map((r) => r.x)) - PAD.x);
    const top = Math.max(g.y, Math.min(...inside.map((r) => r.y)) - PAD.top);
    const right = Math.min(g.x + g.width, Math.max(...inside.map((r) => r.x + r.width)) + PAD.x);
    const bottom = Math.min(g.y + g.height, Math.max(...inside.map((r) => r.y + r.height)) + PAD.bottom);
    Object.assign(g, { x: left, y: top, width: right - left, height: bottom - top });
  }
  return { ...s, cards, nodes, frames };
}

/** A fresh layered layout, open boundaries laid out inside first and then placed as one block. */
function arrange(s: Summary, direction: "LR" | "TB"): Summary {
  const parent = new Map(s.frames.map((g) => [g.id, g.group]));
  const inFrame = new Map<string, string | undefined>([
    ...s.cards.map((c): [string, string | undefined] => [CARD_ID + c.group.id, c.group.group]),
    ...s.nodes.map((n): [string, string | undefined] => [n.id, n.group]),
  ]);
  const placed = new Map<string, Rect>();
  const place = (frame: string | undefined): { width: number; height: number } => {
    const blocks: (Rect & { id: string })[] = [
      ...s.cards.filter((c) => c.group.group === frame).map((c) => ({ ...c, id: CARD_ID + c.group.id })),
      ...s.nodes.filter((n) => n.group === frame).map((n) => ({ id: n.id, x: n.x, y: n.y, ...sizeOf(n) })),
      ...s.frames
        .filter((g) => g.group === frame && g.id !== frame)
        .map((g) => ({ id: g.id, x: g.x, y: g.y, ...place(g.id) })),
    ];
    const here = new Set(blocks.map((b) => b.id));
    const blockOf = (id: string) => [id, ...ancestry(inFrame.get(id), parent)].find((x) => here.has(x));
    const edges = s.edges.flatMap((e) => {
      const from = blockOf(e.from);
      const to = blockOf(e.to);
      return from !== undefined && to !== undefined && from !== to ? [{ from, to, label: e.label }] : [];
    });
    const spots = layeredLayout({ nodes: blocks, edges, direction });
    let width = 0;
    let height = 0;
    const left = Math.min(...blocks.map((b) => spots.get(b.id)!.x));
    const top = Math.min(...blocks.map((b) => spots.get(b.id)!.y));
    for (const b of blocks) {
      const spot = spots.get(b.id)!;
      const box = { x: spot.x - left + PAD.x, y: spot.y - top + PAD.top, width: b.width, height: b.height };
      placed.set(b.id, box);
      width = Math.max(width, box.x + box.width + PAD.x);
      height = Math.max(height, box.y + box.height + PAD.bottom);
    }
    return { width, height };
  };
  place(undefined);
  const absolute = (id: string, frame: string | undefined): Rect => {
    const own = placed.get(id) ?? { x: 0, y: 0, width: 0, height: 0 };
    return ancestry(frame, parent).reduce<Rect>((at, g) => {
      const outer = placed.get(g);
      return outer ? { ...at, x: at.x + outer.x, y: at.y + outer.y } : at;
    }, own);
  };
  return {
    ...s,
    cards: s.cards.map((c) => ({ ...c, ...absolute(CARD_ID + c.group.id, c.group.group) })),
    nodes: s.nodes.map((n) => {
      const { x, y } = absolute(n.id, n.group);
      return { ...n, x, y };
    }),
    frames: s.frames.map((g) => ({ ...g, ...absolute(g.id, g.group) })),
  };
}
