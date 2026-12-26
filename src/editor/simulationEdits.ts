import type { BudgetEditor, BudgetTarget } from "../live/LatencyBudgetDialog";
import { withCatalogs } from "../i18n/surfaces";
import { withCacheRules } from "../model/cacheEdits";
import { withRouteTable } from "../model/routingTopology";
import type { ActionContext } from "./actions";
import { routingIntent } from "./routingIntent";

// What the Simulation rows of the menus do, downloaded when one is chosen (./loadSimulationEdits.ts).

export function addRoutes({ editor, nodeId }: ActionContext): void {
  if (!editor.getNode(nodeId!)) return;
  // The same first table as the inspector's button; the inspector opens on its Default row.
  routingIntent.set(nodeId!, "default");
  editor.applyDiagram(withRouteTable(editor.getDiagram(), nodeId!));
  editor.select({ nodeIds: [nodeId!] });
  editor.openInspector();
}

export function addCacheRules({ editor, nodeId }: ActionContext): void {
  if (!editor.getNode(nodeId!)) return;
  editor.applyDiagram(withCacheRules(editor.getDiagram(), nodeId!));
  editor.select({ nodeIds: [nodeId!] });
  editor.openInspector("cache-add-rule");
}

/** Opens "p95 must stay under … ms" for a component, or for the one a connection leads to. */
export const setLatencyBudget = (editor: BudgetEditor, target: BudgetTarget) =>
  withCatalogs(["simulation"], import("../live/latencyBudgetDialogRoot")).then((m) =>
    m.showLatencyBudget(editor, target),
  );
