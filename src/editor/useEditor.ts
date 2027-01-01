import { elementReads } from "./elementReads";
import { DOCUMENTATION_LIMITS, validDocumentation } from "../model/documentation";
import { revisionAtLeast } from "../model/revisions";
import { connectionDefaults } from "../model/connectionDefaults";
import { changeNodeStencil } from "../model/changeNodeStencil";
import { t } from "../i18n";
import { kindLabel, relationNoun } from "../i18n/chrome";
import { annotationGeometryMessage, relationChangeMessage } from "./editMessages";
import { useEffect, useLayoutEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useReactFlow, type ReactFlowInstance } from "@xyflow/react";
import { flushSync } from "react-dom";
import { edgeToFlow, toFlow, type DiagramMeta } from "../canvas/convert";
import { annotationIdBase, defaultSize, isConnectable } from "../canvas/annotations";
import { ANNOTATION_LIMITS, annotationGeometryReason } from "../model/annotations";
import { cloneAnnotation } from "./cloneAnnotation";
import { notify } from "../interop/ui/toast";
import { isDependency, type DependencyRelation } from "../model/relations";
import {
  boundsOf,
  COPY_MARGIN,
  placeFree,
  findClearTranslation,
  isDownstream,
  towardOf,
  type Toward,
  type Box as PlaceBox,
} from "../canvas/placement";
import { reconnectEdge, reinferEdges, splitFlowEdge, setEdgeSides } from "./edgeEdits";
import {
  boundaryNode,
  boundaryToZone,
  dissolveBoundary,
  groupRects,
  membersAfterResize,
  namedBy,
  patchBoundary,
  regroup,
  regroupBoundaries,
  settleInto,
  withGroup,
  wrapInBoundary,
  zoneToBoundary,
} from "./boundaryEdits";
import { deselect, patchAnnotation, patchEdge, patchEdgeProps, patchNode, patchNodeProps } from "./elementPatches";
import type { InlineEdit, RenameTarget } from "../canvas/DiagramContext";
import {
  GROUP_PREFIX,
  isAnnotationNode as isAnnotation,
  isDiagramNode as isDiagram,
  isGroupNode as isGroup,
  type AnnotationFlowNode,
  type DiagramFlowEdge,
  type DiagramFlowNode,
  type FlowNode,
} from "../canvas/types";
import type { EdgeMark } from "../canvas/edgeMarks";
import { align, boundaryAround, distribute, spreadOverlaps, type Positions } from "./arrange";
import {
  arrangementOperands,
  boxOf,
  changedText,
  gridNudge,
  isBackdrop,
  isSolid,
  movedSince,
  placeNodes,
  placeTidied,
  positionDeltas,
  refitsOf,
  resized,
  selectionOf,
  shiftNodes,
  stepClear,
  toBack,
  toFront,
  withContents,
} from "./arrangeNodes";
import {
  centredOn,
  clearMove,
  connectedSpot,
  copiedData,
  copiedSelection,
  duplicateMove,
  midpoint,
  newAnnotation,
  newCard,
  obstaclesOf,
  pastedIds,
  pastedNodes,
  pasteMove,
  payloadBoxes,
  selectedAnnotation,
  selectionKey,
  snap10,
  stencilData,
} from "./createNodes";
import { createTransactions } from "./transactions";
import { expandSelection } from "./expandSelection";
import { makePayload, mergeRoutes, parsePayload, remapPayload, type ClipboardPayload } from "./clipboard";
import { hasEdgeRouting, hasNodeRouting } from "../model/requestRouting";
import { stencilIdBase, uniqueId } from "./ids";
import { layoutCode, loadLayoutCode } from "./layoutCode";
import { whenIdle } from "../lib/lazyLoad";
import type { HistoryApi } from "./useHistory";
import type { ArrangementOperands, EditorApi, EditorPrefs, NewNode, Selection, SummaryControl, XY } from "./types";
import { diagramDiff } from "./diagramDiff";
import { validateDiagram } from "../interop/native";
import { commentTargets, retargetComments } from "../model/comments";
import type { DiagramFile } from "../model/types";
import { planKeep } from "../canvas/membership";
import { memberBoxes as membershipBoxes } from "../canvas/memberBoxes";
import { carryWaypoints, resetMovedWaypoints } from "./routeCarry";
import { choiceOf } from "./relationActions";
import { dependencyVisibility } from "../canvas/dependencyVisibility";
import { TUTORIAL_SLUG } from "../tutorials/sandbox";

// The EditorApi implementation over React Flow state. Built once per canvas; reads the latest
// committed props so menus / shortcuts never see stale state.

/** Internal clipboard, shared across diagrams in this tab. Mirrored to the system clipboard. */
let clipboard: ClipboardPayload | null = null;

/** Relationships already explained by a toast in this session (each one is taught once). */
const explained = new Set<DependencyRelation>();

/** Whether a new Request has been explained by a toast in this session (once). */
let requestExplained = false;

/** The first time a new flow starts as a Request: say what it means, with a way to make it a message. */
function explainRequest(makeMessage: () => void): void {
  if (requestExplained) return;
  requestExplained = true;
  notify(t("chrome.requestTheCallerWaitsForAReply"), {
    action: {
      get label() {
        return t("edit.makeItAMessage");
      },
      run: makeMessage,
      testId: "toast-make-message",
    },
  });
}

/** The first time a relationship is inferred: say what it means, with a way back to a flow. */
function explainInference(relation: DependencyRelation, makeFlow: () => void): void {
  if (explained.has(relation)) return;
  explained.add(relation);
  notify(t("chrome.valueNoMessagesFlowHere", { relationship: relationNoun[relation] }), {
    action: {
      get label() {
        return t("edit.makeItAFlow");
      },
      run: makeFlow,
      testId: "toast-make-flow",
    },
  });
}

export interface EditorDeps {
  /** A room supplies session-unique ids for every create, paste and duplicate. */
  newId?: (base: string) => string;
  slug: string;
  /** False in Live, while presenting and in a read-only canvas. */
  editing: boolean;
  /** Already computed by history, once per committed snapshot (never in an export slice). */
  documentKey?: string;
  documentId?: string;
  meta: DiagramMeta;
  setMeta: Dispatch<SetStateAction<DiagramMeta>>;
  setNodes: Dispatch<SetStateAction<FlowNode[]>>;
  setEdges: Dispatch<SetStateAction<DiagramFlowEdge[]>>;
  history: HistoryApi;
  prefs: EditorPrefs;
  setPref: <K extends keyof EditorPrefs>(key: K, value: EditorPrefs[K]) => void;
  setEditing: (t: InlineEdit | null) => void;
  /** Names a node, connection or boundary in the inspector: selects it, opens the inspector, selects its Label. */
  rename: (t: RenameTarget) => void;
  openInspector: (focusField?: string) => void;
  showShortcuts: () => void;
  /** Centre of the visible canvas, in flow coordinates. */
  viewCenter: () => XY;
  /** The pointer over the canvas, in flow coordinates (undefined when it's elsewhere). */
  pointer?: () => XY | undefined;
  /** Small boxes along the drawn edges (flow coordinates), so new things are placed off them. */
  edgeMarks?: () => EdgeMark[];
  fit: () => void;
  /** Zoom to 100% (Shift+0), through the canvas camera: an explicit command, so the view is the user's after it. */
  zoom100?: () => void;
  /** Subscribe to canvas measurement readiness; returns an unsubscribe function. */
  afterMeasured?: (run: () => void) => undefined | (() => void);
  /** Nominal node size for the current renderer (before React Flow has measured). */
  nodeSize: { width: number; height: number };
  /** Fits these nodes (flow ids) in the view, clear of the panels. */
  zoomTo?: (nodeIds: ReadonlySet<string>, edgeIds: ReadonlySet<string>) => void;
  /** The node under the pointer, if any (Shift+2 with nothing selected). */
  hovered?: () => string | undefined;
  /** The interaction controller's current canvas focus target, captured before asynchronous work. */
  focusedNode?: () => string | undefined;
  /** Reveals a node, or the selection when omitted, once measured; leaves DOM focus with its invoker. */
  reveal?: (id?: string) => void;
  announceSelection?: (text: string) => void;
  selectionTool?: (command: import("./selectionCommands").SelectionCommand) => boolean;
  openSelectionArea?: () => void;
  /** Makes a node, brings it into view and opens its name, keeping keys typed meanwhile (the canvas). */
  nameNew?: (make: () => NewNode | null, fallback: string) => void;
  /** This diagram is private (local-only or the Private switch): copies from it say so. */
  isPrivate?: () => boolean;
  /**
   * A paste from a private diagram is about to land: make this diagram private first. False when it can't
   * be (an example, a shared diagram): then nothing is pasted.
   */
  makePrivate?: () => boolean;
  /** The boundaries drawn as one card, and what changes that. */
  summary?: SummaryControl;
  /** Persist the whole naming transaction when Enter, Esc or leaving the fields finishes it. */
  flushSave?: (diagram: DiagramFile) => void;
}

export type EditorState = Pick<ReactFlowInstance<FlowNode, DiagramFlowEdge>, "getNodes" | "getEdges">;

export function useEditor(deps: EditorDeps & EditorState): EditorApi {
  const flow = useReactFlow<FlowNode, DiagramFlowEdge>();
  // React Flow has what's drawn, which a summary (src/canvas/summary) makes something else than the document: every
  // command reads, and so writes, the document.
  const rf = {
    ...flow,
    getNodes: deps.getNodes,
    getEdges: deps.getEdges,
    getNode: (id: string) => deps.getNodes().find((n) => n.id === id),
    getEdge: (id: string) => deps.getEdges().find((e) => e.id === id),
  };
  const [, invalidateCommands] = useState(0);
  const [editor] = useState(() => createEditor(rf, deps, deps, () => invalidateCommands((n) => n + 1)));
  useLayoutEffect(() => {
    editor.updateDeps(rf, deps, deps);
    return editor.close;
  });
  const { editing } = deps;
  useLayoutEffect(() => (editing ? editor.stopEditing : undefined), [editing, editor]);
  // Tidy up and Auto-layout are ready before anyone gets to them.
  useEffect(() => whenIdle(() => void loadLayoutCode().catch(() => {})), []);
  return editor.api;
}

/** Nodes and shapes take edges; texts, notes, zones and boundaries don't. */
const takesEdges = (n: FlowNode) => isDiagram(n) || (isAnnotation(n) && isConnectable(n.data.kind));

/** Conversions replace the focused item; return focus after its replacement renders. */
function focusFlowNode(id: string) {
  if (typeof document !== "undefined" && typeof requestAnimationFrame !== "undefined")
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
        ?.focus({ preventScroll: true });
    });
}

export function createEditor(
  rf: ReactFlowInstance<FlowNode, DiagramFlowEdge>,
  initialDeps: EditorDeps,
  initialState: EditorState = rf,
  commandsChanged: () => void = () => {},
) {
  const {
    getDocumentVersion,
    getDiagram,
    documentEdited,
    latest,
    state,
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
    layoutWaiting,
    layoutWhenMeasured,
  } = createTransactions(initialDeps, initialState, commandsChanged);
  const allocateId: typeof uniqueId = (base, taken) => latest().newId?.(base) ?? uniqueId(base, taken);
  const box = (n: FlowNode) => boxOf(n, latest().nodeSize);
  const directMembers = (groupId: string): FlowNode[] => rf.getNodes().filter((n) => n.data.group === groupId);

  /**
   * This editor's last Ctrl+D: the box it copied (`from`) and the copy's selection. Ctrl+D again on that
   * copy repeats the step, or the gap the person chose by moving the copy first (Figma's smart duplicate).
   * Per editor, so another diagram's ids never inherit it.
   */
  let lastDuplicate: { key: string; from: PlaceBox } | null = null;

  const moveRoutes = (moved: ReadonlyMap<string, XY>, reset = false) => {
    const edges = currentEdges();
    const next = reset ? resetMovedWaypoints(edges, new Set(moved.keys())) : carryWaypoints(edges, moved);
    if (next === edges) return 0;
    deps().setEdges(next);
    return reset ? edges.reduce((n, e, i) => n + (e !== next[i] ? 1 : 0), 0) : 0;
  };
  const undoAction = (testId: string) => ({
    get label() {
      return t("ai.undo");
    },
    run: () => api.undo(),
    testId,
    undoes: true,
  });
  const sayResetRoutes = (count: number) => {
    if (count) {
      notify(t("route.shapedLinesReset", { count }), {
        action: undoAction("route-reset-undo"),
      });
    }
  };
  const arrangementBoxes = (selection: ArrangementOperands) => arrangementOperands(rf.getNodes(), selection).map(box);
  const movePositions = (pos: Positions, reset = false) => {
    if (!pos.size) return 0;
    const ns = currentNodes();
    const all = withContents(ns, pos);
    const resetCount = moveRoutes(positionDeltas(ns, all), reset);
    deps().setNodes((cur) => placeNodes(cur, all));
    return resetCount;
  };
  /** Moves the nodes `ids` together, with the lines between them. */
  const moveTogether = (ids: ReadonlySet<string>, by: XY) => {
    moveRoutes(new Map([...ids].map((id) => [id, by])));
    deps().setNodes((cur) => shiftNodes(cur, ids, by));
  };

  /** Inserts a payload moved by `offset`, selected. Returns old flow id → new flow id (null: refused). */
  const insert = (p: ClipboardPayload, offset: XY): Map<string, string> | null => {
    if (revisionAtLeast(p.planning?.revision, "p3-a1") && !revisionAtLeast(latest().meta.planning?.revision, "p3-a1")) {
      explainModelRequired();
      return null;
    }
    const ns = rf.getNodes();
    if (ns.filter(isAnnotation).length + (p.annotations?.length ?? 0) > ANNOTATION_LIMITS.maxAnnotations) return null;
    const taken = {
      nodes: takenIds(),
      groups: new Set(ns.filter(isGroup).map((n) => n.data.groupId)),
      edges: new Set(rf.getEdges().map((e) => e.id)),
    };
    const remapped = remapPayload(p, taken, { x: snap10(offset.x), y: snap10(offset.y) }, allocateId);
    // Request routes travel with what uses them: merged into this diagram's (same id and address: the same route).
    let meta: DiagramMeta | undefined;
    let r = remapped;
    const routed =
      !!remapped.requestRoutes?.length ||
      remapped.nodes.some((n) => hasNodeRouting(n.props)) ||
      remapped.edges.some((e) => hasEdgeRouting(e.props));
    if (routed) {
      const planning = latest().meta.planning;
      if (!planning || !revisionAtLeast(planning.revision, "p3-a1")) {
        explainModelRequired();
        return null;
      }
      const merged = mergeRoutes(planning.requestRoutes ?? [], remapped);
      r = { ...remapped, nodes: merged.nodes, edges: merged.edges };
      meta = { ...latest().meta, planning: { ...planning, requestRoutes: merged.routes } };
    }
    const { below, above, joining } = pastedNodes(r, ns, latest().nodeSize);
    if (
      !commitNodes(
        (cur) => settled([...below, ...deselect(cur), ...above], joining).nodes,
        (cur) => [...deselect(cur), ...r.edges.map(edgeToFlow)],
        undefined,
        meta,
      )
    )
      return null;
    if (r.droppedTables?.length)
      notify(t("routing.tableNotCopied", { routers: r.droppedTables.join(", ") }), { kind: "info" });
    if (r.droppedCacheConditions) notify(t("cache.conditionNotCopied"), { kind: "info" });
    return pastedIds(p, r);
  };

  const boxesOf = (p: ClipboardPayload) => payloadBoxes(p, (id) => rf.getNode(id), latest().nodeSize);
  /** Ids in use: nodes, notes, boundaries and connections share one id space (validateDiagram). */
  const takenIds = () => {
    return new Set([
      ...currentNodes().map((n) => (isGroup(n) ? n.data.groupId : n.id)),
      ...currentEdges().map((e) => e.id),
      ...commentTargets(latest().meta.comments),
    ]);
  };
  /** Moves the comments on `from` along when the same thing gets a new id, in the step that gives it. */
  const moveComments = (from: string, to: string) => {
    if (commentTargets(latest().meta.comments).includes(from))
      deps().setMeta((meta) => ({ ...meta, comments: retargetComments(meta.comments, from, to) }));
  };
  const edgeMarks = () => deps().edgeMarks?.() ?? [];
  /** What a new or moved thing stays off; `skip` leaves out the moved things and the edges between them. */
  const obstacles = (skip: ReadonlySet<string> = new Set()) =>
    obstaclesOf(rf.getNodes(), skip.size ? rf.getEdges() : [], edgeMarks(), latest().nodeSize, skip);
  /** No spot given (a click in the rail or the palette): the centre of the free place nearest the view's centre. */
  const freeCentre = (size: { width: number; height: number }, ns: readonly FlowNode[]) =>
    placeFree(deps().viewCenter(), size, [...ns.map(box), ...edgeMarks()]);
  /** The flow ids a selection covers: a boundary brings its members along (recursively). */
  const flowIdsOf = (sel: Partial<Selection>): Set<string> => expandSelection(sel, rf.getNodes()).flowIds;

  const memberBoxes = (ns: readonly FlowNode[]) => membershipBoxes(ns, latest().nodeSize);
  const settled = (ns: FlowNode[], ids: ReadonlySet<string>) => settleInto(ns, ids, latest().nodeSize);
  /** The step of a new card or annotation: its name, typed in the editor that may open next, joins it. */
  const creation = (id: string) => ({ merge: `new:${id}`, creates: true });
  /** Adds `node` (selected, the rest deselected), settled into the boundary around it (grown to hold it). */
  const addSettled = (node: FlowNode, edges: (cur: DiagramFlowEdge[]) => DiagramFlowEdge[]) =>
    commitNodes((cur) => settled([...deselect(cur), node], new Set([node.id])).nodes, edges, creation(node.id));
  /** Every annotation insert uses the staged count and persistence geometry. */
  const insertAnnotation = (node: AnnotationFlowNode, edges: (cur: DiagramFlowEdge[]) => DiagramFlowEdge[]) => {
    if (currentNodes().filter(isAnnotation).length >= ANNOTATION_LIMITS.maxAnnotations) {
      notify(t("edit.annotationInsertLimit", { limit: ANNOTATION_LIMITS.maxAnnotations }), { kind: "error" });
      return false;
    }
    const geometryError = annotationGeometryReason({ ...node.position, width: node.width!, height: node.height! });
    if (geometryError) {
      notify(
        t("chrome.couldnTAddValueValue", {
          kind: kindLabel[node.data.kind].toLowerCase(),
          error: annotationGeometryMessage(geometryError),
        }),
        { kind: "error" },
      );
      return false;
    }
    return node.data.kind === "zone"
      ? commitNodes((cur) => [node, ...deselect(cur)], edges, creation(node.id))
      : addSettled(node, edges);
  };
  const readSystemClipboard = async (): Promise<ClipboardPayload | null> => {
    try {
      const text = await navigator.clipboard?.readText();
      return text ? parsePayload(text) : null;
    } catch {
      return null;
    }
  };

  const connectedPlan = (
    src: FlowNode,
    toward: Toward | undefined,
    destination: boolean | "shape" | "stencil",
    at?: XY,
  ) =>
    connectedSpot(
      box(src),
      destination,
      latest().nodeSize,
      obstacles(),
      toward ?? towardOf(latest().meta.direction),
      at,
    );
  /**
   * A new edge from `a` to `b`, its relationship inferred from their stencils (an edge into Key Vault is a
   * secret dependency, one from a deploy pipeline a deploy), and a flow's kind too (a Request into a database, a
   * gateway or an outside API, or out of a client: src/stencils/edgeKind.ts). The stencils are passed in, so a
   * node not yet committed to React Flow's store infers the same as one that is.
   */
  const newEdge = (
    a: { id: string; stencil?: string },
    b: { id: string; stencil?: string },
    existing: readonly DiagramFlowEdge[],
    sides?: Parameters<typeof setEdgeSides>[1],
  ): DiagramFlowEdge => {
    const edge: DiagramFlowEdge = {
      // Its ends too: a node not yet in React Flow's store is in no other list.
      id: allocateId("e", new Set([...takenIds(), a.id, b.id, ...existing.map((e) => e.id)])),
      source: a.id,
      target: b.id,
      type: "flow",
      data: connectionDefaults(a, b, latest().meta.planning),
    };
    return sides ? setEdgeSides(edge, sides) : edge;
  };
  /** Changes the cards `ids`, and the relationships of their lines if they become a `stencil`. */
  const commitNodeEdit = (
    ids: readonly string[],
    change: (n: DiagramFlowNode) => FlowNode,
    stencil?: string,
    merge?: string,
  ) =>
    command(() => {
      const stencils = new Map(stencil ? ids.map((id) => [id, stencil]) : []);
      const { edges, changes } = reinferEdges(currentNodes(), currentEdges(), stencils);
      const update = (ns: FlowNode[]) => ns.map((n) => (ids.includes(n.id) && isDiagram(n) ? change(n) : n));
      if (!commitNodes(update, () => edges, { merge })) return;
      if (!changes.length) return;
      notify(relationChangeMessage(changes), {
        action: undoAction("relation-reinfer-undo"),
      });
    });
  /** The first time a relationship is inferred, a toast says what it means (with a way back to a flow). */
  const explainEdge = (edge: DiagramFlowEdge) => {
    const relation = edge.data?.relation;
    if (relation && isDependency(edge.data))
      explainInference(relation as DependencyRelation, () =>
        api.updateEdge(edge.id, { relation: undefined }, { merge: `inference:flow:${edge.id}` }),
      );
    // A tutorial's sandbox teaches this itself (src/tutorials).
    else if (edge.data?.kind === "sync" && latest().slug !== TUTORIAL_SLUG)
      explainRequest(() => api.updateEdge(edge.id, { kind: "async" }, { merge: `inference:kind:${edge.id}` }));
  };

  let namingSequence = 0;
  const api: EditorApi = {
    getDocumentVersion,
    getDiagram,
    asOne: (run, opts) => {
      const { alone } = latest().history;
      if (!opts?.alone || !alone) return command(run);
      let made!: ReturnType<typeof run>;
      alone(() => (made = command(run)));
      return made;
    },
    undoTarget: () => (layoutWaiting() ? undefined : deps().history.top()),
    applyDiagram: (next, opts) => {
      const checked = validateDiagram(next);
      if (!checked.ok) throw new Error(checked.error);
      cancelLayout();
      const before = api.getDiagram();
      const diff = diagramDiff(before, checked.diagram);
      if (!diff.hasChanges && !opts?.resetHistory) return diff;
      documentEdited();
      lastDuplicate = null;
      flushSync(() => deps().history.replace(toFlow(checked.diagram), opts?.merge, toFlow(before), opts?.resetHistory));
      return diff;
    },
    ...elementReads(state),
    getSelection: () => {
      return {
        ...selectionOf(currentNodes().filter((n) => n.selected)),
        edgeIds: currentEdges()
          .filter((e) => e.selected)
          .map((e) => e.id),
      };
    },

    select: setSelected,
    selectAll: () => {
      setSelected({
        ...selectionOf(rf.getNodes()),
        edgeIds: rf.getEdges().map((e) => e.id),
      });
    },
    clearSelection: () => setSelected({}),
    selectSimilar: ({ nodeId, edgeId }) => {
      if (nodeId) {
        const n = rf.getNode(nodeId);
        if (!n || !isDiagram(n)) return 0;
        const nodeIds = rf
          .getNodes()
          .filter((x) => isDiagram(x) && x.data.stencil === n.data.stencil)
          .map((x) => x.id);
        setSelected({ nodeIds });
        return nodeIds.length;
      }
      const e = edgeId ? rf.getEdge(edgeId) : undefined;
      if (!e) return 0;
      const want = choiceOf(e.data);
      // Hidden dependencies can't be seen or picked, so they aren't "similar" either.
      const shown = dependencyVisibility.get();
      const edgeIds = rf
        .getEdges()
        .filter((x) => choiceOf(x.data) === want && (shown || !isDependency(x.data)))
        .map((x) => x.id);
      setSelected({ edgeIds });
      return edgeIds.length;
    },

    addNamed: (stencilId, at) => {
      const id = api.addNode(stencilId, at);
      return id === null ? null : { id, edge: null, merge: `new:${id}` };
    },

    addNode: (stencilId, at) =>
      command(() => {
        const data = stencilData(stencilId, latest().meta.planning);
        const ns = rf.getNodes();
        const c = at ?? freeCentre(latest().nodeSize, ns);
        const id = allocateId(stencilIdBase(data.stencil), takenIds());
        const node = newCard(id, data, centredOn(c, latest().nodeSize), ns, c);
        return addSettled(node, deselect) ? id : null;
      }),

    addAnnotation: (kind, opts = {}) =>
      command(() => {
        const size = defaultSize[kind];
        const ns = currentNodes();
        const pointed = opts.at ?? (opts.atPointer ? deps().pointer?.() : undefined);
        // A zone added with things selected marks them: it's drawn around them, with room for its label.
        const wrapped =
          kind === "zone" && opts.aroundSelection !== false
            ? ns.filter((n) => n.selected && !(isAnnotation(n) && n.data.kind === "zone")).map(box)
            : [];
        let at = wrapped.length ? boundaryAround(wrapped) : undefined;
        if (!at) {
          // Without a spot it never lands on a node (notes and shapes would push edges around) or on the last one added.
          const c = pointed ?? freeCentre(size, ns);
          at = centredOn(c, size);
          // Text starts where you pointed (its first line under the cursor); the rest centre on it.
          if (kind === "text" && pointed) at.x = snap10(c.x - 8);
        }
        const id = allocateId(annotationIdBase(kind), takenIds());
        const node = newAnnotation(id, kind, at, opts.shape);
        // Its editor opens first: the editor's mode says so before anyone can read the new annotation.
        if (kind !== "shape") deps().setEditing({ kind: "annotation", id });
        if (insertAnnotation(node, deselect)) return id;
        if (kind !== "shape") deps().setEditing(null);
        return null;
      }),
    updateAnnotation: (id, patch, opts) => {
      hint(opts?.merge);
      deps().setNodes((ns) => ns.map((n) => (n.id === id && isAnnotation(n) ? patchAnnotation(n, patch) : n)));
      // A shape that stops being a shape can't keep its edges.
      if (patch.kind && !isConnectable(patch.kind))
        deps().setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
    },

    updateAnnotations: (ids, patch, opts) => {
      const set = new Set(ids);
      hint(opts?.merge);
      deps().setNodes((ns) => ns.map((n) => (set.has(n.id) && isAnnotation(n) ? patchAnnotation(n, patch) : n)));
    },
    updateNodes: (ids, patch, opts) =>
      commitNodeEdit(
        ids,
        (n) => {
          const data = patch.stencil ? changeNodeStencil(n.data, patch.stencil) : { ...n.data };
          if ("group" in patch) data.group = patch.group || undefined;
          return data.stencil === n.data.stencil && data.group === n.data.group ? n : { ...n, data };
        },
        patch.stencil,
        opts?.merge,
      ),
    setNodesProps: (ids, patch, opts) => {
      const set = new Set(ids);
      const update = (ns: FlowNode[]) =>
        ns.map((n) =>
          set.has(n.id) && isDiagram(n)
            ? patchNodeProps(n, typeof patch === "function" ? patch(n.data.props ?? {}, n.id) : patch)
            : n,
        );
      commitNodes(update, (edges) => edges, { merge: opts?.merge });
    },
    updateGroups: (ids, patch, opts) => {
      const set = new Set(ids);
      hint(opts?.merge);
      deps().setNodes((ns) =>
        ns.map((n) => {
          if (!isGroup(n) || !set.has(n.data.groupId)) return n;
          const nextTone = "tone" in patch ? (patch.tone ?? "neutral") : n.data.tone;
          return nextTone !== n.data.tone ? { ...n, data: { ...n.data, tone: nextTone } } : n;
        }),
      );
    },
    updateNode: (id, patch, opts) => {
      if (validDocumentation(patch.description))
        commitNodeEdit([id], (n) => patchNode(n, patch), patch.stencil, opts?.merge);
    },
    setNodeProps: (id, patch, opts) => api.setNodesProps([id], patch, opts),
    updateEdge: (id, patch, opts) => api.updateEdges([id], patch, opts),
    updateEdges: (ids, patch, opts) => {
      const targets = new Set(ids);
      commitEdges((es) => es.map((e) => (targets.has(e.id) ? patchEdge(e, patch) : e)), opts?.merge);
    },
    setEdgeProps: (id, patch, opts) => {
      commitEdges((es) => es.map((e) => (e.id === id ? patchEdgeProps(e, patch) : e)), opts?.merge);
    },
    updateGroup: (id, patch, opts) => {
      hint(opts?.merge);
      deps().setNodes((ns) => patchBoundary(ns, id, patch, opts?.adopt, latest().nodeSize));
    },
    updateMeta: (patch, opts) => {
      if (!validDocumentation(patch.description, DOCUMENTATION_LIMITS.maxDiagramLength)) return;
      const save = () => commitMeta(patch, opts?.merge);
      const { alone } = latest().history;
      if (opts?.alone && alone) alone(save);
      else save();
    },
    connect: (from, to, sides, opts) => {
      if (from === to) return null;
      const es = rf.getEdges();
      const existing = es.find((e) => e.source === from && e.target === to);
      if (existing) {
        if (sides) {
          if (!commitEdges((cur) => cur.map((e) => (e.id === existing.id ? setEdgeSides(e, sides) : e)))) return null;
          setSelected({ edgeIds: [existing.id] });
        }
        return existing.id;
      }
      const stencilOf = (nodeId: string) => {
        // As staged: an end added in the same step isn't in React Flow's store yet.
        const n = currentNodes().find((x) => x.id === nodeId);
        return n && isDiagram(n) ? n.data.stencil : undefined;
      };
      const edge = newEdge({ id: from, stencil: stencilOf(from) }, { id: to, stencil: stencilOf(to) }, es, sides);
      deps().setEdges((cur) => [...cur, edge]);
      if (!opts?.quiet) explainEdge(edge);
      return edge.id;
    },
    reverseEdge: (id) => {
      commitEdges((es) =>
        es.map((e) =>
          e.id === id
            ? {
                ...e,
                source: e.target,
                target: e.source,
                data: {
                  kind: "async" as const,
                  ...e.data,
                  sourceSide: e.data?.targetSide,
                  targetSide: e.data?.sourceSide,
                  waypoints: e.data?.waypoints?.slice().reverse(),
                },
              }
            : e,
        ),
      );
    },
    nextSpot: (fromId, toward, destination = "stencil") => {
      const n = rf.getNode(fromId);
      if (!n || !takesEdges(n)) return null;
      const way = toward ?? towardOf(latest().meta.direction);
      if (destination !== "outside") return connectedPlan(n, way, destination);
      // Beside the outermost boundary around it, and no boundary takes it in.
      const boundaries = rf.getNodes().filter(isGroup);
      const from = box(n);
      const seen = new Set<FlowNode>();
      for (let g: FlowNode | undefined = n; g && !seen.has(g);) {
        seen.add(g);
        const id: string | undefined = g.data.group;
        g = boundaries.find((b) => b.data.groupId === id);
        if (!g) break;
        const { x, y, width, height } = box(g);
        Object.assign(from, way === "up" || way === "down" ? { y, height } : { x, width });
      }
      const others = [...obstacles(), ...boundaries.map(box)];
      return connectedSpot(from, "stencil", latest().nodeSize, others, way);
    },
    createConnected: (req) =>
      command(() => {
        const ns = currentNodes();
        const src = ns.find((n) => n.id === req.from);
        if (!src || !takesEdges(src)) return null;
        const toward = req.toward ?? towardOf(latest().meta.direction);
        const plan = connectedPlan(src, toward, req.clone ? true : req.shape ? "shape" : "stencil", req.at);

        // The edge from what's known here (both stencils), not from React Flow's store, which won't have the
        // new node until React commits: an edge into a new Key Vault is a secret dependency at once.
        const connected = (id: string, stencil: string | undefined, existing: DiagramFlowEdge[]) => {
          const ends = [
            { id: src.id, stencil: isDiagram(src) ? src.data.stencil : undefined },
            { id, stencil },
          ];
          const [a, b] = req.at || isDownstream(toward) ? ends : [ends[1], ends[0]];
          return newEdge(a, b, existing, req.sourceSide && { sourceSide: req.sourceSide });
        };

        if (req.shape || (req.clone && isAnnotation(src))) {
          if (!req.shape && (!isAnnotation(src) || src.data.kind !== "shape")) return null;
          const id = allocateId(annotationIdBase("shape"), takenIds());
          const node =
            !req.shape && isAnnotation(src)
              ? selectedAnnotation(
                  cloneAnnotation(
                    { ...src.data, ...box(src), id: src.id },
                    { id, x: plan.x, y: plan.y, group: undefined },
                  ),
                )
              : newAnnotation(id, "shape", plan, req.shape);
          const edge = connected(id, undefined, currentEdges());
          if (!insertAnnotation(node, (cur) => [...deselect(cur), edge])) return null;
          explainEdge(edge);
          return { id, edge: edge.id, merge: `new:${id}`, annotation: true };
        }

        const data =
          req.clone && isDiagram(src) ? copiedData(src.data) : stencilData(req.stencil ?? "", latest().meta.planning);
        const id = allocateId(stencilIdBase(data.stencil), takenIds());
        const node = newCard(id, data, plan, ns, { x: plan.x + plan.width / 2, y: plan.y + plan.height / 2 });
        const edge = connected(id, data.stencil, rf.getEdges());
        if (!addSettled(node, (cur) => [...deselect(cur), edge])) return null;
        explainEdge(edge);
        return { id, edge: edge.id, merge: `new:${id}` };
      }),
    insertNode: (edgeId, stencilId, at) =>
      command(() => {
        const es = currentEdges();
        const e = es.find((x) => x.id === edgeId);
        const a = e && rf.getNode(e.source);
        const b = e && rf.getNode(e.target);
        if (!e || !a || !b) return null;
        const data = stencilData(stencilId, latest().meta.planning);
        const size = latest().nodeSize;
        // Where it was dropped; from a menu, the free place nearest the middle of the two ends (the edge itself
        // doesn't count: it's about to go through the node).
        const others = obstacles().filter((o) => o.edge !== edgeId);
        const c =
          at ?? placeFree(midpoint(box(a), box(b)), size, others, { margin: COPY_MARGIN, step: 20, maxRings: 40 });
        const id = allocateId(stencilIdBase(data.stencil), takenIds());
        const node = newCard(id, data, centredOn(c, size), rf.getNodes(), c);
        const r = splitFlowEdge(es, edgeId, id, takenIds().add(id), allocateId);
        if (!r) return null;
        return addSettled(node, () => deselect(r.edges)) ? { id, edge: null, merge: `new:${id}` } : null;
      }),
    nameNew: (make, fallback) => {
      const name = deps().nameNew;
      if (name) name(make, fallback);
      else make();
    },
    stencilAnchor: () => {
      const sel = api.getSelection();
      if (sel.nodeIds.length !== 1 || sel.edgeIds.length || sel.groupIds.length) return undefined;
      const n = rf.getNode(sel.nodeIds[0]);
      return n && takesEdges(n) ? n.id : undefined;
    },
    addStencil: (stencilId) => {
      const from = api.stencilAnchor();
      const id = from ? api.createConnected({ from, stencil: stencilId })?.id : api.addNode(stencilId);
      if (!id) return null;
      deps().reveal?.();
      return id;
    },
    addPiece: (make) =>
      command(() => {
        const { nodes, edges, meta } = make({
          ...latest(),
          nodes: currentNodes(),
          edges: currentEdges(),
          obstacles: obstacles(),
          allocateId,
        });
        const added = commitNodes(
          () => nodes,
          () => edges,
          undefined,
          meta,
        );
        if (added) deps().reveal?.();
        return added;
      }),
    reconnectEdge: (edgeId, end, nodeId, side) =>
      command(() => {
        const target = currentNodes().find((n) => n.id === nodeId);
        if (!target || !takesEdges(target)) return false;
        const next = reconnectEdge(currentEdges(), edgeId, end, nodeId, side);
        return !!next && commitEdges(() => next);
      }),
    insertIntoEdge: (edgeId, nodeId) =>
      command(() => {
        const n = currentNodes().find((n) => n.id === nodeId);
        if (!n || !takesEdges(n)) return false;
        const r = splitFlowEdge(currentEdges(), edgeId, nodeId, takenIds(), allocateId);
        return !!r && commitEdges(() => r.edges);
      }),

    deleteElements: (sel) => {
      const nodeIds = new Set(sel.nodeIds ?? []);
      const groupIds = new Set(sel.groupIds ?? []);
      const edgeIds = new Set(sel.edgeIds ?? []);
      if (!nodeIds.size && !groupIds.size && !edgeIds.size) return;
      const update = (ns: FlowNode[]) =>
        ns
          .filter((n) => (isGroup(n) ? !groupIds.has(n.data.groupId) : !nodeIds.has(n.id)))
          .map((n) => (n.data.group && groupIds.has(n.data.group) ? withGroup(n, undefined) : n));
      if (
        !commitNodes(update, (es) =>
          es.filter((e) => !edgeIds.has(e.id) && !nodeIds.has(e.source) && !nodeIds.has(e.target)),
        )
      )
        return;
      deps().setEditing(null);
    },
    duplicate: (sel) =>
      command(() => {
        const p = makePayload(getDiagram(), sel.nodeIds ?? [], sel.groupIds ?? []);
        const from = p && boundsOf(boxesOf(p));
        if (!p || !from) return;
        const last = lastDuplicate?.key === selectionKey(sel) ? lastDuplicate.from : undefined;
        const offset = duplicateMove(from, last, obstacles(), latest().meta.direction);
        const ids = insert(p, offset);
        if (!ids) return;
        lastDuplicate = { key: selectionKey(copiedSelection(sel, ids)), from };
        deps().reveal?.();
      }),
    duplicateInPlace: (sel) => {
      const p = makePayload(getDiagram(), sel.nodeIds ?? [], sel.groupIds ?? []);
      // Copies made in place are about to be dragged: once refused, a repair puts them beside the originals.
      return (
        (p &&
          command(
            () => insert(p, { x: 0, y: 0 }),
            () => api.duplicate(sel),
          )) ??
        new Map<string, string>()
      );
    },
    carryRoutes: (origins) => void moveRoutes(movedSince(currentNodes(), origins)),
    keepClear: (sel) => {
      const ids = flowIdsOf(sel);
      const b = boundsOf(
        rf
          .getNodes()
          .filter((n) => ids.has(n.id))
          .map(box),
      );
      if (!b) return;
      const by = clearMove(b, obstacles(ids));
      if (by.x || by.y) moveTogether(ids, by);
    },
    align: (ids, mode) => {
      const boxes = arrangementBoxes(ids);
      // Lined up, never stacked: things that would land on each other step apart across the line.
      const across = mode === "left" || mode === "center" || mode === "right" ? "v" : "h";
      movePositions(spreadOverlaps(boxes, align(boxes, mode), across));
    },
    distribute: (ids, axis) => {
      const boxes = arrangementBoxes(ids);
      movePositions(spreadOverlaps(boxes, distribute(boxes, axis), axis));
    },
    tidy: (ids) => {
      const set = new Set(ids);
      const ns = rf.getNodes();
      const picked = ns.filter((n): n is DiagramFlowNode => set.has(n.id) && isDiagram(n));
      if (picked.length < 2) return false;
      const code = layoutCode();
      if (!code) {
        layoutWhenMeasured(() => api.tidy(ids));
        return false;
      }
      const plan = code.planTidy(ns, picked, rf.getEdges(), latest().meta.direction, latest().nodeSize);
      if (!plan) {
        notify(t("chrome.couldnTFindRoomNothingMoved"));
        return false;
      }
      // One undo step.
      hint(`tidy:${Date.now()}`);
      const resetCount = moveRoutes(positionDeltas(currentNodes(), plan.pos), true);
      deps().setNodes((cur) => placeTidied(cur, plan));
      sayResetRoutes(resetCount);
      return true;
    },
    settleMembership: (ids) => {
      const set = new Set(ids);
      const { left } = settled(rf.getNodes(), set);
      deps().setNodes((cur) => settled(cur, set).nodes);
      return left;
    },
    settleBoundaryMembership: (ids) => {
      deps().setNodes(regroupBoundaries(rf.getNodes(), ids));
    },
    adoptAfterResize: (groupId) => {
      const r = membersAfterResize(rf.getNodes(), groupId, latest().nodeSize);
      if (!r.group.size) return { adopted: [], released: [] };
      deps().setNodes((cur) => regroup(cur, r.group));
      return { adopted: r.adopted, released: r.released };
    },
    selectionTool: (command) => deps().selectionTool?.(command) ?? false,
    openSelectionArea: () => deps().openSelectionArea?.(),
    transferBoundary: async (ids, groupId) => {
      const focused = deps().focusedNode?.();
      const { planBoundaryTransfer } = await import("./boundaryTransfer");
      return command(() => {
        const ns = currentNodes();
        const eligible = ns
          .filter(isDiagram)
          .filter((n) => ids.includes(n.id))
          .map((n) => n.id);
        const moving = new Set(
          ns
            .filter(isDiagram)
            .filter((n) => eligible.includes(n.id) && n.data.group !== groupId)
            .map((n) => n.id),
        );
        const ownEdges = new Set(
          currentEdges()
            .filter((e) => moving.has(e.source) && moving.has(e.target))
            .map((e) => e.id),
        );
        const marks = (deps().edgeMarks?.() ?? []).filter((mark) => !mark.edge || !ownEdges.has(mark.edge));
        const plan = planBoundaryTransfer(memberBoxes(ns.filter(isSolid)), groupRects(ns), eligible, groupId, marks);
        if (!plan) {
          notify(t("chrome.couldnTFindRoomNothingMoved"));
          return false;
        }
        if (!plan.positions.size) return true;
        if (
          !commitNodes(
            (cur) =>
              cur.map((n) => {
                const at = plan.positions.get(n.id);
                if (at) return { ...withGroup(n, groupId), position: at };
                return resized(n, plan.growth);
              }),
            (es) => carryWaypoints(es, positionDeltas(currentNodes(), plan.positions)),
            {},
          )
        )
          return false;
        const selection = api.getSelection();
        const selected = selection.nodeIds.length + selection.edgeIds.length + selection.groupIds.length;
        const text = groupId
          ? t("menu.selectionAddedBoundary", {
              count: plan.positions.size,
              name: api.getGroup(groupId)?.label || t("chrome.untitledBoundary"),
              selection: t("ai.selected", { count: selected }),
            })
          : t("menu.selectionRemovedBoundary", {
              count: plan.positions.size,
              selection: t("ai.selected", { count: selected }),
            });
        deps().announceSelection?.(text);
        notify(text, {
          action: { label: t("shortcuts.undo"), run: () => api.undo(), undoes: true, testId: "toast-undo-boundary" },
        });
        const reveal = focused && selection.nodeIds.includes(focused) ? focused : selection.nodeIds[0];
        if (reveal) deps().reveal?.(reveal);
        return true;
      });
    },
    moveIntoBoundary: async (ids, groupId, options) => {
      const { placeBoundaryMembers } = await import("./boundaryPlacement");
      if (options?.signal?.aborted) return false;
      return command((): boolean =>
        placeBoundaryMembers(currentNodes(), ids, groupId, {
          groups: groupRects,
          members: memberBoxes,
          box,
          obstacles,
          fit: planKeep,
          search: findClearTranslation,
          withGroup,
          commit: (ns, positions) =>
            commitNodes(
              () => ns,
              (es) => carryWaypoints(es, positionDeltas(currentNodes(), positions)),
              {},
            ),
        }),
      );
    },
    groupNodes: (ids, tone = "neutral") => {
      const picked = namedBy(ids);
      const ns = rf.getNodes();
      const nodes = ns.filter(picked);
      if (!nodes.length) return null;
      const id = allocateId("boundary", takenIds());
      deps().setNodes(wrapInBoundary(ns, picked, boundaryAround(nodes.map(box)), id, tone));
      deps().rename({ kind: "group", id });
      return id;
    },
    ungroup: (groupId) => {
      const parent = boundaryNode(rf.getNodes(), groupId)?.data.group;
      deps().setNodes((ns) => dissolveBoundary(ns, groupId, parent));
    },
    deleteGroupWithContents: (groupId) => {
      const { groupIds, nodeIds } = expandSelection({ groupIds: [groupId] }, rf.getNodes());
      api.deleteElements({ groupIds, nodeIds });
    },
    fitGroupToContents: (groupId) => {
      const m = directMembers(groupId);
      if (m.length) api.updateGroup(groupId, boundaryAround(m.map(box)));
    },
    convertGroupToZone: (groupId, opts) => {
      hint(opts?.merge);
      const ns = rf.getNodes();
      const boundary = boundaryNode(ns, groupId);
      if (!boundary) return null;
      const id = allocateId("zone", takenIds());
      const change = boundaryToZone(ns, boundary, id);
      if (typeof change === "string") {
        notify(change, { kind: "error" });
        return null;
      }
      deps().setNodes(change);
      moveComments(groupId, id);
      focusFlowNode(id);
      return id;
    },
    convertZoneToBoundary: (zoneId, opts) => {
      hint(opts?.merge);
      const ns = rf.getNodes();
      const zone = ns.filter(isAnnotation).find((n) => n.id === zoneId && n.data.kind === "zone");
      if (!zone) return null;
      const id = allocateId("boundary", takenIds());
      deps().setNodes(zoneToBoundary(ns, zone, id));
      moveComments(zoneId, id);
      focusFlowNode(GROUP_PREFIX + id);
      return id;
    },
    bringToFront: (ids) => deps().setNodes((ns) => toFront(ns, new Set(ids))),
    sendToBack: (ids) => deps().setNodes((ns) => toBack(ns, new Set(ids))),
    moveSelection: (dx, dy) => {
      const ns = rf.getNodes();
      const ids = expandSelection(selectionOf(ns.filter((n) => n.selected)), ns).flowIds;
      if (!ids.size) return;
      hint("nudge");
      moveTogether(ids, { x: dx, y: dy });
    },
    nudge: (dx, dy, far) => {
      if (!deps().prefs.snap) return api.moveSelection(dx * (far ? 10 : 1), dy * (far ? 10 : 1));
      const by = gridNudge(rf.getNodes(), dx, dy, far);
      if (by) api.moveSelection(by.x, by.y);
    },
    keepTextClear: (id, before) => {
      const ns = rf.getNodes();
      const b = changedText(ns, id, before);
      if (!b) return null;
      // Cards, notes, shapes and other text; not the backdrops it may sit on.
      const solid = ns.filter((n) => n.id !== id && !isBackdrop(n)).map(box);
      const plan = stepClear(b, before, solid, deps().edgeMarks?.() ?? []);
      if (!plan) return null;
      // Its own undo step, after the edit that grew it.
      hint("keep-text-clear");
      deps().setNodes((cur) => cur.map((o) => (o.id === id ? { ...o, position: plan.position } : o)));
      return plan.hit;
    },

    copy: (sel) => {
      const p = makePayload(getDiagram(), sel.nodeIds ?? [], sel.groupIds ?? [], api.isPrivate?.());
      if (!p) return;
      clipboard = p;
      navigator.clipboard?.writeText(JSON.stringify(p, null, 2)).catch(() => {});
    },
    cut: (sel) => {
      api.copy(sel);
      const { nodeIds, groupIds } = expandSelection(sel, rf.getNodes());
      api.deleteElements({ nodeIds, groupIds, edgeIds: sel.edgeIds });
    },
    paste: async (at) => {
      const p = clipboard ?? (await readSystemClipboard());
      if (p) api.pastePayload(p, at);
    },
    pastePayload: (p, at) => {
      // Private content keeps its privacy: the diagram it lands in becomes private, or it doesn't land.
      if (p.private && !api.isPrivate?.() && deps().makePrivate?.() === false) return;
      const from = boundsOf(boxesOf(p));
      if (!from || ![from.x, from.y, from.width, from.height].every(Number.isFinite)) return;
      // Paste here (a spot given) puts the top-left there; Ctrl+V centres it on the pointer over the
      // canvas, else on the view's centre. Then it moves clear of what's already there, so a second
      // paste steps to the next free place instead of stacking on the first.
      const c = at ? null : (deps().pointer?.() ?? deps().viewCenter());
      const want = at ?? { x: c!.x - from.width / 2, y: c!.y - from.height / 2 };
      if (!Number.isFinite(want.x) || !Number.isFinite(want.y)) return;
      const by = pasteMove(from, want, obstacles());
      command(
        () => insert(p, by) && deps().reveal?.(),
        // Run again, it lands beside what came since; private content still makes the diagram private first.
        () => api.pastePayload(p, want),
      );
    },
    hasClipboard: () => clipboard !== null,
    isPrivate: () => deps().isPrivate?.() ?? false,

    undo: () => {
      if (!cancelLayout()) deps().history.undo();
    },
    redo: () => {
      cancelLayout();
      deps().history.redo();
    },
    canUndo: (historyAvailable = deps().history.canUndo) => layoutWaiting() || historyAvailable,
    canRedo: (historyAvailable = deps().history.canRedo) => !layoutWaiting() && historyAvailable,

    fitView: () => deps().fit(),
    zoomTo100: () => deps().zoom100?.(),
    zoomToSelection: (also = []) => {
      const sel = api.getSelection();
      const ids = new Set([...flowIdsOf(sel), ...also]);
      const edges = new Set(sel.edgeIds);
      // The hovered node stands in only when nothing at all is selected.
      const hovered = deps().hovered?.();
      if (!ids.size && !edges.size && hovered) ids.add(hovered);
      if ((!ids.size && !edges.size) || !deps().zoomTo) return false;
      deps().zoomTo!(ids, edges);
      return true;
    },
    get summary() {
      return deps().summary;
    },
    get prefs() {
      return deps().prefs;
    },
    setPref: (key, value) => deps().setPref(key, value),
    // An annotation's text is edited in place; anything else is named in the inspector.
    startEditing: (target) => (target.kind === "annotation" ? deps().setEditing(target) : deps().rename(target)),
    // A name typed for a node still in its creation transaction (quick-add, or a rail or Ctrl+K "Add" then Enter)
    // joins that step.
    creating: (id) => {
      const open = deps().history.open?.();
      return open === `new:${id}` ? open : undefined;
    },
    beginEdit: (tag) => deps().history.begin(tag),
    endEdit: (tag) => deps().history.end(tag),
    beginNaming: (kind, id) => {
      const creation = kind === "node" ? api.creating(id) : undefined;
      if (creation) return creation;
      const tag = `rename:${kind}:${id}:${++namingSequence}`;
      deps().history.begin(tag);
      return tag;
    },
    doneNaming: (tag) => {
      deps().history.end(tag);
      deps().flushSave?.(currentDiagram());
    },
    openInspector: (field) => deps().openInspector(field),
    showShortcuts: () => deps().showShortcuts(),
    autoLayout: () =>
      layoutWhenMeasured((code) => {
        const pos = code.autoLayout(getDiagram());
        const resetCount = movePositions(pos, true);
        const refits = refitsOf(currentNodes(), latest().nodeSize);
        if (refits.size) {
          hint();
          deps().setNodes((ns) => ns.map((n) => resized(n, refits)));
        }
        sayResetRoutes(resetCount);
        deps().fit();
      }),
  };
  return {
    api,
    close,
    stopEditing,
    updateDeps: (flow: ReactFlowInstance<FlowNode, DiagramFlowEdge>, next: EditorDeps, state?: EditorState) => {
      handover(next, state);
      rf = flow;
    },
  };
}
