// How a pattern joins what's there: which components can take the place of its made-up ones, and what becomes of their
// connections. The canvas (./place.ts), the words that say it beforehand (./hint.ts) and agents' edits (src/ai/ops.ts)
// share it.

import { uniqueId } from "../editor/ids";
import { isDlqEdge } from "../model/brokerRoutes";
import { cacheCapable } from "../model/caching";
import { connectionDefaults } from "../model/connectionDefaults";
import type { RouteTable } from "../model/requestRouting";
import type { DiagramEdge, DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import type { EdgeSimProps } from "../sim/types";
import { inferRelation } from "../stencils/relations";
import { stencilRole } from "../stencils/roles";
import { PATTERNS, patternDiagram, type PatternId, type PatternLink, type PatternShape } from "./catalog";

type End = Pick<DiagramNode, "id" | "stencil"> & Partial<Pick<DiagramNode, "label" | "sublabel">>;
/** What of yours it joins: one component or, when it goes on a connection, the two at its ends. */
export interface Ends {
  start: End;
  end?: End;
  edge?: DiagramEdge;
  /** A route table of the first one names the connection (`isRouted`), so what leaves it keeps the id. */
  routed?: boolean;
}

/** Whether a route table of this component, on the canvas or in a saved simulation, sends to this connection. */
export function isRouted(
  router: Pick<DiagramNode, "id" | "props">,
  edgeId: string,
  simulations: DiagramFile["simulations"],
): boolean {
  const patches = (simulations ?? []).flatMap((sim) => [
    sim.setup?.props?.[router.id],
    ...(sim.timeline ?? []).map(({ action }) =>
      action.do === "props" && action.node === router.id ? action.props : undefined,
    ),
  ]);
  return [router.props, ...patches].some((props) => {
    const table = props?.routeTable as RouteTable | undefined;
    const actions = [...(table?.rules ?? []), ...(table?.default ? [table.default] : [])];
    return actions.some((action) => action.targets.some((target) => target.edgeId === edgeId));
  });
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
/** Only a flow between two components carries what a pattern handles, and what a broker gives up on isn't one. */
const isFlow = (e: DiagramEdge, start: End, { stencil, label = "", sublabel }: End) =>
  (e.relation ?? "flow") === "flow" &&
  !e.props?.deny &&
  !isDlqEdge(e, stencilRole(start.stencil), { label, sublabel }, stencilRole(stencil));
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
  // What a cache is told can be looked up again, and what follows a miss is a call: neither is an event.
  if (!own)
    return isCache(end.stencil) || callerOf(edge).onMiss != null
      ? undefined
      : { way: "into", as, without, link: into[0][0] };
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
  if (edge && (!end || end.id === start.id || !isFlow(edge, start, end))) return undefined;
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
  const [link, { to, kind }] = linksFrom(shape, starter)[0];
  if (!flows(start.stencil, shape.parts[to].stencil)) return undefined;
  if (!edge) return { way: "after", as: { [starter]: start.id }, without: [] };
  if (!ender || !canEnd(shape, end!.stencil)) return undefined;
  // Nobody waits for a message, so it has no use for a breaker or a cache, whoever sends it.
  const calls = linksInto(shape, ender).every(([, l]) => l.kind === "sync");
  if (host && calls && edge.kind === "async" && !isBroker(start.stencil)) return undefined;
  // A call that only follows a miss has to stay a call, and the lookup before it one into a cache.
  if ((callerOf(edge).onMiss != null && kind !== "sync") || (edge.kind === "sync" && isCache(end!.stencil)))
    return undefined;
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
  const { as, without, way } = join;
  const gone = new Set([...Object.keys(as), ...without].map((part) => parts.get(part)));
  const old = ends.edge;
  const stencils = new Map(nodes.map((n) => [n.id, n.stencil]));
  // In the catalogue's order, as the fresh ones are.
  const links = new Map<string, DiagramEdge>();
  Object.entries(shape.links).forEach(([name, { from, to }]: [string, PatternLink], i) => {
    if (without.includes(from) || without.includes(to)) return;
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
    links.set(name, link);
  });
  const own = join.link && links.get(join.link);
  if (old && own) {
    if (way === "into") {
      const share = links.get(shape.host?.share ?? "");
      handOver([...links.values()], old, own, {
        ...{ end: ends.end!.id, share, routed: ends.routed },
        stencil: (of) => stencils.get(of),
      });
    } else links.set(join.link!, kept(own, old, way));
  }
  return { nodes: nodes.filter((n) => !gone.has(n.id)), edges: [...links.values()] };
}

/**
 * A → B is cut in two, with the pattern in between, and nothing you said about it is lost: each setting goes to the
 * connection where it still means the same. What A does when it sends stays with A. What B is asked, and how it takes
 * it, goes to who comes before B now; so does how to wait for B, when A no longer does. What has no meaning any more
 * stays on the one with your label, as it does when a request is made a message. That one keeps the id too, unless A's
 * route table sends to it: then it's A's own that does. Only the drawn route goes.
 */
function handOver(
  links: DiagramEdge[],
  old: DiagramEdge,
  own: DiagramEdge,
  {
    end,
    share: shared,
    routed,
    stencil,
  }: { end: string; share?: DiagramEdge; routed?: boolean; stencil: (id: string) => string | undefined },
) {
  const start = old.from;
  const { caller, group, groupOrigin, priority, endpointId, requestRouteId, share, ...rest } = (old.props ??
    {}) as EdgeSimProps;
  const intoB = links.filter((e) => e.to === end);
  const callsB = intoB.filter((e) => e.kind === "sync");
  const put = (to: readonly DiagramEdge[], said: EdgeSimProps) => {
    const set = Object.entries(said).filter(([, value]) => value !== undefined);
    if (set.length) for (const e of to.length ? to : [own]) e.props = { ...e.props, ...Object.fromEntries(set) };
  };
  put([own], rest);
  put(intoB, { priority, endpointId });
  // A gateway passes on the address a request came with; a service gives its calls one.
  put(
    callsB.filter((e) => stencilRole(stencil(e.from) ?? "") === "processor"),
    { requestRouteId },
  );
  put(shared ? [shared] : [], { share });
  if (caller)
    for (const e of own.from === start && own.kind === "sync" ? [own] : callsB.length ? callsB : [own])
      put([e], { caller: { ...callerOf(e), ...caller } });
  if (group !== undefined) {
    // An inferred name is the consumer's; your own stays.
    const { groupOrigin: _inferred, ...props } = own.props ?? {};
    own.props = groupOrigin === "inferred" ? { ...props, group: own.to, groupOrigin } : { ...props, group };
  }

  const named = routed ? links.find((e) => e.from === start) : undefined;
  (named ?? own).id = old.id;
  if (old.label !== undefined) own.label = old.label;
  if (old.relation) own.relation = old.relation;
  if (old.relationOrigin) own.relationOrigin = old.relationOrigin;
  if (old.sourceSide) for (const e of links) if (e.from === start) e.sourceSide = old.sourceSide;
  if (old.targetSide) for (const e of intoB) e.targetSide = old.targetSide;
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
