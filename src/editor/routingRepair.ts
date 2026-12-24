// An edit refused because a route table would lose a target: the offer to take the target out of the table too, and
// what accepting it does. Loads with the first such refusal.
import { isDiagramNode as isDiagram, type DiagramFlowEdge, type FlowNode } from "../canvas/types";
import type { DiagramMeta } from "../canvas/convert";
import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import { ROUTING_CONTEXT } from "../model/routingValidation";
import { strippedTables } from "../model/strippedTables";
import { routingDoc } from "./transactions";

type Stripped = NonNullable<ReturnType<typeof strippedTables>>;

/** What to commit instead of the edit run again: its cards with the tables repaired, and the metadata with them. */
export type Repair = (
  nodes: FlowNode[],
  edges: DiagramFlowEdge[],
  nextNodes: FlowNode[],
  nextEdges: DiagramFlowEdge[],
  meta: DiagramMeta,
) => [FlowNode[], DiagramMeta] | undefined;

/** The cards and lines an edit was refused on, and the edit run again with a repair for its first commit. */
export interface RefusedEdit {
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  /** False when its canvas is gone: another diagram is open. */
  rerun: (repair: Repair) => boolean;
}

type Item = FlowNode | DiagramFlowEdge;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What an edit can change about a card or a line, by name. */
const fieldsOf = (x: Item): Record<string, unknown> => ({
  ...(x.data as { props?: object } | undefined)?.props,
  ...x.data,
  props: undefined,
  ...("position" in x ? x.position : { source: x.source, target: x.target }),
});
const everyField = (items: readonly Item[]) => items.map(fieldsOf);

/**
 * Whether an edit first tried on `was` and now turning `now` into `next` would overwrite something changed between
 * the two. A card or line it deletes may have changed, but a line must still join the same two.
 */
const overtaken = (was: readonly Item[], now: readonly Item[], next: readonly Item[]) =>
  now.some((item) => {
    const before = was.find((x) => x.id === item.id);
    const after = next.find((x) => x.id === item.id);
    if (!before) return false;
    const [a, b] = [before, item].map(fieldsOf);
    const c = after ? fieldsOf(after) : { ...b, source: 0, target: 0 };
    return Object.keys({ ...a, ...b }).some((key) => !same(b[key], c[key]) && !same(a[key], b[key]));
  });

/** Which tables lose targets, and how many rules go with them: what the person agreed to. */
const lostIn = (stripped: Stripped) => [...stripped.tables.keys(), stripped.rules].join();

/**
 * What an edit run again commits: tables without the targets `offered` named. Undefined when it would overwrite a
 * later change, or has nothing left to do (its card is gone, or it was done some other way).
 */
const repair = (
  refused: RefusedEdit,
  offered: Stripped,
  ...[nodes, edges, nextNodes, nextEdges, meta]: Parameters<Repair>
): ReturnType<Repair> => {
  if (
    overtaken(refused.nodes, nodes, nextNodes) ||
    overtaken(refused.edges, edges, nextEdges) ||
    same([nodes, edges].map(everyField), [nextNodes, nextEdges].map(everyField))
  )
    return;
  const stripped = strippedTables(routingDoc(nextNodes, nextEdges, meta), ROUTING_CONTEXT);
  // Nothing to take out any more, or not what the person agreed to: that is refused again, with a new offer.
  if (!stripped || lostIn(stripped) !== lostIn(offered)) return [nextNodes, meta];
  const nodesNow = nextNodes.map((n) =>
    isDiagram(n) && stripped.tables.has(n.id)
      ? { ...n, data: { ...n.data, props: { ...n.data.props, routeTable: stripped.tables.get(n.id) } } }
      : n,
  );
  // Saved simulations have tables of their own.
  return [nodesNow, stripped.simulations ? { ...meta, simulations: stripped.simulations } : meta];
};

/**
 * A route table's target taken away by an edit (a deleted or reconnected connection or service) is refused, never
 * silently widened: the toast says so and offers to remove those targets in the same step (a rule left with nothing
 * goes, an empty Default becomes Reject 404). Accepting runs the edit again on what the diagram is by then. False
 * when no table lost a target: the edit was refused for something else.
 */
export function offerRepair(candidate: ReturnType<typeof routingDoc>, refused: RefusedEdit): boolean {
  const offered = strippedTables(candidate, ROUTING_CONTEXT);
  if (!offered) return false;
  const routers = [...offered.tables.keys()].map((id) => candidate.nodes.find((n) => n.id === id)?.label || id);
  notify(t("routing.targetsGone", { routers: routers.join(", "), rules: offered.rules }), {
    kind: "error",
    action: {
      get label() {
        return t("routing.removeTargets");
      },
      run: () => {
        let repaired: ReturnType<Repair>;
        const ran = refused.rerun((...now) => (repaired = repair(refused, offered, ...now)));
        if (ran && !repaired) notify(t("route.editOvertaken"));
      },
      testId: "toast-routing-repair",
    },
  });
  return true;
}
