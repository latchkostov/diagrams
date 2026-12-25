// How an editor command changes the document: staged cards and lines, the checks before a commit and the repair of
// route tables, the document's version, and an Auto-layout waiting for its code or for sizes. Outside React, like HistoryController:
// the editor's commands drive it, and the hook hands it each render's props. What it guarantees is listed in
// docs/design-review/2026-12-24-use-editor-split-4.md and checked in transactions.test.ts.
import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import { retryOffer } from "../lib/lazyLoad";
import { fromFlow, type DiagramMeta } from "../canvas/convert";
import {
  isDiagramNode as isDiagram,
  isGroupNode as isGroup,
  type DiagramFlowEdge,
  type FlowNode,
} from "../canvas/types";
import { createResourceValidator } from "../model/resourceValidation";
import { createRoutingValidator } from "../model/routingValidation";
import { layoutCode, loadLayoutCode, type LayoutCode } from "./layoutCode";
import type { RefusedEdit, Repair } from "./routingRepair";
import type { Selection } from "./types";
import type { EditorDeps, EditorState } from "./useEditor";

/** The cards and lines as the route-table rules read them. */
export const routingDoc = (nodes: FlowNode[], edges: DiagramFlowEdge[], meta: DiagramMeta) => ({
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

export function createTransactions(initialDeps: EditorDeps, committed: EditorState, commandsChanged: () => void) {
  let latest = initialDeps;
  let version = { identity: {}, revision: 0 };
  const documentEdited = () => {
    for (const command of running) command.edited = true;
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
  /** Retry for a layout whose code couldn't be downloaded. */
  const layoutRetry = retryOffer();
  /** Editing is over (Live, presenting, read-only, or the canvas is gone): no layout runs after it. */
  const stopEditing = () => {
    cancelLayout();
    layoutRetry.withdraw();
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
   * The commands running now, each inside the one before. When a refusal's repair is accepted, the outermost one runs
   * again (`again`, if running it twice isn't the same), unless it had changed the document: that would do it twice.
   */
  let running: { again: () => unknown; edited?: boolean }[] = [];
  const command = <T>(run: () => T, again: () => unknown = run): T => {
    const outer = running;
    running = [...outer, { again }];
    try {
      return run();
    } finally {
      running = outer;
    }
  };
  /** The repair the person accepted, for the first commit of the command that runs again; false: overtaken, no more. */
  let accepted: Repair | false | undefined;
  /**
   * The canvas is gone: another diagram is open, which a refused edit was never about. The version's identity can't
   * say so, since the first edit of an example makes it a copy, with the same canvas and history.
   */
  let closed = false;
  const close = () => {
    closed = true;
  };
  let lastRefused: object | undefined;
  const acceptNodes = (nodes: FlowNode[], edges: DiagramFlowEdge[], meta = latest.meta, refused?: RefusedEdit) => {
    const candidate = routingDoc(nodes, edges, meta);
    const error = validateResources(candidate);
    const routingError = error ? undefined : validateRouting(candidate);
    if (error ?? routingError) lastRefused = candidate;
    if (routingError) {
      const refuse = () => notify(routingError, { kind: "error" });
      // The offer to repair the tables loads with the first of these refusals. By then the canvas can be gone, or
      // another edit refused, which is what a message should be about.
      const late = () => closed || lastRefused !== candidate;
      if (refused)
        import("./routingRepair")
          .then((m) => late() || m.offerRepair(candidate, refused) || refuse())
          .catch(() => late() || refuse());
      else refuse();
      return false;
    }
    if (!error) return true;
    if (error === t("autoscaling.modelRequired")) explainModelRequired();
    else notify(error);
    return false;
  };
  /**
   * One preflight and queued transaction boundary for every change of cards or lines. `step` names its history step,
   * or opens it (`creates`: a new card's step stays open for its name), and only once the change is accepted.
   */
  const commitNodes = (
    update: (nodes: FlowNode[]) => FlowNode[],
    updateEdges: (edges: DiagramFlowEdge[]) => DiagramFlowEdge[],
    step?: { merge?: string; creates?: boolean },
    meta?: DiagramMeta,
  ): boolean => {
    const agreed = accepted;
    if (agreed === false) return false;
    accepted = undefined;
    const nodes = currentNodes();
    const lines = currentEdges();
    let candidate = update(nodes);
    const edges = updateEdges(lines);
    if (agreed) {
      const repaired = agreed(nodes, lines, candidate, edges, meta ?? latest.meta);
      if (!repaired) return (accepted = false);
      [candidate, meta] = repaired;
    }
    const commands = [...running, { again: () => commitNodes(update, updateEdges, step), edited: false }];
    const rerun = (repair: Repair) => {
      if (closed) return false;
      accepted = repair;
      try {
        command(commands.find((c) => !c.edited)!.again);
        return true;
      } finally {
        accepted = undefined;
      }
    };
    if (!acceptNodes(candidate, edges, meta, { nodes, edges: lines, rerun })) return false;
    // Metadata the insertion needs (request routes it brought) lands in the same step.
    if (meta && meta !== latest.meta) setMeta(meta);
    const h = latest.history;
    if (step?.creates && h.begin) h.begin(step.merge!);
    // An accepted repair is a step of its own, whatever was typed just before it.
    else if (step || agreed) h.hint(agreed ? `repair:${version.revision}` : step!.merge);
    if (candidate !== nodes) setNodes(candidate);
    setEdges(edges);
    return true;
  };
  const hint = (merge?: string) => {
    cancelLayout();
    latest.history.hint(merge);
  };
  const commitEdges = (update: (edges: DiagramFlowEdge[]) => DiagramFlowEdge[], merge?: string) =>
    commitNodes((nodes) => nodes, update, { merge });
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
   * Runs `run` once its code is here and every card has its size, unless the layout is cancelled or the document is no
   * longer the one it was asked for.
   */
  const layoutWhenMeasured = (run: (code: LayoutCode) => void) => {
    cancelLayout();
    layoutRetry.withdraw();
    const before = JSON.stringify(currentDiagram());
    const waiting: NonNullable<typeof waitingLayout> = {};
    waitingLayout = waiting;
    commandsChanged();
    const measure = (code: LayoutCode) => {
      const ready = () => {
        if (waitingLayout !== waiting) return;
        waitingLayout = undefined;
        commandsChanged();
        // Replacements and gestures can also originate outside EditorApi (reset, drag).
        if (JSON.stringify(diagram()) !== before) return;
        run(code);
      };
      if (latest.afterMeasured) waiting.cancel = latest.afterMeasured(ready);
      else ready();
    };
    const code = layoutCode();
    if (code) return measure(code);
    loadLayoutCode().then(
      (loaded) => {
        if (waitingLayout === waiting && !closed) measure(loaded);
      },
      () => {
        if (waitingLayout !== waiting) return;
        cancelLayout();
        // Retry lays out what is on this canvas then.
        if (!closed) layoutRetry.make(() => layoutWhenMeasured(run));
      },
    );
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
    closed = false;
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
    close,
    currentNodes,
    currentEdges,
    currentDiagram,
    commitNodes,
    commitEdges,
    commitMeta,
    setSelected,
    hint,
    command,
    explainModelRequired,
    cancelLayout,
    stopEditing,
    layoutWaiting: () => !!waitingLayout,
    layoutWhenMeasured,
  };
}
