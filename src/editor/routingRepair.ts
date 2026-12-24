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

/**
 * Whether an edit first tried on `was` and now turning `now` into `next` would undo something done between the two.
 * What it deletes must be exactly as it was. What it changes may differ, but not in the same field. Something new
 * may be neither deleted nor taken out of its boundary.
 */
const overtaken = (was: readonly Item[], now: readonly Item[], next: readonly Item[]) =>
  now.some((item) => {
    const [a, b, c] = [find(was, item.id), item, find(next, item.id)].map((x) => x && fieldsOf(x));
    if (!a) return !c || !same(b!.group, c.group);
    return Object.keys({ ...a, ...b }).some((key) => !same(a[key], b![key]) && !(c && same(b![key], c[key])));
  });

/**
 * What an edit run again commits, with the tables of `offered` repaired. Undefined when it would overwrite a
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
  // Nothing to take out any more, or not just from the tables the offer was made from: refused again, with a new offer.
  if (!stripped?.losing.every((x) => offered.losing.some((y) => same(x, y)))) return [nextNodes, meta];
  const onCanvas = new Map(stripped.losing.flatMap((x) => (x.at ? [] : [[x.router, x.after]])));
  const nodesNow = nextNodes.map((n) =>
    isDiagram(n) && onCanvas.has(n.id)
      ? { ...n, data: { ...n.data, props: { ...n.data.props, routeTable: onCanvas.get(n.id) } } }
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
  const names = offered.losing.map(({ router, simulation }) => {
    const name = find(candidate.nodes, router)?.label || router;
    return simulation ? `${name} (${simulation})` : name;
  });
  const rules = offered.losing.reduce((sum, { before, after }) => sum + before.rules.length - after.rules.length, 0);
  const text = [t("routing.targetsGone", { routers: [...new Set(names)].join(", "), rules })];
  if (offered.losing.some(({ before, after }) => before.default && !after.default))
    text.push(t("route.defaultEmptied"));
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
