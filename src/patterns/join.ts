// How a pattern joins what's there: which components can take the place of its made-up ends, and what becomes of its
// connections. The canvas (./place.ts) and agents' edits (src/ai/ops.ts) share it.

import { uniqueId } from "../editor/ids";
import { connectionDefaults } from "../model/connectionDefaults";
import type { DiagramEdge, DiagramNode, PlanningModel } from "../model/types";
import type { EdgeSimProps } from "../sim/types";
import { inferRelation } from "../stencils/relations";
import { stencilRole } from "../stencils/roles";
import { PATTERNS, patternDiagram, type PatternId, type PatternShape } from "./catalog";

/** Yours in place of the pattern's ends: the one before it and, when it goes into a connection, the one after it. */
export interface Ends {
  start: Pick<DiagramNode, "id" | "stencil">;
  end?: Pick<DiagramNode, "id" | "stencil">;
  edge?: DiagramEdge;
}

const isBroker = (stencil: string) => ["queue", "topic", "stream"].includes(stencilRole(stencil));
/** Only a flow between two components carries what a pattern handles. */
const isFlow = (e: DiagramEdge) => (e.relation ?? "flow") === "flow" && !e.props?.dlq && !e.props?.deny;
const linkInto = (shape: PatternShape, part: string) => Object.entries(shape.links).filter(([, l]) => l.to === part);
const entryLink = (shape: PatternShape) => Object.entries(shape.links).find(([, l]) => l.from === shape.starter)!;

/** Whether a flow can go from this component into the pattern. */
const canStart = (shape: PatternShape, stencil: string) =>
  inferRelation(stencil, shape.parts[entryLink(shape)[1].to].stencil) === "flow";
/** Whether every connection the pattern has into its made-up destination can go into this component. */
const canEnd = (shape: PatternShape, stencil: string) =>
  linkInto(shape, shape.ender!).every(
    ([, l]) =>
      inferRelation(shape.parts[l.from].stencil, stencil) === "flow" && (l.kind === "async" || !isBroker(stencil)),
  );

/** Whether these can take the place of the pattern's ends. */
export const canJoin = (id: PatternId, { start, end, edge }: Ends) => {
  const shape: PatternShape = PATTERNS[id];
  if (!canStart(shape, start.stencil)) return false;
  return !edge || (!!end && end.id !== start.id && !!shape.ender && isFlow(edge) && canEnd(shape, end.stencil));
};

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

/** Its cards and connections once yours take the ends' places. The connection it goes into keeps its id. */
export function joined(
  id: PatternId,
  { nodes, edges, parts }: ReturnType<typeof freshPattern>,
  ends: Ends | undefined,
  planning: PlanningModel | undefined,
) {
  if (!ends) return { nodes, edges };
  const shape: PatternShape = PATTERNS[id];
  const start = parts.get(shape.starter);
  const end = ends.end && parts.get(shape.ender!);
  const stencils = new Map(nodes.map((n) => [n.id, n.stencil]));
  return {
    nodes: nodes.filter((n) => n.id !== start && n.id !== end),
    edges: edges.map((e): DiagramEdge => {
      if (e.from === start) {
        const kind = isBroker(ends.start.stencil) ? "async" : e.kind;
        const link = {
          ...e,
          from: ends.start.id,
          ...connectionDefaults(ends.start, { id: e.to, stencil: stencils.get(e.to) }, planning, { ...e, kind }),
        };
        return ends.edge ? firstLink(link, ends.edge) : link;
      }
      if (!end || e.to !== end) return e;
      const side = ends.edge?.targetSide;
      return { ...e, to: ends.end!.id, ...(side ? { targetSide: side } : {}) };
    }),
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
