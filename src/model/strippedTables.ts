// What a route table keeps when an edit takes its targets. Loads with the first edit refused for it.
import {
  routeTargetEdges,
  type RouteAction,
  type RouteTable,
  type RoutingContext,
  type RoutingDocument,
} from "./requestRouting";
import type { DiagramFile } from "./types";

/** A table that loses targets, exactly as it is and as it would be. */
export interface LosingTable {
  router: string;
  before: RouteTable;
  after: RouteTable;
  /** The saved simulation it is in; `at` says which one and, in its timeline, which step. Absent: on the canvas. */
  simulation?: string;
  at?: unknown[];
}

/** A table without the targets `ok` doesn't allow: a rule left with nothing goes, an empty Default becomes 404. */
function strip(table: RouteTable, ok: ReadonlySet<string>): RouteTable | undefined {
  let lost = false;
  const keep = <A extends RouteAction>(action: A): A[] => {
    const targets = action.targets.filter((t) => ok.has(t.edgeId));
    if (targets.length === action.targets.length) return [action];
    lost = true;
    return targets.some((t) => t.weight > 0) ? [{ ...action, targets }] : [];
  };
  const next: RouteTable = { rules: table.rules.flatMap(keep) };
  const [kept] = table.default ? keep(table.default) : [];
  if (kept) next.default = kept;
  return lost ? next : undefined;
}

/**
 * Route tables whose targets an edit took away (a deleted or reconnected connection, a deleted service), on nodes
 * and in saved simulations' setup and timeline: each without those targets. A rule left with nothing to send to
 * is removed, and a Default left empty becomes Reject 404, so nothing is ever widened or sent somewhere else.
 * Undefined when no table lost a target.
 */
export function strippedTables(
  d: RoutingDocument,
  context: RoutingContext,
): { losing: LosingTable[]; simulations?: DiagramFile["simulations"] } | undefined {
  const allowed = routeTargetEdges(d, context.roleOf, context.isDlq);
  const losing: LosingTable[] = [];
  /** `props` with its table repaired, or itself. */
  const fix = <P extends Record<string, unknown> | undefined>(
    router: string,
    props: P,
    saved?: Partial<LosingTable>,
  ): P => {
    const before = props?.routeTable as RouteTable | undefined;
    if (!before || !Array.isArray(before.rules)) return props;
    const after = strip(before, allowed.get(router) ?? new Set<string>());
    if (!after) return props;
    losing.push({ router, before, after, ...saved });
    return { ...props, routeTable: after };
  };
  for (const node of d.nodes) fix(node.id, node.props);
  const onCanvas = losing.length;
  const simulations = d.simulations?.map((sim, i) => {
    const simulation = sim.title || sim.id;
    const next = { ...sim };
    if (sim.setup?.props) {
      const props = Object.entries(sim.setup.props).map(
        ([node, patch]) => [node, fix(node, patch, { simulation, at: [i, sim.id] })] as const,
      );
      next.setup = { ...sim.setup, props: Object.fromEntries(props) };
    }
    if (sim.timeline)
      next.timeline = sim.timeline.map((step, n) => {
        const { action } = step;
        if (action.do !== "props") return step;
        const props = fix(action.node, action.props, { simulation, at: [i, sim.id, n, step] });
        return { ...step, action: { ...action, props } };
      });
    return next;
  });
  if (!losing.length) return undefined;
  return losing.length > onCanvas ? { losing, simulations } : { losing };
}
