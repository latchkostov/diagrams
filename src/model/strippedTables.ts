// What a route table keeps when an edit takes its targets. Loads with the first edit refused for it.
import {
  routeTargetEdges,
  type RouteAction,
  type RouteTable,
  type RoutingContext,
  type RoutingDocument,
} from "./requestRouting";
import type { DiagramFile } from "./types";

/** A target taken out of a route table. Without `edge`: the rule, or without `rule` the Default, left with none. */
export interface LostTarget {
  router: string;
  /** In this saved simulation's setup, or in this step of its timeline; else on the canvas. */
  simulation?: string;
  step?: number;
  rule?: string;
  edge?: string;
}

/** A table without the targets `ok` doesn't allow: a rule left with nothing goes, an empty Default becomes 404. */
function strip(table: RouteTable, ok: ReadonlySet<string>) {
  const lost: Pick<LostTarget, "rule" | "edge">[] = [];
  const keep = <A extends RouteAction>(action: A, rule?: string): A[] => {
    const targets = action.targets.filter((t) => ok.has(t.edgeId));
    for (const { edgeId } of action.targets) if (!ok.has(edgeId)) lost.push({ rule, edge: edgeId });
    if (targets.some((t) => t.weight > 0)) return [{ ...action, targets }];
    lost.push({ rule });
    return [];
  };
  const next: RouteTable = { rules: table.rules.flatMap((rule) => keep(rule, rule.id)) };
  const [kept] = table.default ? keep(table.default) : [];
  if (kept) next.default = kept;
  return { table: next, lost };
}

/**
 * Route tables whose targets an edit took away (a deleted or reconnected connection, a deleted service), on nodes
 * and in saved simulations' setup and timeline: each without those targets. A rule left with nothing to send to
 * is removed, and a Default left empty becomes Reject 404, so nothing is ever widened or sent somewhere else.
 * `lost` names each of those targets, rules and Defaults. Undefined when no table lost a target.
 */
export function strippedTables(
  d: RoutingDocument,
  context: RoutingContext,
): { tables: Map<string, RouteTable>; simulations?: DiagramFile["simulations"]; lost: LostTarget[] } | undefined {
  const allowed = routeTargetEdges(d, context.roleOf, context.isDlq);
  const tables = new Map<string, RouteTable>();
  const lost: LostTarget[] = [];
  const fix = (router: string, table: unknown, simulation?: string, step?: number): RouteTable | undefined => {
    const t = table as RouteTable | undefined;
    if (!t || !Array.isArray(t.rules)) return undefined;
    const result = strip(t, allowed.get(router) ?? new Set<string>());
    if (!result.lost.some((x) => x.edge !== undefined)) return undefined;
    lost.push(...result.lost.map((x) => ({ router, simulation, step, ...x })));
    return result.table;
  };
  for (const node of d.nodes) {
    const table = fix(node.id, node.props?.routeTable);
    if (table) tables.set(node.id, table);
  }
  let changed = false;
  const simulations = d.simulations?.map((sim) => {
    const setup = Object.entries(sim.setup?.props ?? {}).map(([node, patch]) => {
      const table = fix(node, patch.routeTable, sim.id);
      if (!table) return [node, patch] as const;
      changed = true;
      return [node, { ...patch, routeTable: table }] as const;
    });
    const timeline = (sim.timeline ?? []).map((step, i) => {
      if (step.action.do !== "props") return step;
      const table = fix(step.action.node, step.action.props.routeTable, sim.id, i);
      if (!table) return step;
      changed = true;
      return { ...step, action: { ...step.action, props: { ...step.action.props, routeTable: table } } };
    });
    return {
      ...sim,
      ...(sim.setup
        ? { setup: { ...sim.setup, ...(sim.setup.props ? { props: Object.fromEntries(setup) } : {}) } }
        : {}),
      ...(sim.timeline ? { timeline } : {}),
    };
  });
  if (!tables.size && !changed) return undefined;
  return { tables, ...(changed ? { simulations } : {}), lost };
}
