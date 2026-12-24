// How an editor command changes the document: staged cards and lines, the checks before a commit and the repair of
// route tables, the document's version, and an Auto-layout waiting for sizes. Outside React, like HistoryController:
// the editor's commands drive it, and the hook hands it each render's props. What it guarantees is listed in
// docs/design-review/2026-12-24-use-editor-split-4.md and checked in transactions.test.ts.
import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import { fromFlow, type DiagramMeta } from "../canvas/convert";
import {
  isDiagramNode as isDiagram,
  isGroupNode as isGroup,
  type DiagramFlowEdge,
  type FlowNode,
} from "../canvas/types";
import { createResourceValidator } from "../model/resourceValidation";
import { createRoutingValidator, ROUTING_CONTEXT } from "../model/routingValidation";
import { strippedTables } from "../model/routingTopology";
import type { Selection } from "./types";
import type { EditorDeps, EditorState } from "./useEditor";

export function createTransactions(initialDeps: EditorDeps, committed: EditorState, commandsChanged: () => void) {
  let latest = initialDeps;
  let version = { identity: {}, revision: 0 };
  const documentEdited = () => {
    version = { ...version, revision: version.revision + 1 };
  };
  // Document scheduling belongs to the editor. A waiting layout has not edited history yet:
  // Undo cancels it instead of undoing an earlier edit and laying out that restored document.
  let waitingLayout: { cancel?: () => void } | undefined;
  const cancelLayout = () => {
    if (!waitingLayout) return false;
    const waiting = waitingLayout;
    waitingLayout = undefined;
    waiting.cancel?.();
    commandsChanged();
    return true;
  };
  // Stage editor updates in call order: React's node/edge queues may commit independently later.
  let stagedNodes: FlowNode[] | undefined;
  let stagedEdges: DiagramFlowEdge[] | undefined;
  // Read the controlled canvas state: React Flow's store catches up in a passive effect, so it can
  // still hold the previous name/connection when a render ends the batch. Public getters also clone.
  const currentNodes = () => stagedNodes ?? committed.getNodes();
  const currentEdges = () => stagedEdges ?? committed.getEdges();
  const setNodes = (update: Parameters<EditorDeps["setNodes"]>[0], documentEdit = true) => {
    if (documentEdit) {
      cancelLayout();
      documentEdited();
    }
    const current = currentNodes();
    stagedNodes = typeof update === "function" ? update(current) : update;
    latest.setNodes(stagedNodes);
  };
  const setEdges = (update: Parameters<EditorDeps["setEdges"]>[0], documentEdit = true) => {
    if (documentEdit) {
      cancelLayout();
      documentEdited();
    }
    const current = currentEdges();
    stagedEdges = typeof update === "function" ? update(current) : update;
    latest.setEdges(stagedEdges);
  };
  const setMeta: EditorDeps["setMeta"] = (update) => {
    documentEdited();
    // Expose our writes to Live immediately; keep functional updates for React's queued edits.
    latest = { ...latest, meta: typeof update === "function" ? update(latest.meta) : update };
    latest.setMeta(update);
  };
  const deps = (): EditorDeps => ({ ...latest, setNodes, setEdges, setMeta });
  const diagram = () => fromFlow(latest.meta, committed.getNodes(), committed.getEdges());
  /** The diagram with the edits the canvas doesn't have yet. */
  const currentDiagram = () => fromFlow(latest.meta, currentNodes(), currentEdges());

  const setSelected = (sel: Partial<Selection>) => {
    const nodes = new Set(sel.nodeIds ?? []);
    const groups = new Set(sel.groupIds ?? []);
    const edges = new Set(sel.edgeIds ?? []);
    setNodes(
      (ns) =>
        ns.map((n) => {
          const want = isGroup(n) ? groups.has(n.data.groupId) : nodes.has(n.id);
          return !!n.selected === want ? n : { ...n, selected: want };
        }),
      false,
    );
    setEdges(
      (es) => es.map((e) => (!!e.selected === edges.has(e.id) ? e : { ...e, selected: edges.has(e.id) })),
      false,
    );
  };

  const validateResources = createResourceValidator();
  const validateRouting = createRoutingValidator();
  const explainModelRequired = () =>
    notify(t("autoscaling.modelRequired"), {
      action: {
        label: t("autoscaling.upgrade"),
        testId: "toast-model-upgrade",
        run: () => {
          setSelected({});
          latest.openInspector("autoscaling-upgrade-preview");
        },
      },
    });
  /**
   * A route table's target taken away by an edit (a deleted or reconnected connection or service) is refused, never
   * silently widened: the toast says so and offers to remove those targets in the same step (a rule left with nothing
   * goes, an empty Default becomes Reject 404). `retry` re-runs the edit with the repaired tables.
   */
  const explainRouting = (candidate: Parameters<typeof validateRouting>[0], error: string, retry?: () => void) => {
    const stripped = retry ? strippedTables(candidate, ROUTING_CONTEXT) : undefined;
    if (!stripped) {
      notify(error, { kind: "error" });
      return;
    }
    const routers = [...stripped.tables.keys()].map((id) => candidate.nodes.find((n) => n.id === id)?.label || id);
    notify(t("routing.targetsGone", { routers: routers.join(", "), rules: stripped.rules }), {
      kind: "error",
      action: {
        get label() {
          return t("routing.removeTargets");
        },
        // Re-run against the document as it is when clicked (later edits stay), repairing its tables then.
        run: () => retry!(),
        testId: "toast-routing-repair",
      },
    });
  };
  const routingDoc = (nodes: FlowNode[], edges: DiagramFlowEdge[], meta: DiagramMeta) => ({
    ...meta,
    nodes: nodes.filter(isDiagram).map((n) => ({
      id: n.id,
      stencil: n.data.stencil,
      label: n.data.label,
      sublabel: n.data.sublabel,
      props: n.data.props,
      x: 0,
      y: 0,
    })),
    edges: edges.map((e) => ({ id: e.id, from: e.source, to: e.target, ...e.data })),
  });
  const acceptNodes = (nodes: FlowNode[], edges: DiagramFlowEdge[], meta = latest.meta, retry?: () => void) => {
    const candidate = routingDoc(nodes, edges, meta);
    const error = validateResources(candidate);
    const routingError = error ? undefined : validateRouting(candidate);
    if (routingError) {
      explainRouting(candidate, routingError, retry);
      return false;
    }
    if (!error) return true;
    if (error === t("autoscaling.modelRequired")) explainModelRequired();
    else notify(error);
    return false;
  };
  /** One preflight and queued transaction boundary for every insertion, including its edges. */
  const commitNodes = (
    update: (nodes: FlowNode[]) => FlowNode[],
    updateEdges: (edges: DiagramFlowEdge[]) => DiagramFlowEdge[],
    opts?: { merge?: string },
    meta?: DiagramMeta,
    /** The route-table repair: remove the targets this edit takes away, from the document as it is now. */
    repair = false,
  ): boolean => {
    const current = currentNodes();
    let candidate = update(current);
    const edges = updateEdges(currentEdges());
    if (repair) {
      // On the cards and in saved simulations.
      const stripped = strippedTables(routingDoc(candidate, edges, meta ?? latest.meta), ROUTING_CONTEXT);
      const tables = stripped?.tables;
      if (tables)
        candidate = candidate.map((n) =>
          isDiagram(n) && tables.has(n.id)
            ? { ...n, data: { ...n.data, props: { ...n.data.props, routeTable: tables.get(n.id) } } }
            : n,
        );
      if (stripped?.simulations) meta = { ...(meta ?? latest.meta), simulations: stripped.simulations };
    }
    const retry = repair ? undefined : () => void commitNodes(update, updateEdges, opts, meta, true);
    if (!acceptNodes(candidate, edges, meta, retry)) return false;
    // Metadata the insertion needs (request routes it brought) lands in the same step.
    if (meta && meta !== latest.meta) setMeta(meta);
    if (opts) latest.history.hint(opts.merge);
    setNodes(candidate);
    setEdges(edges);
    return true;
  };
  const hint = (merge?: string) => {
    cancelLayout();
    latest.history.hint(merge);
  };
  const commitEdges = (update: (edges: DiagramFlowEdge[]) => DiagramFlowEdge[], merge?: string) => {
    const candidate = update(currentEdges());
    const retry = () =>
      void commitNodes((nodes) => nodes, update, merge === undefined ? undefined : { merge }, undefined, true);
    if (!acceptNodes(currentNodes(), candidate, undefined, retry)) return false;
    latest.history.hint(merge);
    setEdges(candidate);
    return true;
  };
  /** Only planning and saved simulations can break the cards' rules; titles and the rest are never checked. */
  const commitMeta = (patch: Partial<DiagramMeta>, merge?: string) => {
    if (
      ("planning" in patch || "simulations" in patch) &&
      !acceptNodes(currentNodes(), currentEdges(), { ...latest.meta, ...patch })
    )
      return;
    hint(merge);
    setMeta((meta) => ({ ...meta, ...patch }));
  };
  /**
   * Opens the creation transaction of a node about to be added (`new:<id>`): the node, its edge and the name
   * typed in its editor are one undo step, however long the naming takes (useHistory's `begin`).
   */
  const beginCreation = (merge: string) => {
    cancelLayout();
    const h = latest.history;
    if (h.begin) h.begin(merge);
    else h.hint(merge);
  };

  /**
   * Runs `run` once every card has its size, unless the layout is cancelled or the document is no longer the one it
   * was asked for.
   */
  const layoutWhenMeasured = (run: () => void) => {
    cancelLayout();
    const before = JSON.stringify(currentDiagram());
    const waiting: NonNullable<typeof waitingLayout> = {};
    waitingLayout = waiting;
    commandsChanged();
    const ready = () => {
      if (waitingLayout !== waiting) return;
      waitingLayout = undefined;
      commandsChanged();
      // Replacements and gestures can also originate outside EditorApi (reset, drag).
      if (JSON.stringify(diagram()) !== before) return;
      run();
    };
    if (latest.afterMeasured) waiting.cancel = latest.afterMeasured(ready);
    else ready();
  };

  /** A render's props and canvas state: what was staged is in them, or was refused elsewhere, and is dropped. */
  const handover = (next: EditorDeps, state = committed) => {
    if (next.slug !== latest.slug || next.documentId !== latest.documentId)
      version = { identity: {}, revision: version.revision + 1 };
    // History keys include remote room projections and Undo/Redo, but exclude transient live state.
    else if (next.documentKey !== latest.documentKey) documentEdited();
    if (next.slug !== latest.slug) cancelLayout();
    latest = next;
    committed = state;
    stagedNodes = undefined;
    stagedEdges = undefined;
  };

  // The version, props and state are functions, so that no caller can hold on to an old one by destructuring.
  return {
    getDocumentVersion: () => version,
    getDiagram: diagram,
    documentEdited,
    latest: () => latest,
    state: () => committed,
    deps,
    handover,
    currentNodes,
    currentEdges,
    currentDiagram,
    commitNodes,
    commitEdges,
    commitMeta,
    setSelected,
    hint,
    beginCreation,
    explainModelRequired,
    cancelLayout,
    layoutWaiting: () => !!waitingLayout,
    layoutWhenMeasured,
  };
}
