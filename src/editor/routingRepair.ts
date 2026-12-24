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
/** The same, in whatever order their fields are: a peer's copy can have another. */
const same = (a: unknown, b: unknown) => sorted(a) === sorted(b);
const sorted = (x: unknown) =>
  JSON.stringify(x, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/** What an edit can change about a card or a line, by name. A setting can have the name of a field. */
const fieldsOf = (x: Item): Record<string, unknown> => ({
  ...x.data,
  props: undefined,
  ...Object.fromEntries(
    Object.entries((x.data as { props?: object } | undefined)?.props ?? {}).map(([key, v]) => [`props.${key}`, v]),
  ),
  ...("position" in x ? { ...x.position, width: x.width, height: x.height } : { source: x.source, target: x.target }),
});
const everyField = (items: readonly Item[]) => items.map(fieldsOf);

const find = <T extends { id: string }>(items: readonly T[], id: string) => items.find((x) => x.id === id);
/** What makes a deleted card or line another one: the rest may have changed. */
const IDENTITY = { stencil: 0, source: 0, target: 0 };

/**
 * Whether an edit first tried on `was` and now turning `now` into `next` would overwrite something changed between
 * the two. A card or line it deletes may have changed, but must be the same card, or still join the same two.
 */
const overtaken = (was: readonly Item[], now: readonly Item[], next: readonly Item[]) =>
  now.some((item) => {
    const before = find(was, item.id);
    const after = find(next, item.id);
    if (!before) return false;
    const [a, b] = [before, item].map(fieldsOf);
    const c = after ? fieldsOf(after) : { ...b, ...IDENTITY };
    return Object.keys({ ...a, ...b }).some((key) => !same(b[key], c[key]) && !same(a[key], b[key]));
  });

/** Whether the edit would delete a new card that has a deleted one's id by now: none of the lines it had is left. */
const reused = ({ edges }: RefusedEdit, now: FlowNode[], lines: DiagramFlowEdge[], next: FlowNode[]) =>
  now.some(({ id }) => {
    if (find(next, id)) return false;
    const had = edges.filter((e) => e.source === id || e.target === id);
    return !!had.length && !had.some((e) => find(lines, e.id));
  });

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
    reused(refused, nodes, edges, nextNodes) ||
    same([nodes, edges].map(everyField), [nextNodes, nextEdges].map(everyField))
  )
    return;
  const stripped = strippedTables(routingDoc(nextNodes, nextEdges, meta), ROUTING_CONTEXT);
  // Nothing to take out any more, or something the offer didn't name: that is refused again, with a new offer.
  if (!stripped?.lost.every((x) => offered.lost.some((y) => same(x, y)))) return [nextNodes, meta];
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
  const routers = new Map(
    offered.lost.map(({ router, simulation }) => {
      const name = find(candidate.nodes, router)?.label || router;
      const saved = simulation !== undefined && find(candidate.simulations ?? [], simulation);
      return [JSON.stringify([router, simulation]), saved ? `${name} (${saved.title || saved.id})` : name];
    }),
  );
  const emptied = offered.lost.filter((x) => x.edge === undefined);
  const rules = emptied.filter((x) => x.rule !== undefined).length;
  const text = [t("routing.targetsGone", { routers: [...routers.values()].join(", "), rules })];
  if (emptied.length > rules) text.push(t("route.defaultEmptied"));
  let used = false;
  notify(text.join(" "), {
    kind: "error",
    action: {
      get label() {
        return t("routing.removeTargets");
      },
      run: () => {
        // A second click would add a second copy.
        if (used) return;
        used = true;
        let repaired: ReturnType<Repair>;
        const ran = refused.rerun((...now) => (repaired = repair(refused, offered, ...now)));
        if (ran && !repaired) notify(t("route.editOvertaken"));
      },
      testId: "toast-routing-repair",
    },
  });
  return true;
}
