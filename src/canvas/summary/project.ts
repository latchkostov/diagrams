import { isDependency, relationOf } from "../../model/relations";
import { isDenyRule } from "../../stencils/netDevices";
import { t } from "../../i18n";
import {
  GROUP_PREFIX,
  isAnnotationNode,
  isDiagramNode,
  isGroupNode,
  isSummaryCard,
  type DiagramFlowEdge,
  type FlowNode,
  type GroupFlowNode,
  type SummaryCardNode,
} from "../types";
import type { InternalNode } from "@xyflow/react";
import { routeInputFromStore, warm, type RouteOptions } from "../edges/useEdgeRoute";
import { Router } from "../geometry/router";
import { chooseSides, MOST_LINES, type Sides } from "./sides";
import { insideOf, lineOf, nameOf as nameOfNode, type InsideOf } from "./inside";
import { around, boxOf, filled, owners, type Box } from "./members";

// What the canvas draws while some boundaries are collapsed (docs/design-review/2026-12-24-c4-views-plan.md): one card
// for each, their connections rolled up, and the empty stretches between things shortened. Computed from the document
// and never written back: ids stay the document's own, and everything inside a card is left out.

export interface Summary {
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  /** What each card stands for: the id of anything inside it → the card's boundary. */
  cardOf: ReadonlyMap<string, string>;
  /** The boundaries drawn as a card. */
  cards: ReadonlySet<string>;
  /** Every collapsed boundary around something (a flow id): all of them have to open for it to show. */
  hiddenBy(id: string): string[];
  /** Each connection → the line drawn for it, by id. Without one, it's inside a card. */
  drawnAs: ReadonlyMap<string, string>;
  /** For Checks: the line a connection is drawn as, or the card it or a component is in, or the thing itself. */
  drawnFor(id: string): string;
  /** What a card or a line for several connections stands for; nothing for what is drawn as itself. */
  insideOf(id: string): InsideOf | undefined;
  /** What something is called on the canvas, by its flow id. */
  nameOf(id: string): string;
  /** Boxes drawn at a size of their own: what React Flow measures there isn't the document's. */
  resized: ReadonlySet<string>;
}

/** What of the view decides which way lines run. */
type Look = Pick<RouteOptions, "captions" | "hideDependencies">;

/** Something that stays where it was on screen while the rest closes up around it. */
export interface Anchor {
  id: string;
  x: number;
  y: number;
}

const CARD = { width: 340, height: 150 };
const PAD = { x: 40, top: 56, bottom: 40 };
/** Clear room the squeeze leaves between two things: enough for a connection's label along the flow. */
const GAP = { LR: { x: 150, y: 80 }, TB: { x: 90, y: 120 } };
/** Cards never touch anything, even where their boundary was smaller than a card. */
const APART = 32;

const isZone = (n: FlowNode) => isAnnotationNode(n) && n.data.kind === "zone";

/**
 * What "Collapse all" collapses: the outermost boundaries. One that holds more than half of the components, and others
 * inside it, is the picture's frame and stays open; the ones inside it collapse instead. Empty when that would leave
 * one card in place of nearly everything: there's nothing to sum up until its parts have boundaries.
 */
export function collapseAll(nodes: readonly FlowNode[]): string[] {
  const owner = owners(nodes);
  const components = nodes.filter(isDiagramNode);
  const held = new Map<string, number>();
  for (const n of components) for (const g of around(n.id, owner)) held.set(g, (held.get(g) ?? 0) + 1);
  const groups = nodes.filter(isGroupNode).map((n) => n.data.groupId);
  const most = (id: string) => held.get(id)! * 2 > components.length;
  const frame = (id: string) => most(id) && groups.some((g) => held.has(g) && owner.get(GROUP_PREFIX + g) === id);
  const all = groups.filter((g) => held.has(g) && !frame(g) && around(GROUP_PREFIX + g, owner).every(frame));
  return all.length === 1 && most(all[0]) ? [] : all;
}

type Map1 = (v: number) => number;

/** One axis with every stretch that nothing stands on shortened to `gap`. Order and alignment stay. */
function shorten(spans: [number, number][], gap: number): Map1 {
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

/** Opens a stretch wherever a card landed on something (its boundary was smaller than a card). Order stays. */
function separate(boxes: Box[], cards: number): [Map1, Map1] {
  const pushes = { x: [] as [number, number][], y: [] as [number, number][] };
  for (let round = 0; round < 40; round++) {
    let worst: { axis: "x" | "y"; at: number; by: number } | undefined;
    for (let i = 0; i < cards; i++)
      for (let j = 0; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        if (i === j || (j < cards && j < i)) continue;
        const need = (axis: "x" | "y", size: "width" | "height") => {
          const [first, second] = a[axis] <= b[axis] ? [a, b] : [b, a];
          const by = first[axis] + first[size] + APART - second[axis];
          return { axis, at: second[axis], by, can: first[axis] < second[axis] };
        };
        const options = [need("x", "width"), need("y", "height")];
        if (options.some((o) => o.by <= 0)) continue;
        const push = options.filter((o) => o.can).sort((p, q) => p.by - q.by)[0];
        if (push && (!worst || push.by > worst.by)) worst = push;
      }
    if (!worst) break;
    const { axis, at, by } = worst;
    pushes[axis].push([at, by]);
    for (const b of boxes) if (b[axis] >= at) b[axis] += by;
  }
  const through = (list: [number, number][]) => (v: number) =>
    list.reduce((at, [from, by]) => (at >= from ? at + by : at), v);
  return [through(pushes.x), through(pushes.y)];
}

/** How many different connections a line's hover text names. */
const NAMED = 7;
/** Each connection by its label, or by its ends when it has none. The same words are said once, with how often. */
function listed(own: readonly DiagramFlowEdge[], nameOf: (id: string) => string): string[] {
  const times = new Map<string, number>();
  for (const e of own) {
    const words = e.data?.label || `${nameOf(e.source)} → ${nameOf(e.target)}`;
    times.set(words, (times.get(words) ?? 0) + 1);
  }
  // One left over takes the line that would say so.
  const all = [...times];
  const shown = all.slice(0, all.length > NAMED + 1 ? NAMED : undefined);
  const more = own.length - shown.reduce((n, [, count]) => n + count, 0);
  return [
    ...shown.map(([words, count]) => (count > 1 ? `${words} ×${count}` : words)),
    ...(more ? [t("canvas.andMore", { count: more })] : []),
  ];
}

/** How long (ms) nothing has to move before lines may change sides. */
export const STILL = 400;

/**
 * One drawing's projection. It reuses what it drew last time, so React Flow redraws only what changed. `redraw` asks
 * for the same drawing once more, when what somebody in a room was moving has come to rest.
 */
export function createProjection(redraw?: () => void) {
  const drawnNodes = new WeakMap<FlowNode, FlowNode>();
  const drawnEdges = new WeakMap<DiagramFlowEdge, DiagramFlowEdge>();
  let lines = new Map<string, DiagramFlowEdge>();
  const drawnSides = new WeakMap<DiagramFlowEdge, DiagramFlowEdge>();
  let chosen: { key: string; same: string; sides?: Map<string, Sides> } | undefined;
  let moving: ReturnType<typeof setTimeout> | undefined;
  let still = false;
  // The canvas draws with it too, so it searches for each line once.
  const router = new Router();

  /** `n` drawn in `box`: as it is when that's its place, else last time's copy when nothing changed. */
  const placed = (n: FlowNode, box: Box, sized: boolean): FlowNode => {
    const same = (d: FlowNode) =>
      d.position.x === box.x &&
      d.position.y === box.y &&
      (!sized || (d.width === box.width && d.height === box.height && d.measured?.width === box.width));
    if (same(n)) return n;
    const before = drawnNodes.get(n);
    if (before && same(before)) return before;
    const { width, height } = box;
    const copy = {
      ...n,
      position: { x: box.x, y: box.y },
      ...(sized ? { width, height, measured: { width, height } } : {}),
    } as FlowNode;
    drawnNodes.set(n, copy);
    return copy;
  };

  const card = (g: GroupFlowNode, box: Box, inside: readonly FlowNode[]): FlowNode => {
    const components = inside.filter(isDiagramNode);
    const kinds = [...new Set(components.map((n) => n.data.stencil))].slice(0, 4);
    const ariaLabel = t("canvas.collapsedBoundary", {
      name: g.data.label || t("chrome.untitledBoundary"),
      count: components.length,
    });
    const before = drawnNodes.get(g) as unknown as SummaryCardNode | undefined;
    if (
      before?.type === "card" &&
      before.position.x === box.x &&
      before.position.y === box.y &&
      before.ariaLabel === ariaLabel &&
      before.data.kinds.join() === kinds.join()
    )
      return before as unknown as FlowNode;
    const node: SummaryCardNode = {
      id: g.id,
      type: "card",
      ariaLabel,
      selected: g.selected,
      position: { x: box.x, y: box.y },
      ...CARD,
      measured: CARD,
      data: { ...g.data, count: components.length, kinds },
    };
    drawnNodes.set(g, node as unknown as FlowNode);
    return node as unknown as FlowNode;
  };

  const line = (e: DiagramFlowEdge, source: string, target: string): DiagramFlowEdge => {
    // Bends were drawn for the document's positions.
    if (e.source === source && e.target === target && !e.data?.waypoints) return e;
    const before = drawnEdges.get(e);
    if (before?.source === source && before.target === target) return before;
    const own = e.source === source && e.target === target;
    const copy: DiagramFlowEdge = {
      ...e,
      source,
      target,
      data: {
        ...e.data!,
        waypoints: undefined,
        ...(own ? {} : { sourceSide: undefined, targetSide: undefined }),
      },
    };
    drawnEdges.set(e, copy);
    return copy;
  };

  /**
   * The lines at a card, leaving and entering where they cross least. Only a change of place or ends is looked at, and
   * while things only move, the lines keep the sides chosen before.
   */
  const withSides = (nodes: readonly FlowNode[], edges: DiagramFlowEdge[], direction: "LR" | "TB", look: Look) => {
    const cards = new Set(nodes.flatMap((n) => (isSummaryCard(n) ? [n.id] : [])));
    const input = routeInputFromStore(
      nodes.map((n) => ({ ...n, internals: { positionAbsolute: n.position } })) as unknown as InternalNode<FlowNode>[],
      edges,
      { style: "smoothstep", direction, ...look },
    );
    const key = JSON.stringify([input.direction, input.nodes, input.groups, input.edges]);
    const sizes = input.nodes.map(({ id, rect }) => [id, rect.width, rect.height]);
    const same = JSON.stringify([input.direction, sizes, input.edges]);
    let found: Router | undefined;
    clearTimeout(moving);
    if (redraw && !still && chosen?.same === same && chosen.key !== key)
      moving = setTimeout(() => {
        still = true;
        redraw();
      }, STILL);
    else if (chosen?.key !== key) {
      const free = edges.flatMap(({ id, source, target }) => (cards.has(source) || cards.has(target) ? [id] : []));
      chosen = { key, same, sides: chooseSides(input, new Set(free), router) };
      found = chosen.sides && router;
    }
    still = false;
    const sides = chosen?.sides;
    const drawn = edges.map((e) => {
      const own = sides?.get(e.id);
      if (!own) return e;
      const last = drawnSides.get(e);
      if (last?.data?.sourceSide === own.sourceSide && last.data.targetSide === own.targetSide) return last;
      const copy: DiagramFlowEdge = { ...e, data: { ...e.data!, ...own } };
      drawnSides.set(e, copy);
      return copy;
    });
    if (found) Object.assign(warm, { router: found, edges: drawn });
    return drawn;
  };

  return function project(
    nodes: readonly FlowNode[],
    edges: readonly DiagramFlowEdge[],
    collapsed: ReadonlySet<string>,
    direction: "LR" | "TB" = "LR",
    anchor?: Anchor,
    /** How it's drawn, to choose the sides of lines. Without it they're the router's to choose. */
    look?: Look,
  ): Summary | undefined {
    const owner = owners(nodes);
    const full = filled(nodes);
    /** The outermost collapsed boundary around something, or the thing itself. */
    const cardAt = (n: FlowNode) => {
      const own = isGroupNode(n) ? [n.data.groupId] : [];
      return [...own, ...around(n.id, owner)].filter((id) => collapsed.has(id) && full.has(id)).at(-1);
    };
    const cardOf = new Map<string, string>();
    const inside = new Map<string, FlowNode[]>();
    const boundaries = new Map<string, GroupFlowNode>();
    const things: FlowNode[] = [];
    const frames: FlowNode[] = [];
    for (const n of nodes) {
      const at = cardAt(n);
      if (at === undefined) (isGroupNode(n) || isZone(n) ? frames : things).push(n);
      else if (isGroupNode(n) && n.data.groupId === at) boundaries.set(at, n);
      else {
        cardOf.set(n.id, at);
        const list = inside.get(at);
        if (list) list.push(n);
        else inside.set(at, [n]);
      }
    }
    if (!boundaries.size) return undefined;

    // Cards first: `separate` moves things away from them.
    const cards = [...boundaries.values()];
    const boxes = [
      ...cards.map((g) => {
        const b = boxOf(g);
        return { x: b.x + (b.width - CARD.width) / 2, y: b.y + (b.height - CARD.height) / 2, ...CARD };
      }),
      ...things.map(boxOf),
    ];
    const gap = GAP[direction];
    const fx = shorten(
      boxes.map((b) => [b.x, b.x + b.width]),
      gap.x,
    );
    const fy = shorten(
      boxes.map((b) => [b.y, b.y + b.height]),
      gap.y,
    );
    for (const b of boxes) Object.assign(b, { x: fx(b.x), y: fy(b.y) });
    const [px, py] = separate(boxes, cards.length);
    const at = new Map<string, Box>([...cards, ...things].map((n, i) => [n.id, boxes[i]]));
    for (const f of frames) {
      const b = boxOf(f);
      const [x, y] = [px(fx(b.x)), py(fy(b.y))];
      at.set(f.id, { x, y, width: px(fx(b.x + b.width)) - x, height: py(fy(b.y + b.height)) - y });
    }
    // An open boundary closes up around what's left in it, innermost first.
    const members = new Map<string, Box[]>();
    const open = frames.filter(isGroupNode).map((n) => ({ n, depth: around(n.id, owner).length }));
    for (const n of [...cards, ...things]) {
      const group = owner.get(n.id);
      if (group) members.set(group, [...(members.get(group) ?? []), at.get(n.id)!]);
    }
    for (const { n } of open.sort((a, b) => b.depth - a.depth)) {
      const own = members.get(n.data.groupId);
      const box = at.get(n.id)!;
      if (own) {
        const left = Math.min(...own.map((b) => b.x)) - PAD.x;
        const top = Math.min(...own.map((b) => b.y)) - PAD.top;
        Object.assign(box, {
          x: left,
          y: top,
          width: Math.max(...own.map((b) => b.x + b.width)) + PAD.x - left,
          height: Math.max(...own.map((b) => b.y + b.height)) + PAD.bottom - top,
        });
      }
      const group = owner.get(n.id);
      if (group) members.set(group, [...(members.get(group) ?? []), box]);
    }
    const held = anchor && at.get(anchor.id);
    if (held) {
      const by = { x: Math.round(anchor.x - held.x), y: Math.round(anchor.y - held.y) };
      for (const b of at.values()) Object.assign(b, { x: b.x + by.x, y: b.y + by.y });
    }

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const nameOf = (id: string) => nameOfNode(byId.get(id)!);
    const drawnAs = new Map<string, string>();
    const rolled = new Map<string, { source: string; target: string; own: DiagramFlowEdge[]; back: number }>();
    const ends = new Map<string, string>(
      nodes.map((n) => [n.id, cardOf.has(n.id) ? GROUP_PREFIX + cardOf.get(n.id)! : n.id]),
    );
    for (const e of edges) {
      const source = ends.get(e.source);
      const target = ends.get(e.target);
      if (source === undefined || target === undefined || source === target) continue;
      const whole = source === e.source && target === e.target;
      const key = whole ? e.id : lineOf(e, source, target);
      const line = rolled.get(key);
      if (line) {
        line.own.push(e);
        line.back += line.source === source ? 0 : 1;
      } else rolled.set(key, { source, target, own: [e], back: 0 });
    }
    const before = lines;
    lines = new Map();
    const drawn = [...rolled].map(([key, { source: from, target: to, own, back }]) => {
      const [first] = own;
      const [source, target] = back * 2 > own.length ? [to, from] : [from, to];
      // A line that stands for one connection is that connection: it can be selected, named and deleted.
      const id = own.length === 1 ? first.id : key;
      for (const e of own) drawnAs.set(e.id, id);
      if (own.length === 1) return line(first, source, target);
      const relation = isDependency(first.data)
        ? own.every((e) => relationOf(e.data) === relationOf(first.data))
          ? relationOf(first.data)
          : "depends"
        : undefined;
      const label = t("canvas.rolledConnections", { count: own.length });
      // Only dependencies share a line both ways, and then it has to say so: in its arrowheads, its hover text and its name.
      const mutual =
        back && back < own.length ? t("canvas.dependMutually", { a: nameOf(source), b: nameOf(target) }) : "";
      const names = [...(mutual ? [mutual] : []), label, ...listed(own, nameOf)].join("\n");
      const last = before.get(key);
      const same =
        last?.data?.label === label &&
        last.data.names === names &&
        last.data.relation === relation &&
        last.source === source
          ? last
          : undefined;
      const node: DiagramFlowEdge = same ?? {
        id,
        source,
        target,
        type: "flow",
        className: "is-rolled",
        selectable: false,
        focusable: false,
        data: {
          kind: first.data?.kind ?? "async",
          ...(relation ? { relation } : {}),
          label,
          names,
          ...(mutual ? { mutual } : {}),
          // A deny rule must never be drawn as something that gets through.
          ...(isDenyRule(first.data?.props) ? { props: first.data?.props } : {}),
        },
      };
      lines.set(key, node);
      return node;
    });

    const seen = look?.hideDependencies ? drawn.filter((e) => !isDependency(e.data)) : drawn;
    let sources: Map<string, string> | undefined;
    const resized = new Set([...boundaries.values(), ...frames].map((n) => n.id));
    const shown = nodes.flatMap((n) => {
      const box = at.get(n.id);
      if (!box) return [];
      return isGroupNode(n) && boundaries.has(n.data.groupId)
        ? [card(n, box, inside.get(n.data.groupId) ?? [])]
        : [placed(n, box, resized.has(n.id))];
    });
    return {
      nodes: shown,
      edges: look && seen.length <= MOST_LINES ? withSides(shown, drawn, direction, look) : drawn,
      cardOf,
      cards: new Set(boundaries.keys()),
      hiddenBy: (id) => around(id, owner).filter((g) => collapsed.has(g)),
      drawnAs,
      drawnFor(id) {
        sources ??= new Map(edges.map((e) => [e.id, e.source]));
        return drawnAs.get(id) ?? ends.get(sources.get(id) ?? id) ?? id;
      },
      insideOf(id) {
        if (id.startsWith(GROUP_PREFIX) && boundaries.has(id.slice(GROUP_PREFIX.length))) return insideOf([id]);
        const own = rolled.get(id)?.own;
        const line = own && own.length > 1 ? drawn.find((e) => e.id === id) : undefined;
        return line && insideOf([line.source, line.target], id);
      },
      nameOf,
      resized,
    };
  };
}
