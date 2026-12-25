import type { Dispatch, SetStateAction } from "react";
import type { EditorApi, SummaryCommand } from "../../editor/types";
import { notify } from "../../interop/ui/toast";
import { t } from "../../i18n";
import type { CameraController } from "../camera";
import type { FocusApi } from "../interaction";
import { GROUP_PREFIX, isGroupNode, type DiagramFlowEdge, type FlowNode, type SummaryCardNode } from "../types";
import { filled } from "./members";
import { collapseAll, createProjection, type Summary } from "./project";
import type { SummaryState } from "./useSummary";

/** What the canvas lends the summary's commands. Read-only canvases have no document commands. */
export interface SummaryHost {
  editor: Pick<EditorApi, "select" | "getSelection">;
  controller: CameraController;
  interaction: FocusApi;
  announce(text: string): void;
}

export interface SummaryNow {
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  ids: ReadonlySet<string>;
  summary?: Summary;
  setState: Dispatch<SetStateAction<SummaryState>>;
  direction: "LR" | "TB";
  host?: SummaryHost;
}

const nameOf = (nodes: readonly FlowNode[], id: string) =>
  nodes.filter(isGroupNode).find((n) => n.data.groupId === id)?.data.label || t("chrome.untitledBoundary");

/**
 * Opens whatever hides these (the document's ids: things, `group:` for boundaries, connections), and `groups`. Only
 * that: the selection and the keyboard are the caller's. The outermost card's place stays put. False when all shows.
 */
export function openAround(
  ids: readonly string[],
  groups: readonly string[],
  { edges, summary, ids: closed, setState }: SummaryNow,
): boolean {
  const hiding = new Set(groups);
  if (summary) {
    const ends = new Map(edges.map((e) => [e.id, [e.source, e.target]]));
    for (const id of ids)
      if (summary.drawnAs.get(id) !== id)
        for (const g of (ends.get(id) ?? [id]).flatMap(summary.hiddenBy)) hiding.add(g);
  }
  if (![...hiding].some((g) => closed.has(g))) return false;
  const card = summary?.nodes.find((n) => [...hiding].some((g) => summary.cards.has(g) && n.id === GROUP_PREFIX + g));
  setState({
    ids: new Set([...closed].filter((id) => !hiding.has(id))),
    anchor: card && { id: card.id, ...card.position },
  });
  return true;
}

/** What's selected inside a card becomes the card. Connections in one line have nothing of their own to select. */
export function selectCards(editor: SummaryHost["editor"], drawn: Summary, edges: readonly DiagramFlowEdge[]) {
  const sel = editor.getSelection();
  const gone = new Set(sel.edgeIds.filter((e) => drawn.drawnAs.get(e) !== e));
  const inside = edges.filter((e) => gone.has(e.id) && !drawn.drawnAs.has(e.id)).map((e) => e.source);
  const picked = [...sel.nodeIds, ...sel.groupIds.map((g) => GROUP_PREFIX + g), ...inside];
  const into = picked.flatMap((n) => drawn.cardOf.get(n) ?? []);
  if (!into.length && !gone.size) return;
  editor.select({
    nodeIds: sel.nodeIds.filter((n) => !drawn.cardOf.has(n)),
    groupIds: [...new Set([...sel.groupIds.filter((g) => !drawn.cardOf.has(GROUP_PREFIX + g)), ...into])],
    edgeIds: sel.edgeIds.filter((e) => !gone.has(e)),
  });
}

/** Collapses or expands. The selection follows into a card that just closed over it. */
export function runSummary(command: SummaryCommand | "show", groups: readonly string[], now: SummaryNow) {
  const { nodes, edges, summary, host } = now;
  if (command === "show") {
    const ids = new Set(groups.filter((id) => filled(nodes).has(id)));
    const changed = [...new Set([...ids, ...now.ids])].filter((id) => ids.has(id) !== now.ids.has(id));
    if (!changed.length) return;
    const next = createProjection()(nodes, edges, ids, now.direction);
    if (host && next) selectCards(host.editor, next, edges);
    // One stays where it is. Several close up the whole picture, which is then what there is to see.
    const at = changed.length === 1 && (summary?.nodes ?? nodes).find((n) => n.id === GROUP_PREFIX + changed[0]);
    now.setState({ ids, anchor: at && next ? { id: at.id, ...at.position } : undefined });
    if (changed.length > 1) host?.controller.dispatch({ type: "fit", reason: "command" });
    return;
  }
  // Nothing in it: nothing to sum up.
  if (command === "collapse" && !groups.some((id) => filled(nodes).has(id))) return;
  const ids = new Set(command === "expand-all" ? [] : now.ids);
  if (command === "collapse-all") {
    const all = collapseAll(nodes);
    if (!all.length) return void notify(t("canvas.collapseNeedsBoundaries"), { kind: "info", duration: 8000 });
    for (const g of all) ids.add(g);
  } else
    for (const id of groups) {
      if (command === "collapse") ids.add(id);
      else ids.delete(id);
    }
  const [id] = groups;
  const flowId = groups.length === 1 ? GROUP_PREFIX + id : undefined;
  const at = (summary?.nodes ?? nodes).find((n) => n.id === flowId)?.position;
  const next = createProjection()(nodes, edges, ids, now.direction);
  if (host && next) {
    selectCards(host.editor, next, edges);
  }
  now.setState({ ids: next ? ids : new Set(), anchor: flowId && at && next ? { id: flowId, ...at } : undefined });
  if (!host) return;
  const { controller, interaction, announce } = host;
  if (flowId) {
    const name = nameOf(nodes, id);
    const shown = next?.nodes.find((n) => n.id === flowId) as unknown as SummaryCardNode | undefined;
    announce(
      command === "collapse"
        ? t("canvas.boundaryCollapsed", { name, count: shown?.data.count ?? 0 })
        : t("canvas.boundaryExpanded", { name }),
    );
    interaction.dispatch({
      type: "selection.changed",
      cause: "palette",
      target: { kind: "node", id: flowId },
      placed: false,
    });
    reveal(controller, [flowId]);
  } else if (!groups.length) {
    announce(next ? t("canvas.collapsedTo", { count: next.cards.size }) : t("canvas.expandedAll"));
    controller.dispatch({ type: "fit", reason: "command" });
  }
}

/** Brings what was just opened into view, moving no further than it must. */
export const reveal = (controller: CameraController, ids: string[]) =>
  void controller.whenSelectionMeasured(() =>
    controller.dispatch({ type: "reveal.requested", cause: "palette", scope: { kind: "nodes", ids } }),
  );
