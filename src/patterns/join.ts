// How a pattern joins what's there: which components can take the place of its made-up ones, and what becomes of their
// connections. The canvas (./place.ts), the words that say it beforehand (./hint.ts) and agents' edits (src/ai/ops.ts)
// share it.

import { uniqueId } from "../editor/ids";
import { cacheCapable } from "../model/caching";
import { connectionDefaults } from "../model/connectionDefaults";
import type { DiagramEdge, DiagramNode, PlanningModel } from "../model/types";
import type { EdgeSimProps } from "../sim/types";
import { inferRelation } from "../stencils/relations";
import { stencilRole } from "../stencils/roles";
import { PATTERNS, patternDiagram, type PatternId, type PatternLink, type PatternShape } from "./catalog";

type End = Pick<DiagramNode, "id" | "stencil">;
/** What of yours it joins: one component or, when it goes on a connection, the two at its ends. */
export interface Ends {
  start: End;
  end?: End;
  edge?: DiagramEdge;
}

/** What joining does, from least to most of the pattern being yours. */
export type JoinWay =
  /** It follows your component, which takes its caller's place. */
  | "after"
  /** Your component does what the pattern is about. */
  | "to"
  /** It goes between the two, who are connected through it. */
  | "into"
  /** The connection stays, gets settings, and parts are added to it. */
  | "onto"
  /** The connection gets settings, and nothing is drawn. */
  | "settings"
  /** The connection has these settings already. */
  | "there";
export interface Join {
  way: JoinWay;
  /** Yours, by the part of the pattern it takes. */
  as: Readonly<Record<string, string>>;
  /** Parts that aren't added, besides those. */
  without: readonly string[];
  /** The pattern's connection that yours becomes. */
  link?: string;
}

type Caller = NonNullable<EdgeSimProps["caller"]>;
const callerOf = (e: Pick<DiagramEdge, "props">) => (e.props?.caller ?? {}) as Caller;
/** What a call gets from the pattern. How long yours waits stays as it is: only you know how slow the other end is. */
function given(link: Pick<DiagramEdge, "props">): Partial<Caller> {
  const { wait: _wait, deadlineMs: _deadline, ...gives } = callerOf(link);
  return gives;
}

const isBroker = (stencil: string) => ["queue", "topic", "stream"].includes(stencilRole(stencil));
const isCache = (stencil: string) => {
  const role = stencilRole(stencil);
  return role === "store" && cacheCapable(stencil, role);
};
/** Only a flow between two components carries what a pattern handles. */
const isFlow = (e: DiagramEdge) => (e.relation ?? "flow") === "flow" && !e.props?.dlq && !e.props?.deny;
const flows = (from: string, to: string) => inferRelation(from, to) === "flow";
const linksInto = (shape: PatternShape, part: string) => Object.entries(shape.links).filter(([, l]) => l.to === part);
const linksFrom = (shape: PatternShape, part: string) => Object.entries(shape.links).filter(([, l]) => l.from === part);

/** Whether every connection the pattern has into its made-up destination can go into this component. */
const canEnd = (shape: PatternShape, stencil: string) =>
  linksInto(shape, shape.ender!).every(
    ([, l]) => flows(shape.parts[l.from].stencil, stencil) && (l.kind === "async" || !isBroker(stencil)),
  );
/** Whether this can be the pattern's own broker or store, which it goes on from. */
const canBe = (shape: PatternShape, part: string, stencil: string) => {
  const its = shape.parts[part].stencil;
  return isBroker(its) ? isBroker(stencil) : stencilRole(its) === stencilRole(stencil) && !isCache(stencil);
};

/** Your component does it itself. Undefined: not on this connection. */
function hosted(shape: PatternShape, { start, end, edge }: Ends): Join | undefined {
  const { part, without: aside = [], ends } = shape.host!;
  const without = [shape.starter, ...aside];
  if (!edge || !end) return { way: "to", as: { [part]: start.id }, without };
  const place = Object.keys(ends).find((p) =>
    p === shape.ender ? canEnd(shape, end.stencil) : canBe(shape, p, end.stencil),
  );
  if (!place) return undefined;
  without.push(...ends[place]);
  const as = { [part]: start.id, [place]: end.id };
  const into = linksInto(shape, place);
  const own = into.find(([, l]) => l.from === part);
  // What a cache is told can be looked up again: nothing here is for it.
  if (!own) return isCache(end.stencil) ? undefined : { way: "into", as, without, link: into[0][0] };
  // The connection is the pattern's own, if it's of the same kind: only who waits for an answer can do without one.
  const [link, { kind, props }] = own;
  if (kind !== edge.kind) return undefined;
  const gives = Object.keys(given({ props }));
  if (gives.length && gives.every((key) => callerOf(edge)[key as keyof Caller] != null))
    return { way: "there", as, without, link };
  const draws = Object.keys(shape.parts).some((p) => !as[p] && !without.includes(p));
  if (draws && isCache(end.stencil)) return undefined;
  return { way: draws ? "onto" : "settings", as, without, link };
}

/** What becomes of yours and the pattern when it's added there. Undefined: they can't be connected. */
export function joinOf(id: PatternId, ends: Ends): Join | undefined {
  const shape: PatternShape = PATTERNS[id];
  const { start, end, edge } = ends;
  if (edge && (!end || end.id === start.id || !isFlow(edge))) return undefined;
  const { host, starter, ender } = shape;
  if (
    host &&
    flows(shape.parts[starter].stencil, start.stencil) &&
    linksFrom(shape, host.part).every(([, l]) => flows(start.stencil, shape.parts[l.to].stencil))
  ) {
    const role = stencilRole(start.stencil);
    const own = hosted(shape, ends);
    // Settings are for whoever calls. More than one call for a request is for who does the work, not who passes it on.
    if (role === "processor" || (role === "gateway" && (own?.way === "settings" || own?.way === "there"))) return own;
  }
  const [link, { to }] = linksFrom(shape, starter)[0];
  if (!flows(start.stencil, shape.parts[to].stencil)) return undefined;
  if (!edge) return { way: "after", as: { [starter]: start.id }, without: [] };
  if (!ender || !canEnd(shape, end!.stencil)) return undefined;
  return { way: "into", as: { [starter]: start.id, [ender]: end!.id }, without: [], link };
}

/** The first part that's new: what comes after yours. Undefined when nothing is. */
export function firstPart(id: PatternId, join: Join | undefined): string | undefined {
  const shape: PatternShape = PATTERNS[id];
  if (!join) return shape.starter;
  const isNew = (part: string) => !join.as[part] && !join.without.includes(part);
  return Object.values(shape.links).find((l) => join.as[l.from] && isNew(l.to))?.to;
}

/** The settings that name one of a pattern's own connections. */
export const REFERENCES = ["edgeId", "onMiss"];

/** The pattern with ids of its own, `parts` saying which is which. */
export function freshPattern(
  id: PatternId,
  direction: "LR" | "TB",
  taken: ReadonlySet<string>,
  allocateId: (base: string, used: ReadonlySet<string>) => string = uniqueId,
) {
  const drawn = patternDiagram(id, direction);
  const used = new Set(taken);
  // A part and a connection may have the same name.
  const rename = (all: readonly { id: string }[]) =>
    new Map(
      all.map(({ id: base }) => {
        const own = allocateId(base, used);
        used.add(own);
        return [base, own];
      }),
    );
  const parts = rename(drawn.nodes);
  const links = rename(drawn.edges);
  // Settings name the pattern's own connections: a router's table (`edgeId`), and what a cache miss calls (`onMiss`).
  const settings = <T extends object>(of: T): T =>
    JSON.parse(JSON.stringify(of), (key, value) => (REFERENCES.includes(key) ? links.get(value) : value)) as T;
  return {
    nodes: drawn.nodes.map((n) => ({ ...settings(n), id: parts.get(n.id)! })),
    edges: drawn.edges.map((e) => ({
      ...settings(e),
      ...{ id: links.get(e.id)!, from: parts.get(e.from)!, to: parts.get(e.to)! },
    })),
    parts,
  };
}

/** Its cards and connections once yours take their places. The connection it goes on keeps its id. */
export function joined(
  id: PatternId,
  { nodes, edges, parts }: ReturnType<typeof freshPattern>,
  ends: Ends | undefined,
  join: Join | undefined,
  planning: PlanningModel | undefined,
) {
  if (!ends || !join) return { nodes, edges };
  const shape: PatternShape = PATTERNS[id];
  const { as, without, way, link: own } = join;
  const gone = new Set([...Object.keys(as), ...without].map((part) => parts.get(part)));
  const old = ends.edge;
  const stencils = new Map(nodes.map((n) => [n.id, n.stencil]));
  return {
    nodes: nodes.filter((n) => !gone.has(n.id)),
    // In the catalogue's order, as the fresh ones are.
    edges: Object.entries(shape.links).flatMap(([name, { from, to }]: [string, PatternLink], i): DiagramEdge[] => {
      if (without.includes(from) || without.includes(to)) return [];
      let link: DiagramEdge = { ...edges[i], ...(as[to] ? { to: as[to] } : {}) };
      if (as[from] === ends.start.id) {
        const kind = isBroker(ends.start.stencil) ? "async" : link.kind;
        link = {
          ...link,
          from: ends.start.id,
          ...connectionDefaults(ends.start, { id: link.to, stencil: stencils.get(edges[i].to) }, planning, {
            ...link,
            kind,
          }),
        };
      } else if (as[from]) link.from = as[from];
      if (!old) return [link];
      if (name === own)
        return [way !== "into" ? kept(link, old, way) : as[to] ? lastLink(link, old) : firstLink(link, old)];
      if (way !== "into") return [link];
      const { sourceSide, targetSide } = old;
      return [
        {
          ...link,
          ...(as[from] && sourceSide ? { sourceSide } : {}),
          ...(as[to] && targetSide ? { targetSide } : {}),
        },
      ];
    }),
  };
}

/** Your connection, with what the pattern adds to it. What it says already stays. */
function kept(link: DiagramEdge, old: DiagramEdge, way: JoinWay): DiagramEdge {
  const caller = callerOf(old);
  const added = Object.entries(given(link)).filter(([key]) => caller[key as keyof Caller] == null);
  return {
    ...old,
    // Its name explains it beside the parts that are new. With nothing drawn, yours has no need of one.
    ...(old.label === undefined && way === "onto" && link.label ? { label: link.label } : {}),
    ...(added.length ? { props: { ...old.props, caller: { ...caller, ...Object.fromEntries(added) } } } : {}),
  };
}

/** B still hears of it by the connection it had, now from the pattern. How A waited for B no longer matters. */
function lastLink(link: DiagramEdge, old: DiagramEdge): DiagramEdge {
  const { caller: _caller, endpointId, requestRouteId, requestFilter, ...own } = (old.props ?? {}) as EdgeSimProps;
  // Which of B's endpoints it calls, and with what address: a message has neither.
  const address = { endpointId, requestRouteId, requestFilter };
  const same = old.kind === link.kind ? Object.entries(address).filter(([, value]) => value !== undefined) : [];
  const props = { ...link.props, ...own, ...Object.fromEntries(same) };
  return {
    ...link,
    id: old.id,
    ...(old.label === undefined ? {} : { label: old.label }),
    ...(old.targetSide ? { targetSide: old.targetSide } : {}),
    ...(Object.keys(props).length ? { props } : {}),
  };
}

/** What A says about its own connection stays with it when a pattern goes into A → B. */
function firstLink(link: DiagramEdge, old: DiagramEdge): DiagramEdge {
  const { endpointId: _endpoint, caller, ...props } = (old.props ?? {}) as EdgeSimProps;
  const kept: Partial<EdgeSimProps> = {
    ...link.props,
    ...props,
    ...(caller && link.kind === "sync" && old.kind === "sync" ? { caller } : {}),
  };
  if (kept.groupOrigin === "inferred") kept.group = link.to;
  return {
    ...link,
    id: old.id,
    ...(old.label === undefined ? {} : { label: old.label }),
    ...(old.sourceSide ? { sourceSide: old.sourceSide } : {}),
    props: Object.keys(kept).length ? { ...kept } : undefined,
  };
}
