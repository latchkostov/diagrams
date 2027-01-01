import { publishDockObservation } from "./dockObservation";
import { Icon } from "../components/Icon";
import { observationPorts } from "../lib/observations";
import { currentObservationSource } from "../palette/observationSource";
import { workbenchDock, useWorkbenchDock } from "./inspector/dockState";
import { activateDock, closeWorkbenchDock } from "./inspector/dockActions";
import { ConnectionRadius } from "./interaction/ConnectionRadius";
import { EdgeMessages } from "./edges/lazyEdgeMessages";
import { gestureTargetRemoved } from "./interaction/gestures";
import { useShapeResize } from "./shapes/useShapeResize";
import { preloadMarkdown } from "../components/markdown/lazy";
import { useCanvasMenuItems, useCanvasContextMenus, platform, type CanvasSurface } from "./menus/useCanvasMenus";
import {
  InteractionContext,
  useInteractionCamera,
  useInteractionCore,
  useSelectionEvents,
} from "./interaction/useInteraction";
import { useRailPlacement } from "./placement/useRailPlacement";
import { useDragPlacement } from "./placement/useDragPlacement";
import { useConnectionPlacement } from "./placement/useConnectionPlacement";
import { useQuickAddPlacement, paneQuickAdd } from "./placement/useQuickAddPlacement";
import {
  useCanvasNaming,
  usePlacementSettling,
  useAddFromPalette,
  useAnnotateFromPalette,
} from "./placement/useCanvasEditCommands";

import { summaryNeeded, useSummary, useSummaryHost } from "./summary/useSummary";
import { useBoxSelection } from "./selection/useBoxSelection";
import { useCanvasNavigation, useSelectionSummary, usePanKeys } from "./selection/useCanvasNavigation";
import { useSettledSelection } from "./selection/useSettledSelection";
import { CanvasControls, CanvasMinimap, DotGrid, ZoomVar } from "./chrome/CanvasControls";
import { CanvasOverlays, useChromeHint, useChromeOverlays } from "./chrome/CanvasOverlays";
import {
  useAutosave,
  useDocumentHandle,
  useDocumentLoad,
  useDocumentSave,
  type CanvasHandle,
} from "./document/useCanvasDocument";
import { useCaptionContrast } from "./useCaptionContrast";
import { ConnectedQuickAddMenu } from "./ConnectedQuickAddMenu";

import { edgeMarks } from "./edgeMarks";
import {
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import {
  ConnectionLineType,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStoreApi,
  type NodeMouseHandler,
  type NodeTypes,
  type EdgeTypes,
  type IsValidConnection,
} from "@xyflow/react";
import { useSettings } from "../harness/settings";
import { getNodeVariant } from "../harness/nodeVariants";
import {
  DRAFT_SLUG,
  getDiagramIdentity,
  isLibrarySlug,
  setDiagramPrivate,
  setOnDeviceAllowed,
  TUTORIAL_SLUG,
} from "../lib/diagramIO";
import { privacyOf, type CanvasPrivacyState } from "../lib/localOnly";
import { usePrivacyFlags } from "../lib/usePrivacy";
import type { DiagramFile } from "../model/types";

import { fromFlow, toFlow, type DiagramMeta } from "./convert";

import { DiagramContext, type DiagramUi, type InlineEdit, type RenameTarget } from "./DiagramContext";
import { canvasNodeTypes } from "./nodes/nodeTypes";
import { ANNOTATION_DND_MIME, resolveAnnotationColor, annotationTitle } from "./annotations";
import { EdgeMarkers, FlowEdge } from "./edges/FlowEdge";
import { Palette } from "./lazyPalette";
import { AnnotateGroup, ANNOTATE } from "./AnnotateGroup";
import { STENCIL_DND_MIME } from "../lib/canvasBridge";
import { Inspector } from "./Inspector";
import { ContextMenu } from "../components/ContextMenu";
import { actionRegistry } from "../editor/actions";
import { builtinActions } from "../editor/builtinActions";
import { useEditorPrefs } from "../editor/prefs";
import { useHistory, type CanvasSnapshot } from "../editor/useHistory";
import type { FlowSelection } from "../editor/historySelection";
import { useEditor } from "../editor/useEditor";
import { useCanvasShortcuts, type NavStep } from "../editor/useCanvasShortcuts";
import { isEditableTarget } from "../editor/shortcuts";

import type { DiagramFlowEdge, FlowNode } from "./types";

import { LiveView, type LiveHandle, type LiveViewProps } from "../live/LiveView";
import { CanvasFitContext } from "./canvasFit";
import { tools, useToolSurface } from "./chrome/tools";
import type { StartOptions } from "./StartCard";
import { useAiDock } from "../ai/ui/dock";
const NodeTipLayer = defineLazySurface({
  id: "canvas.node-tips",
  load: () => import("./CanvasReadouts").then((m) => m.NodeTipLayer),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
import { useNodeTipKeyboard, useNodeTooltip } from "./useNodeTooltip";
import { notify, toast } from "../interop/ui/toast";
import { useCanvasHost } from "../palette/canvasHost";
import { useNoCanvasTextSelection } from "./useNoCanvasTextSelection";

import { ConnectionLine } from "./ConnectionLine";

import { type Toward } from "./placement";

import { LandingOutline } from "./LandingOutline";

import { isConnectable } from "./annotations";
import { railAnchor } from "./railAnchor";
import { checksPanel, useChecksPanel } from "./checks/checksPanel";
import { useChecks } from "./checks/useChecks";
import { CommentsHost } from "./comments/CommentsHost";
import { commentsPanel, useCommentsUsed } from "./comments/panel";
import { ChecksMarkersView, SelectionFindings } from "./checks/ChecksViews";
import { defineLazySurface } from "../lib/lazySurface";
const FrameDetail = defineLazySurface({
  id: "canvas.frame-detail",
  load: () => import("./FrameDetail").then((m) => m.FrameDetail),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
const PresenceLayer = defineLazySurface({
  id: "canvas.presence",
  load: () => import("./CanvasReadouts").then((m) => m.PresenceLayer),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
import type { ViewerAttribution } from "../export/viewer/options";

/** A room's cursor is sent at most this often (src/collab/limits.ts, cursorIntervalMs; the canvas doesn't import it). */
const COLLAB_CURSOR_MS = 67;
import { t as tr, useLocale } from "../i18n";
import { surfaceCatalogs, withCatalogs } from "../i18n/surfaces";
import { useSurfaceCatalogs } from "../i18n/useSurfaceCatalogs";
import type { SelectionCommand, SelectionTarget } from "../editor/selectionCommands";
import { lazyComponent } from "../lib/lazyLoad";
import { CopyNotice } from "./CopyNotice";
import { loadingDialog } from "../interop/ui/loadingDialog";
import {
  CameraContext,
  FIT,
  FIT_PRESENT,
  useCameraCore,
  useModeFit,
  useMoveHandlers,
  usePaneCamera,
  useRevealIds,
  useRevealSelection,
} from "./camera";
import type { EditorRoom } from "../editor/room";
import { remoteTargetRemoved } from "../editor/remoteSnapshot";
import { targetRemoved } from "./menus/menuTargets";

/**
 * The keyboard shortcuts sheet (?) loads when it's first opened: it isn't part of the canvas's first view. Until it
 * arrives (or if its download fails) a dialog of the same name stands in: Esc and Close dismiss it, Retry tries again.
 */
const ShortcutsDialog = lazyComponent(
  () =>
    withCatalogs(
      ["shortcuts", "selection"],
      import("../components/ShortcutsDialog").then((m) => m.ShortcutsDialog),
    ),
  loadingDialog(() => tr("shortcuts.title")),
);
const SelectionAreaDialog = defineLazySurface({
  id: "canvas.selection-area",
  load: () => import("./selection/SelectionAreaDialog").then((m) => m.selectionAreaWhenReady()),
  placeholder: { render: loadingDialog(() => tr("rail.select")) },
  focus: {},
  export: "skip",
  retryToast: false,
});

const nodeTypes: NodeTypes = canvasNodeTypes;
const edgeTypes: EdgeTypes = { flow: FlowEdge };
const EDGE_MARKERS = <EdgeMarkers />;

/** Editing: Shift+click and Ctrl/Cmd+click both toggle an item in the selection, as in other tools. */
const MULTI_SELECT_KEYS = ["Shift", "Control", "Meta"];
/** Editing: a plain drag on empty canvas draws the selection box, so only the middle button pans. */
const PAN_MIDDLE = [1];
const HIDE_ATTRIBUTION = { hideAttribution: true };
const NO_NODES: FlowNode[] = [];
const NO_EDGES: DiagramFlowEdge[] = [];
/**
 * React Flow copies a prop that changes identity into its store, and a node handler that does re-renders every node's
 * wrapper: everything handed to <ReactFlow> keeps its identity across the canvas's renders.
 */
const SNAP_GRID: [number, number] = [10, 10];
/** Below this width the inspector waits for a selection: two open side panels leave too little canvas. */
const ROOMY = 1680;
const CRAMPED = 1280;

export type { CanvasHandle } from "./document/useCanvasDocument";

interface Props {
  /** In-memory provenance for a temporary canvas. All privacy gates use these flags. */
  temporaryPrivacy?: CanvasPrivacyState;
  onAllowOnDevice?: (on: boolean) => void;
  transport?: HTMLElement | null;
  bezel?: boolean;
  /** Lab-only room mount, with its own document identity and encrypted recovery. Stable for this canvas's life. */
  room?: EditorRoom;
  slug: string;
  presenting: boolean;
  onExitPresent: () => void;
  onTutorials?: () => void;
  ref?: Ref<CanvasHandle>;
  /** Embed / viewer mode: pan and zoom only; no editing chrome, menus, shortcuts or autosave. */
  readOnly?: boolean;
  /** Show this diagram instead of the slug's stored one (embeds, share-link viewers). */
  initial?: DiagramFile;
  /** Ways in for a blank diagram (the start card). Absent: a plain hint. */
  start?: StartOptions;
  /** Told the title as it's edited (the picker follows it without waiting for the autosave). */
  onTitleChange?: (title: string) => void;
  onExampleCopy?: (source: string, copy: string, title: string) => void;
  copyNotice?: string;
  /** A gallery selection hands keyboard focus to this canvas once it is ready. */
  focusRequest?: number;
  /** The exported HTML viewer (src/export/viewer): read-only, plus the options below. */
  viewer?: CanvasViewerOptions;
}

/** What the exported HTML viewer adds to a read-only canvas. */
export interface CanvasViewerOptions {
  /** Host platforms can prohibit outbound attribution links. Standalone viewers show them by default. */
  attribution?: ViewerAttribution;
  /** Live view is offered (the Live toggle), starting as given: a simulation playing, or off. Absent: it isn't. */
  live?: NonNullable<LiveViewProps["initial"]>;
  /** The wheel pans and Ctrl+wheel zooms, as in the app (a page of its own, not a frame in someone's page). */
  wheel: boolean;
  /**
   * Its own controls, rendered inside the canvas, so they can use React Flow's hooks and the canvas's own
   * overlay-aware Fit view (useCanvasFit).
   */
  controls?: ReactNode;
  /** Told how to drive live view from outside (the host-supplied embed's play, pause, speed and simulation). */
  onLive?: (handle: LiveHandle) => void;
}

export function CanvasView(props: Props) {
  useLocale();
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

// Built-in actions live for the app's lifetime; HMR re-registers them by id.
actionRegistry.register(builtinActions());

function CanvasInner({
  transport,
  slug,
  bezel = false,
  presenting,
  onExitPresent,
  onTutorials,
  ref,
  readOnly = false,
  initial,
  start,
  onTitleChange,
  onExampleCopy,
  copyNotice,
  focusRequest,
  viewer,
  room,
  temporaryPrivacy,
  onAllowOnDevice,
}: Props) {
  const locale = useLocale();
  const settings = useSettings();
  const { theme, nodeVariant, edgeStyle } = settings;
  const toolSurface = useToolSurface();
  const dock = useWorkbenchDock();
  const { screenToFlowPosition, getNode, getNodes } = useReactFlow<FlowNode, DiagramFlowEdge>();
  const store = useStoreApi<FlowNode, DiagramFlowEdge>();
  const wrapper = useRef<HTMLDivElement>(null);
  const [caption, setCaption] = useState<HTMLDivElement | null>(null);
  const [localTransport, setLocalTransport] = useState<HTMLDivElement | null>(null);
  useNoCanvasTextSelection(wrapper);
  /** The pointer over the canvas (client coords), for "T adds text here" and Ctrl+V. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  /** The node under the pointer (Shift+2 with nothing selected zooms to it). */
  const hovered = useRef<string | undefined>(undefined);

  const {
    original,
    flow,
    originalJson,
    loadedJson,
    collapsed: opensCollapsed,
    identity,
  } = useDocumentLoad(initial, slug);
  // A file that opens collapsed is drawn so from its first paint: its whole diagram never flashes by.
  use(summaryNeeded(opensCollapsed));
  const [meta, setMeta] = useState<DiagramMeta>(flow.meta);
  const [nodes, setNodes, applyNodesChange] = useNodesState<FlowNode>(flow.nodes);
  useEffect(() => {
    if (
      flow.nodes.some(
        (node) =>
          node.type === "annotation" &&
          (node.data.kind === "text" || node.data.kind === "note") &&
          node.data.text.trim(),
      )
    )
      preloadMarkdown();
  }, [flow.nodes]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<DiagramFlowEdge>(flow.edges);
  const [modified, setModified] = useState(loadedJson !== originalJson);
  const [bootstrapFit] = useState(() => flow.nodes.some((n) => !n.hidden));
  const [prefs, setPref] = useEditorPrefs();
  const [sheetResize, setSheetResize] = useState(0);
  // Live mode and narrow windows fold the side panels away by default; opening one by hand wins.
  const [live, setLive] = useState(false);
  const [livePanelOpen, setLivePanelOpen] = useState(false);
  // `nodes` and `edges` are the document. What's drawn is a summary of it while boundaries are collapsed: React Flow,
  // the camera, the keyboard and the pointer work with `drawn`; commands, history and saving never do.
  const drawn = useSummary(nodes, edges, opensCollapsed, meta.direction ?? "LR", locale, settings);
  const { summary } = drawn;
  const onNodesChange = useShapeResize(
    useMemo(() => drawn.measuring(applyNodesChange), [drawn.measuring, applyNodesChange]),
  );
  useCaptionContrast(wrapper, drawn.nodes, theme, meta.color);
  const canOpenInspector = !readOnly && !presenting && !viewer;
  const liveHandle = useRef<LiveHandle | null>(null);
  const onViewerLive = viewer?.onLive;
  const receiveLiveHandle = useCallback(
    (handle: LiveHandle) => {
      liveHandle.current = handle;
      onViewerLive?.(handle);
    },
    [onViewerLive],
  );
  const [openedByHand, setOpenedByHand] = useState({ live, palette: false, inspector: false });
  if (openedByHand.live !== live) setOpenedByHand({ live, palette: false, inspector: false });
  const [narrow, setNarrow] = useState(() => window.innerWidth < ROOMY);
  // Below CRAMPED, an open AI panel keeps the inspector folded to its rail until opened by hand.
  const [cramped, setCramped] = useState(() => window.innerWidth < CRAMPED);
  const aiDock = useAiDock();
  useLayoutEffect(() => {
    if (aiDock.open) workbenchDock.show("ai");
  }, [aiDock.open]);
  useLayoutEffect(() => () => workbenchDock.close(), []);
  useEffect(() => {
    const onResize = () => {
      setNarrow(window.innerWidth < ROOMY);
      setCramped(window.innerWidth < CRAMPED);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [editing, setEditing] = useState<InlineEdit | null>(null);
  const [inspectorFocus, setInspectorFocus] = useState<
    { name: string; seq: number; caret?: "end"; target?: string; text?: string } | undefined
  >();
  const inspectorFocusDone = useRef(0);
  const inspectorFocusSeq = useRef(0);
  const takeInspectorFocus = useCallback((seq: number) => {
    if (inspectorFocusDone.current === seq) return false;
    inspectorFocusDone.current = seq;
    // Keep explicit cache reveals consumed across remounts, like the upgrade preview.
    setInspectorFocus((f) =>
      f?.seq === seq && (f.name === "autoscaling-upgrade-preview" || f.name === "cache-add-rule")
        ? { ...f, name: "" }
        : f,
    );
    return true;
  }, []);
  const [inspectorRequest, requestInspector] = useState(0);
  const openInspector = useCallback(
    (field?: string, caret?: "end", target?: string, text?: string) => {
      activateDock("properties");
      requestInspector((revision) => revision + 1);
      liveHandle.current?.session?.closePanel();
      // A floating trace may fold Properties automatically; an explicit
      // Properties command still opens it while that trace remains available.
      setLivePanelOpen(false);
      setPref("inspector", true);
      setOpenedByHand((o) => ({ ...o, inspector: true }));
      if (field) setInspectorFocus({ name: field, seq: ++inspectorFocusSeq.current, caret, target, text });
      else setInspectorFocus(undefined);
    },
    [setPref],
  );
  /** A node just made connected, while it's being named: the inspector names its connection too. */
  const [naming, setNaming] = useState<{ node: string; edge: string } | null>(null);
  /** Names a node, connection or boundary in the inspector (set below, once the editor exists). */
  const rename = useRef<(t: RenameTarget) => void>(() => {});
  // A tutorial's sandbox is coached: the canvas's own first-time tips stay quiet (the tutorial says it).
  const coached = slug === TUTORIAL_SLUG;
  const { startDismissed, setStartDismissed, hintSeen, dismissHint } = useChromeHint(readOnly || coached);
  // Going live counts as having found the live view (so the first-run hint retires).
  const onLiveChange = useCallback(
    (on: boolean) => {
      setLive(on);
      if (on) {
        setEditing(null);
        dismissHint();
      }
    },
    [dismissHint],
  );
  const tipsEnabled = !live && !readOnly && !editing;
  const {
    tips: nodeTips,
    show: showTip,
    hide: hideTip,
    dismissOnMove,
    resting: restingPointer,
  } = useNodeTooltip(tipsEnabled, pointer);
  useNodeTipKeyboard(
    wrapper,
    (id) => {
      const n = nodes.find((x) => x.id === id);
      return n?.type === "diagram"
        ? {
            nodeId: n.id,
            label: n.data.label || n.id,
            sublabel: n.data.sublabel,
            stencil: n.data.stencil,
            description: n.data.description,
          }
        : null;
    },
    showTip,
    hideTip,
  );

  // Menus, dialogs and keyboard focus open and move through one controller (it tells the camera of menus).
  const {
    controller: interaction,
    state: interactionState,
    setOrder,
  } = useInteractionCore<CanvasSurface>(wrapper, store, drawn.nodes, drawn.edges);
  const surface = interactionState.menu;
  const menu =
    surface && surface.kind !== "dialog" && surface.payload && "items" in surface.payload ? surface.payload : null;
  const menuSeq = surface?.seq;
  const selectionCatalog = useSurfaceCatalogs(["selection"], !!menu?.selectionTools);
  const menuItems = useCanvasMenuItems(menu, locale, selectionCatalog);
  const selectionAreaOpen = surface?.kind === "dialog" && !!surface.payload && "area" in surface.payload;
  const shortcutsOpen = surface?.kind === "dialog" && !selectionAreaOpen;
  const showShortcuts = useCallback(() => void interaction.openMenu("dialog", null), [interaction]);
  const closeShortcuts = useCallback(() => interaction.closeMenu("escape"), [interaction]);
  const closeMenu = useCallback(
    (reason: "pick" | "escape" | "outside" | "scroll" | "blur" | "resize") => interaction.closeMenu(reason, menuSeq),
    [interaction, menuSeq],
  );
  /** A pan by hand closes menus (React Flow's move start with an event). */
  const closeMenuOnPan = useCallback(() => interaction.closeMenu("scroll"), [interaction]);
  const [announcement, setAnnouncement] = useState({ text: "", seq: 0 });
  const snapshot = useMemo<CanvasSnapshot>(() => ({ meta, nodes, edges }), [meta, nodes, edges]);
  const selectionTool = useRef<(command: SelectionCommand) => boolean>(() => false);
  const libraryPrivacy = usePrivacyFlags(slug);
  const [roomPrivate, setRoomPrivate] = useState(false);
  const privacyFlags = useMemo(
    () => ({
      ...libraryPrivacy,
      ...temporaryPrivacy,
      private: libraryPrivacy.private || temporaryPrivacy?.private || roomPrivate,
    }),
    [libraryPrivacy, temporaryPrivacy, roomPrivate],
  );
  /** A peer's change arrived: the camera hears of it (set up with the camera, below). */
  const onRemote = useRef(() => {});
  /** Undo and Redo chose a selection: keyboard focus follows it (set up with the keyboard selection, below). */
  const onHistoryStep = useRef((_direction: "undo" | "redo", _selection: FlowSelection) => {});
  const history = useHistory(
    snapshot,
    (s, remote) => {
      const active = document.activeElement;
      const root = wrapper.current?.closest('[data-testid="canvas-view"]');
      const originatedHere = remote && active && root?.contains(active);
      const removed =
        originatedHere &&
        remoteTargetRemoved(snapshot, s, {
          inspector: !!active.closest('[data-testid="inspector"]'),
          id:
            active.closest("[data-id]")?.getAttribute("data-id") ??
            active.closest('[data-testid="inspector"]')?.getAttribute("data-inspector-target") ??
            undefined,
        });
      // What had focus in this canvas may go with a peer's change: the canvas takes it, and says why (R1).
      if (originatedHere)
        interaction.dispatch({ type: "document.replaced", active }, (focused) => {
          if (focused)
            setAnnouncement((a) => ({
              text: removed ? tr("collab.targetRemoved") : tr("collab.controlRemoved"),
              seq: a.seq + 1,
            }));
        });
      if (remote) {
        const gesture = interaction.gesture;
        if (
          gesture &&
          gestureTargetRemoved(gesture.preview, new Set(s.nodes.map((n) => n.id)), new Set(s.edges.map((e) => e.id)))
        )
          interaction.endGesture(gesture.seq, "remote");
        onRemote.current();
        // A context menu on something a peer deleted closes (M7): its commands would act on nothing.
        const open = interaction.getSnapshot().menu;
        if (
          open?.kind === "context" &&
          targetRemoved(open.payload && "targets" in open.payload ? open.payload.targets : undefined, s)
        ) {
          // The menu is portalled outside the canvas, so R1's announcement above can't have said why.
          const focusedMenu = !!document.activeElement?.closest(".cm");
          interaction.closeMenu("remote", open.seq);
          if (focusedMenu) setAnnouncement((a) => ({ text: tr("collab.targetRemoved"), seq: a.seq + 1 }));
        }
      }
      if (!remote) setEditing(null);
      else setEditing((current) => (current && !s.nodes.some((n) => n.id === current.id) ? null : current));
      setMeta(s.meta);
      setNodes(s.nodes);
      setEdges(s.edges);
    },
    (direction, selection) => {
      const source = currentObservationSource();
      if (source) observationPorts.history.publish({ ...source, action: direction });
      onHistoryStep.current(direction, selection);
    },
    room,
    privacyFlags,
  );
  const { beginGesture, endGesture } = history;

  const saveRevision = [history.stateKey, ...drawn.ids].join("\n");
  const { latest, exampleCopyFailed, flushSave } = useDocumentSave({
    meta,
    nodes,
    edges,
    collapsed: drawn.ids,
    slug,
    saveRevision,
    loadedJson,
    originalJson,
    onExampleCopy,
    readOnly,
    room,
    identity,
    renameHistoryTitle: history.renameTitle,
    original,
    setMeta,
  });
  const firstExampleEdit = onExampleCopy !== undefined;

  const {
    whenReady,
    openingFitDone,
    controller,
    interruptFit,
    fit,
    reset: resetView,
    zoom100,
    zoomToSelection,
    zoomedByButton,
    dragStarted,
  } = useCameraCore(wrapper, drawn.nodes, drawn.edges, `${theme}:${nodeVariant}:${locale}`, {
    style: edgeStyle,
    direction: meta.direction ?? "LR",
  });
  useInteractionCamera(interaction, controller);
  // A peer's change never moves the view: the camera hears it and decides nothing (C1).
  useLayoutEffect(() => {
    onRemote.current = () => controller.dispatch({ type: "remote.changed", kind: "doc" });
  }, [controller]);
  // The room's canvas replaced a joiner's wait: it takes the keyboard only if that went with the wait (W2).
  useEffect(() => {
    if (room) interaction.dispatch({ type: "room.ready" });
  }, [room, interaction]);
  // Privacy: the diagram's provenance (Private switch, local-only example), re-read when the library changes.
  const privacyNow = () => privacyOf({ ...privacyFlags, editor: { getDiagram: () => fromFlow(meta, nodes, edges) } });
  const documentId = getDiagramIdentity(slug);
  const editor = useEditor({
    newId: room ? (base) => room.newId(base) : undefined,
    getNodes: () => nodes,
    getEdges: () => edges,
    slug,
    editing: !readOnly && !presenting && !live,
    isPrivate: () => privacyNow() !== null,
    documentKey: history.stateKey,
    documentId,
    makePrivate: () => {
      if (room || setDiagramPrivate(slug, true)) {
        if (room) setRoomPrivate(true);
        notify(tr("chrome.pastedFromAPrivateDiagramSoThisOneIsPrivate"), {
          kind: "info",
        });
        return true;
      }
      notify(tr("chrome.thatCameFromAPrivateDiagramPasteItIntoOne"), {
        kind: "error",
      });
      return false;
    },
    meta,
    setMeta,
    setNodes,
    setEdges,
    // An Undo toast offers to reverse one change: once anything else undoes or redoes, it would reverse another.
    history: {
      ...history,
      undo: () => {
        toast.dismissUndo();
        history.undo();
      },
      redo: () => {
        toast.dismissUndo();
        history.redo();
      },
    },
    prefs: { ...prefs, inspector: dock.value !== "closed" },
    setPref: (key, value) => {
      setPref(key, value);
      if (key === "inspector") {
        if (value) activateDock(workbenchDock.get().last);
        else closeWorkbenchDock();
      }
    },
    setEditing: (target) => {
      if (readOnly || live || presenting) return;
      interaction.annotating(target?.id ?? null);
      setEditing(target);
    },
    rename: (t) => rename.current(t),
    openInspector,
    showShortcuts,
    viewCenter: () => {
      const r = wrapper.current?.getBoundingClientRect();
      return r ? screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
    },
    pointer: () => (pointer.current ? screenToFlowPosition(pointer.current) : undefined),
    edgeMarks: () => edgeMarks(wrapper.current),
    fit,
    zoom100,
    afterMeasured: whenReady,
    nodeSize: getNodeVariant(nodeVariant).size,
    zoomTo: zoomToSelection,
    hovered: () => hovered.current,
    focusedNode: () => interaction.state.roving,
    reveal: (id) =>
      id
        ? controller.whenSelectionMeasured(() =>
            controller.dispatch({ type: "reveal.requested", cause: "placement", scope: { kind: "nodes", ids: [id] } }),
          )
        : revealSelection(),
    announceSelection: (text) => setAnnouncement((a) => ({ text, seq: a.seq + 1 })),
    selectionTool: (command) => {
      if (!editGestures) return false;
      const identity = editor.getDocumentVersion().identity;
      return interaction.selectionWhenReady(
        surfaceCatalogs(["selection"]),
        () => editor.getDocumentVersion().identity === identity && selectionTool.current(command),
        () => notify(tr("ai.loadFailed")),
      );
    },
    openSelectionArea: () => {
      if (editGestures) interaction.openMenu("dialog", { area: true });
    },
    nameNew: (make, fallback) => nameNew.current(make, fallback),
    summary: readOnly ? undefined : drawn.control,
    flushSave: (diagram) => {
      const mod = flushSave(diagram);
      if (mod !== undefined) setModified(mod);
    },
  });

  /** Alt+arrow and Alt+Shift+arrow (set below, once the flows they open are defined). */
  const grow = useRef<(from: string, toward: Toward, clone: boolean) => void>(() => {});
  /** Tab, Shift+Tab, Ctrl+Alt+arrows and Ctrl+Alt+] / [ (set below). */
  const navigate = useRef<
    (step: NavStep, from: EventTarget | null, extend?: boolean, target?: SelectionTarget) => boolean
  >(() => false);
  /** Stops Run simulations, if it's playing (set once the checks are, below): true if it was. */
  const stopSimulations = useRef<() => boolean>(() => false);
  useCanvasShortcuts(editor, {
    enabled: !shortcutsOpen && !readOnly,
    canRename: canOpenInspector,
    canEscape: () => !interaction.readouts?.get(),
    canRenameEnter: () => !liveHandle.current?.session?.controller.getState().run?.waiting,
    onEscape: () => {
      // Esc backs out one level: a menu, the selection, then simulations playing, then the Checks card.
      const sel = editor.getSelection();
      // Inside the card, the card handles Esc itself (a finding's options first, then the card).
      const inCard = !!document.activeElement?.closest('[data-testid="checks-card"]');
      if (
        !inCard &&
        !interaction.menu &&
        checksPanel.isOpen() &&
        !sel.nodeIds.length &&
        !sel.edgeIds.length &&
        !sel.groupIds.length &&
        !stopSimulations.current()
      )
        checksPanel.close();
      interaction.closeMenu("escape");
    },
    live,
    onGrow: (from, toward, clone) => grow.current(from, toward, clone),
    onNavigate: (step, from) => navigate.current(step, from),
    keepFocus: (from) => interaction.dispatch({ type: "escape", from }),
  });
  // The command palette (Ctrl/Cmd+K) acts on this canvas while it's mounted and editable.
  const hostRevision = useMemo(() => ({ nodes, edges, meta }), [nodes, edges, meta]);
  const readInspectorDiagram = useMemo(
    () =>
      Object.assign(() => fromFlow(meta, nodes, edges), {
        // Analysis can compare immutable inputs before paying for a saved-file snapshot.
        inputs: () => hostRevision,
      }),
    [meta, nodes, edges, hostRevision],
  );

  // ---------------------------------------------------------------- architecture checks
  // They run after edits pause, in idle time, off the main thread (checks/useChecks.ts). Editing only: no count
  // and no card in live view, presenting, an embed or the exported HTML viewer (read-only, and its build stubs the
  // checks out: scripts/interactive-viewer.ts). Private diagrams are checked like any other (it's local).
  const checksOn = !readOnly && !viewer && !presenting && !live;
  useEffect(() => {
    checksPanel.setAvailable(checksOn);
    return () => checksPanel.setAvailable(false);
  }, [checksOn]);
  const commented = useCommentsUsed() || !!meta.comments;
  const checksCard = useChecksPanel().open;
  const checks = useChecks({
    source: () => ({ documentId, identity: editor.getDocumentVersion().identity }),
    enabled: checksOn,
    revision: hostRevision,
    read: () => editor.getDiagram(),
    nodeCount: nodes.length,
    cardOpen: checksCard,
    content: hostRevision,
  });
  useEffect(() => {
    const report = () =>
      publishDockObservation({
        documentId,
        identity: editor.getDocumentVersion().identity,
        tab: dock.value,
        snap: dock.snap,
        live,
        presenting,
        view: controller.state.view,
      });
    report();
    return controller.subscribe(report);
  }, [documentId, editor, dock.value, dock.snap, live, presenting, controller]);
  useEffect(() => {
    stopSimulations.current = checks.stopSimulations;
  }, [checks]);
  const allowOnDevice = useCallback(
    (on: boolean) => {
      if (onAllowOnDevice) onAllowOnDevice(on);
      else void setOnDeviceAllowed(slug, on);
    },
    [slug, onAllowOnDevice],
  );
  // Only development builds read content for privacy (privacyOf); production reads provenance alone.
  const privacy = privacyOf({
    ...privacyFlags,
    ...(import.meta.env.DEV ? { diagram: fromFlow(meta, nodes, edges) } : {}),
  });
  /** The palette went to a node, or added one (P1, P2). */
  const focusFromPalette = useCallback(
    (id: string, placed: boolean) =>
      interaction.dispatch({ type: "selection.changed", cause: "palette", target: { kind: "node", id }, placed }),
    [interaction],
  );
  const goTo = useCallback(
    (id: string, opened: boolean) =>
      opened ? void controller.whenSelectionMeasured(() => controller.goTo(id)) : controller.goTo(id),
    [controller],
  );
  const openPicker = useCallback<NonNullable<import("../palette/host").CanvasHost["openPicker"]>>(
    (menu) => {
      const rect = wrapper.current?.getBoundingClientRect();
      if (!rect) return;
      interaction.openMenu(
        "context",
        {
          ...menu,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        },
        { via: "keyboard", platform: platform() },
      );
    },
    [interaction],
  );
  const canUndo = editor.canUndo(history.canUndo);
  const canRedo = editor.canRedo(history.canRedo);
  useCanvasHost(editor, {
    live,
    presenting,
    canUndo,
    canRedo,
    enabled: !readOnly,
    localOnly: privacy === "local-only",
    private: !!privacyFlags.private,
    onDevice: !!privacyFlags.onDevice,
    allowOnDevice,
    documentId,
    revision: hostRevision,
    goTo,
    focus: focusFromPalette,
    openPicker,
    uncover: drawn.uncover,
  });
  useEffect(() => {
    room?.observe?.({ documentId, identity: editor.getDocumentVersion().identity });
  }, [room, documentId, editor]);

  useAutosave({
    saveRevision,
    readOnly,
    flushSave,
    firstExampleEdit,
    exampleCopyFailed,
    latest,
    conversationIdentity: initial ? undefined : documentId,
    setModified,
  });

  useDocumentHandle({
    ref,
    meta,
    nodes,
    edges,
    collapsed: drawn.ids,
    flushSave,
    editor,
    room,
    privacy,
    setModified,
    onTitleChange,
  });

  useEffect(() => {
    // Dialog teardown first restores its opener; move to the destination after that cleanup (C1).
    if (focusRequest !== undefined) interaction.dispatch({ type: "canvas.requested" });
  }, [focusRequest, interaction]);

  // Presenting hides the button that started it: focus goes to the canvas, not the page, so the keys (Esc, L,
  // Space) and the next Tab start from there (C2).
  useEffect(() => {
    if (presenting) interaction.dispatch({ type: "presenting" });
  }, [presenting, interaction]);

  useModeFit(controller, presenting, live, readOnly);
  const { card, cardCovers, checksTop } = useChromeOverlays(wrapper, checksOn && checksCard, !bezel || presenting);

  // Your own diagrams have no "original" worth going back to: the edits are the diagram (and undo
  // covers mistakes). Examples and shared diagrams keep "Edited, reset".
  const ownDiagram = isLibrarySlug(slug) || slug === DRAFT_SLUG || coached;
  /** Reset is a normal (undoable) edit. */
  const reset = useCallback(() => {
    const f = toFlow(original);
    setMeta(f.meta);
    setNodes(f.nodes);
    setEdges(f.edges);
    resetView();
  }, [original, setNodes, setEdges, resetView]);

  // Editing gestures (D4, D5): a drag on empty canvas draws the selection box, the wheel pans, and
  // Space+drag or the middle button pan. Live view, presentation and embeds keep drag-to-pan.
  const editGestures = !readOnly && !live && !presenting;
  /** Positions in a summary are computed: nothing is dragged, connected or added there (summary/lock.ts). */
  const placing = editGestures && !summary;
  useLayoutEffect(() => {
    if (!editGestures && selectionAreaOpen) interaction.closeMenu("unmount", surface?.seq);
  }, [editGestures, selectionAreaOpen, interaction, surface?.seq]);

  // Live's property sheet remains editable; its other gesture gates stay separate.

  const summaryControl = drawn.control;

  const isValidConnection: IsValidConnection<DiagramFlowEdge> = useCallback((c) => c.source !== c.target, []);

  const { revealSelection } = useRevealSelection(controller);
  const summaryHost = useSummaryHost(drawn, editor, controller, interaction, setAnnouncement);

  const [renameIn, pickNamed, nameNew] = useCanvasNaming(
    canOpenInspector,
    editor,
    openInspector,
    setEditing,
    setNaming,
    rename,
    history,
    interaction,
    revealSelection,
  );

  const [growTo, cloneTo, growFromChip] = useQuickAddPlacement(
    readOnly,
    live,
    presenting,
    meta,
    editor,
    getNode,
    wrapper,
    hideTip,
    setEditing,
    store,
    controller,
    pickNamed,
    menu,
    interaction,
  );
  const revealIds = useRevealIds(controller, editor, drawn.uncover);
  const checksHost = useMemo(
    () => ({
      editor,
      reveal: revealIds,
      choose: growFromChip,
      hover: checks.setHot,
      open: () => checksPanel.open(),
      returnFocus: () => {
        // A fix can switch tabs before its requested field mounts. That destination owns focus.
        if (inspectorFocusSeq.current > inspectorFocusDone.current) return;
        interaction.dispatch({ type: "dialog.closed", dialog: "checks", opener: checksPanel.opener() });
      },
    }),
    [editor, revealIds, growFromChip, checks, interaction],
  );
  useLayoutEffect(() => {
    grow.current = (from, toward, clone) => (clone ? cloneTo(from, toward) : growTo(from, toward));
  });

  const [annotationKindOf, onConnectStart, onConnectEnd, onConnect, onClickConnectEnd, onClickConnectStart] =
    useConnectionPlacement(
      getNode,
      hideTip,
      wrapper,
      !editGestures,
      live,
      editor,
      screenToFlowPosition,
      pickNamed,
      interaction,
    );

  const { contain: containRef, boxBase: boxBaseRef } = useBoxSelection({
    editGestures,
    store,
    setNodes,
    setEdges,
    selecting: interaction.selecting,
  });

  const [
    guideLayer,
    handleNodesChange,
    handleEdgesChange,
    onEdgeDoubleClick,
    onNodeDragStart,
    onNodeDragStop,
    insertHover,
  ] = useDragPlacement(
    store,
    prefs,
    editGestures,
    onNodesChange,
    onEdgesChange,
    beginGesture,
    endGesture,
    rename,
    edgeStyle,
    meta,
    nodeVariant,
    screenToFlowPosition,
    wrapper,
    editor,
    dragStarted,
    hideTip,
    interaction,
  );

  useEffect(
    () =>
      commentsPanel.setHere(() => {
        const r = wrapper.current?.getBoundingClientRect();
        return screenToFlowPosition(
          pointer.current ?? (r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: 0, y: 0 }),
        );
      }),
    [screenToFlowPosition],
  );
  const spaceHeld = usePanKeys(wrapper, editGestures, interaction);

  const [onPaneContextMenu, onNodeContextMenu, openEdgeMenu, onEdgeContextMenu, onSelectionContextMenu] =
    useCanvasContextMenus(
      editor,
      screenToFlowPosition,
      readOnly,
      live,
      hideTip,
      hintSeen,
      dismissHint,
      setEditing,
      interaction,
    );

  // The handlers below keep their identity across renders (see SNAP_GRID): a new node handler re-renders every node.
  const { onMoveStart, onMove } = useMoveHandlers(controller, dismissOnMove, closeMenuOnPan);
  /** The inline edit as of the last render, for the hover handler (which keeps its identity). */
  const editingNow = useRef(editing);
  useLayoutEffect(() => {
    editingNow.current = editing;
  });
  const onNodeMouseEnter: NodeMouseHandler<FlowNode> = useCallback(
    (e, node) => {
      hovered.current = node.type === "boundary" ? undefined : node.id;
      // A moving canvas can carry a different card under a stationary pointer.
      if (restingPointer(e)) return;
      if (node.type === "diagram" && !editingNow.current)
        showTip(e.currentTarget as Element, {
          nodeId: node.id,
          label: node.data.label || node.id,
          sublabel: node.data.sublabel,
          stencil: node.data.stencil,
          description: node.data.description,
        });
    },
    [showTip, restingPointer],
  );
  const onNodeMouseLeave: NodeMouseHandler<FlowNode> = useCallback(
    (e) => {
      hovered.current = undefined;
      if (!restingPointer(e)) hideTip();
    },
    [restingPointer, hideTip],
  );

  const onPaneDoubleClick = useMemo(
    () => paneQuickAdd(readOnly, screenToFlowPosition, interaction, pickNamed, editor),
    [readOnly, screenToFlowPosition, interaction, pickNamed, editor],
  );

  const [onRailDragOver, endRailDrop, onDrop] = useRailPlacement(
    placing,
    insertHover,
    annotationKindOf,
    screenToFlowPosition,
    nodeVariant,
    interaction,
    editor,
    revealSelection,
  );

  // ---------------------------------------------------------------- derived

  const direction = meta.direction ?? "LR";
  const [settleText, boundaryResized] = usePlacementSettling(editor);
  const ui = useMemo<DiagramUi>(
    () => ({
      theme,
      canvasColor: meta.color,
      direction,
      presenting,
      editing,
      setEditing: editGestures ? setEditing : () => {},
      annotationCommands: editGestures ? editor : undefined,
      rename: canOpenInspector ? renameIn : undefined,
      nodeDoubleClick: canOpenInspector
        ? (nodeId) =>
            interaction.nodeDoubleClick(nodeId, (field) => {
              setEditing(null);
              setNaming(null);
              editor.select({ nodeIds: [nodeId] });
              openInspector(field, undefined, nodeId);
            })
        : undefined,
      openDoc: canOpenInspector
        ? (nodeId: string) => {
            setEditing(null);
            editor.select({ nodeIds: [nodeId] });
            openInspector(undefined, undefined, nodeId);
          }
        : undefined,
      openEdgeMenu,
      settleText: editGestures ? settleText : undefined,
      grow: placing ? growFromChip : undefined,
      reconnect: placing ? editor.reconnectEdge : undefined,
      reshape: placing ? editor.updateEdge : undefined,
      fixed: !!summary,
      expand: (id) => summaryControl.run("expand", id),
      collapse: canOpenInspector ? (id) => summaryControl.run("collapse", id) : undefined,
      announce: (text) => setAnnouncement((a) => ({ text, seq: a.seq + 1 })),
      boundaryResized: placing ? boundaryResized : undefined,
    }),
    [
      theme,
      meta.color,
      direction,
      presenting,
      editing,
      openEdgeMenu,
      settleText,
      editGestures,
      placing,
      summary,
      summaryControl,
      canOpenInspector,
      growFromChip,
      editor,
      renameIn,
      interaction,
      openInspector,
      boundaryResized,
    ],
  );
  // Read-only (embed) hides the same chrome as presenting, without the presentation sizing.
  const hideChrome = presenting || readOnly;
  const {
    diagramNodes,
    groupNodes,
    annotationNodes,
    selectedNodes,
    selectedAnnotations,
    selectedGroups,
    selectedEdges,
    nothingSelected,
    soleId,
  } = useSelectionSummary(nodes, edges);
  const inspectorFindings = useMemo(
    () => (soleId && checksOn ? <SelectionFindings store={checks} id={soleId} host={checksHost} /> : undefined),
    [soleId, checksOn, checks, checksHost],
  );
  // Below ROOMY an open AI panel folds the stencils to their rail too, as live view does: at 1440 the
  // dock, the stencils and the inspector's rail left the diagram 780 px.
  const paletteHidden = !settings.libraryPinned && toolSurface !== "library";
  const dockSelection = JSON.stringify(
    [...selectedNodes, ...selectedGroups, ...selectedEdges, ...selectedAnnotations].map((item) => item.id),
  );
  const { empty: settledEmpty, key: settledKey } = useSettledSelection({
    wrapper,
    editGestures,
    controller,
    nothingSelected,
    selectionKey: dockSelection,
    // Once Properties is open, another selection already renders its new content.
    // Track identity only while it can switch tabs; no extra canvas commit per click.
    trackSelectionKey: dock.value !== "properties",
  });
  const inspectorHidden = dock.value === "closed" || (livePanelOpen && dock.value === "properties");
  const selectedForDock = useRef("");
  useLayoutEffect(() => {
    if (settledEmpty) {
      const hadSelection = !!selectedForDock.current;
      selectedForDock.current = "";
      if (hadSelection && dock.value === "properties" && !openedByHand.inspector) {
        if (aiDock.open) activateDock("ai");
        else workbenchDock.close();
      }
      return;
    }
    if (settledKey === selectedForDock.current) return;
    selectedForDock.current = settledKey;
    // Live's keyboard reading order already offers a focused readout. An explicit
    // Properties action still opens the dock; traversal alone keeps that reading path.
    if (live && interaction.selectionCause === "keyboard") return;
    if (
      dock.value === "ai" &&
      (interaction.selectionCause === "programmatic" ||
        interaction.selectionCause === "undo" ||
        interaction.selectionCause === "redo")
    )
      return;
    if (!checksPanel.isOpen()) activateDock("properties");
  }, [settledEmpty, settledKey, dock.value, openedByHand.inspector, aiDock.open, live, interaction]);
  const { checksMounted } = usePaneCamera(controller, {
    paletteHidden,
    aiDock,
    inspectorHidden,
    sheetResize,
    sheetSnap: dock.snap,
    inspectorPref: prefs.inspector,
    inspectorByHand: openedByHand.inspector,
    livePanelOpen,
    narrow,
    cramped,
    nodes: drawn.nodes,
    edges: drawn.edges,
    inspectorRequest,
    nothingSelected,
    live,
    presenting,
  });
  const selectionKey = useSelectionEvents(interaction, nodes, edges, editing?.id ?? null);
  // In a room, the others see what this person selects (outlines in their colour; never their own selection).
  const presence = room?.presence;
  useEffect(() => presence?.setSelection(JSON.parse(selectionKey) as string[]), [presence, selectionKey]);
  // The pointer, for the others: the latest position, converted (one geometry read) at the cursor's own pace and
  // never snapped to the grid.
  const cursorScreen = useRef<{ x: number; y: number } | null>(null);
  const cursorTimer = useRef<number | undefined>(undefined);
  const sendCursor = useCallback(
    (at: { x: number; y: number } | null) => {
      if (!presence) return;
      // A place in a summary is no place in the diagram the others see.
      if (summary) at = null;
      cursorScreen.current = at;
      if (!at) {
        window.clearTimeout(cursorTimer.current);
        cursorTimer.current = undefined;
        return presence.setCursor(undefined);
      }
      if (cursorTimer.current !== undefined) return;
      cursorTimer.current = window.setTimeout(() => {
        cursorTimer.current = undefined;
        const latest = cursorScreen.current;
        if (latest) presence.setCursor(screenToFlowPosition(latest, { snapToGrid: false }));
      }, COLLAB_CURSOR_MS);
    },
    [presence, summary, screenToFlowPosition],
  );
  useEffect(() => () => window.clearTimeout(cursorTimer.current), []);
  // A peer's presence never moves the view: the camera hears it and decides nothing (C1).
  const presenceChanged = useCallback(
    () => controller.dispatch({ type: "remote.changed", kind: "presence" }),
    [controller],
  );
  // Stable, so the memoized stencil rail skips the canvas's frequent renders (drag, select, zoom).
  const togglePalette = useCallback(() => {
    settings.set("libraryPinned", !settings.libraryPinned);
    tools.open("closed");
  }, [settings]);
  const addFromPalette = useAddFromPalette(editor, live, interaction);
  const viewerDiagram = useMemo(
    () => (readOnly ? fromFlow(meta, nodes, edges) : undefined),
    [readOnly, meta, nodes, edges],
  );
  const anchorLabel = useMemo(() => {
    if (selectedNodes.length + selectedAnnotations.length + selectedGroups.length + selectedEdges.length !== 1)
      return undefined;
    const n = selectedNodes[0];
    if (n) return n.data.label || n.id;
    const a = selectedAnnotations[0];
    return a && isConnectable(a.data.kind) ? annotationTitle(a.data) : undefined;
  }, [selectedNodes, selectedAnnotations, selectedGroups, selectedEdges]);
  useEffect(() => railAnchor.set(live || hideChrome ? undefined : anchorLabel), [live, hideChrome, anchorLabel]);
  useEffect(() => () => railAnchor.set(undefined), []);
  const annotateFromPalette = useAnnotateFromPalette(editor, interaction);
  useLayoutEffect(() => {
    if (hideChrome) return;
    return tools.connect({
      live,
      pinned: !!settings.libraryPinned,
      checks,
      select: () => {
        editor.clearSelection();
        interaction.dispatch({ type: "tool.focus", cause: "select" });
      },
      shortcuts: showShortcuts,
    });
  }, [hideChrome, live, settings.libraryPinned, checks, editor, showShortcuts, interaction]);
  useLayoutEffect(() => {
    if (toolSurface === "library") interaction.dispatch({ type: "tool.focus", cause: "library" });
  }, [toolSurface, interaction]);
  useEffect(() => {
    if (toolSurface === "closed") return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !target.closest(
          '[data-testid="palette"], [data-testid="palette-annotate-flyout"], [data-testid="rail-add"], [data-testid="rail-annotate"]',
        )
      )
        tools.open("closed");
    };
    const detachEscape = interaction.attachEscape(() => {
      if (document.querySelector<HTMLInputElement>('[data-testid="palette-search"]:focus')?.value) return false;
      tools.open("closed");
      const target = document.querySelector<HTMLElement>(
        toolSurface === "library" ? '[data-testid="rail-add"]' : '[data-testid="rail-annotate"]',
      );
      interaction.dispatch({ type: "tool.focus", cause: "escape", target: target ?? undefined });
      return true;
    });
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      detachEscape();
    };
  }, [toolSurface, interaction]);
  useEffect(
    () =>
      actionRegistry.register([
        {
          id: "canvas.add-stencil",
          section: "insert",
          targets: ["canvas"],
          paletteOnly: true,
          label: () => tr("command.addStencil"),
          icon: "node-plus",
          run: () => tools.open("library"),
        },
      ]),
    [],
  );

  const labels = useMemo(
    () =>
      new Map([
        ...annotationNodes.map((n): [string, string] => [n.id, annotationTitle(n.data)]),
        ...diagramNodes.map((n): [string, string] => [n.id, n.data.label || n.id]),
        ...groupNodes.map((n): [string, string] => [n.id, n.data.label]),
      ]),
    [diagramNodes, annotationNodes, groupNodes],
  );
  const { ariaNodes, ariaEdges } = useCanvasNavigation({
    nodes: drawn.nodes,
    edges: drawn.edges,
    labels,
    tabNavigation: !readOnly || live,
    direction,
    nodeVariant,
    controller,
    getNodes,
    store,
    editor,
    wrapper,
    revealSelection,
    setEdges,
    navigate,
    onHistoryStep,
    setAnnouncement,
    interaction,
    roving: interactionState.roving,
    setOrder,
    selectionTool,
    editing: editGestures,
  });
  const nodeCount = diagramNodes.length;
  /** Anything drawn: an annotations-only canvas isn't "empty", though there's nothing to simulate. */
  const contentCount = nodeCount + annotationNodes.length;
  const nodeLabel = useCallback((id: string) => labels.get(id) ?? id, [labels]);
  const inspectorCounts = useMemo(
    () => ({ nodes: nodeCount, edges: edges.length, groups: groupNodes.length }),
    [nodeCount, edges.length, groupNodes.length],
  );
  const openSelectionActions = useCallback(
    (button: HTMLElement) => {
      const bounds = button.getBoundingClientRect();
      const selection = editor.getSelection();
      interaction.openMenu(
        "context",
        {
          x: bounds.left,
          y: bounds.bottom,
          label: tr("menu.selectionActions"),
          selectionTools: true,
          items: () => actionRegistry.build({ target: "selection", surface: "inspector", selection, editor }),
        },
        { via: "keyboard", platform: platform() },
      );
    },
    [editor, interaction],
  );
  const inspectorResize = useCallback(() => setSheetResize((revision) => revision + 1), []);
  const inspectorToggle = useCallback(() => {
    interaction.dispatch({ type: "inspector.toggled", cause: "panel" });
    if (inspectorHidden) activateDock(workbenchDock.get().last);
    else closeWorkbenchDock();
    setPref("inspector", inspectorHidden);
    setOpenedByHand((o) => ({ ...o, inspector: inspectorHidden }));
  }, [interaction, setPref, inspectorHidden]);
  const namedNode = selectedNodes[0]?.id;
  const onNamed = useCallback(
    () => setNaming((current) => (current?.node === namedNode ? null : current)),
    [namedNode],
  );
  const diagramColor = meta.color ? resolveAnnotationColor(meta.color).hex : undefined;

  // Document edits change the controlled graph, not its chrome. Reusing these elements also
  // lets React Flow's own memoized children bail out of parent reconciliation.
  const flowChildren = useMemo(
    () => (
      <>
        <ZoomVar host={wrapper} />
        <FrameDetail
          host={wrapper}
          routing={{ style: edgeStyle, direction: meta.direction ?? "LR" }}
          decorate={!readOnly && !presenting}
          chips={!readOnly && !presenting}
        />
        {!readOnly && <ConnectionRadius />}
        {prefs.grid && <DotGrid />}
        {editGestures && <svg ref={guideLayer} className="smart-guides" data-testid="smart-guides" aria-hidden />}
        {editGestures && <LandingOutline />}
        {!hideChrome && !live && (
          <CanvasControls
            editor={editor}
            menus={interaction}
            menu={menu}
            fit={fit}
            zoomedByButton={zoomedByButton}
            history={
              (import.meta.env.DEV || import.meta.env.VITE_E2E === "1") && !bezel ? { canUndo, canRedo } : undefined
            }
          />
        )}
        {!hideChrome && prefs.minimap && contentCount > 0 && <CanvasMinimap />}
        {/* Nothing to simulate on a blank canvas: the Live toggle appears with the first node. */}
        {(nodeCount > 0 || live) && (
          <LiveView
            announce={ui.announce}
            caption={caption}
            transport={transport ?? localTransport}
            readOnly={readOnly}
            initial={viewer?.live}
            onHandle={receiveLiveHandle}
            editor={readOnly ? undefined : editor}
            diagram={viewerDiagram}
            presenting={presenting}
            simulations={meta.simulations}
            planning={meta.planning}
            prices={meta.prices}
            privateDiagram={privacy !== null}
            documentId={documentId}
            onLiveChange={onLiveChange}
            onPanelChange={setLivePanelOpen}
            onSaveDiagram={
              readOnly
                ? undefined
                : (diagram) => {
                    const mod = flushSave(diagram);
                    if (mod !== undefined) setModified(mod);
                  }
            }
          />
        )}
        {viewer?.controls && <CanvasFitContext.Provider value={fit}>{viewer.controls}</CanvasFitContext.Provider>}
        {checksOn && checksCard && <ChecksMarkersView store={checks} summary={summary} />}
        <EdgeMessages meta={meta} graph={summary && { nodes, edges }} />
        {presence && <PresenceLayer presence={presence} onChange={presenceChanged} cardOf={summary?.cardOf} />}
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh translated descendants when the locale changes.
    [
      locale,
      edgeStyle,
      caption,
      transport,
      localTransport,
      bezel,
      canUndo,
      canRedo,
      wrapper,
      readOnly,
      prefs.grid,
      prefs.minimap,
      editGestures,
      guideLayer,
      hideChrome,
      editor,
      interaction,
      menu,
      fit,
      zoomedByButton,
      showShortcuts,
      contentCount,
      nodeCount,
      live,
      viewer,
      receiveLiveHandle,
      viewerDiagram,
      presenting,
      meta,
      privacy,
      documentId,
      onLiveChange,
      flushSave,
      checksOn,
      checksCard,
      checks,
      presence,
      summary,
      presenceChanged,
    ],
  );
  const overlays = useMemo(
    () => (
      <CanvasOverlays
        bezel={bezel && !presenting}
        card={card}
        cardCovers={cardCovers}
        presenting={presenting}
        privacy={privacy}
        hideChrome={hideChrome}
        nodeCount={nodeCount}
        meta={meta}
        checks={checks}
        checksCard={checksCard}
        openingFitDone={openingFitDone}
        modified={modified}
        ownDiagram={ownDiagram}
        reset={reset}
        checksOn={checksOn}
        checksHost={checksHost}
        checksTop={checksTop}
        checksMounted={checksMounted}
        onExitPresent={onExitPresent}
        contentCount={contentCount}
        live={live}
        start={start}
        startDismissed={startDismissed}
        onBlank={() => {
          setStartDismissed(true);
          // A blank canvas starts from the stencil list: open it and put the cursor in its search.
          tools.open("library");
          setOpenedByHand((o) => ({ ...o, palette: true }));
          interaction.dispatch({ type: "start.blank" });
        }}
        paletteHidden={paletteHidden}
        hintSeen={hintSeen}
        dismissHint={dismissHint}
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh translated overlay text when the locale changes.
    [
      locale,
      bezel,
      card,
      cardCovers,
      presenting,
      privacy,
      hideChrome,
      nodeCount,
      meta,
      checks,
      checksCard,
      openingFitDone,
      modified,
      ownDiagram,
      reset,
      checksOn,
      checksHost,
      checksTop,
      checksMounted,
      onExitPresent,
      contentCount,
      live,
      start,
      startDismissed,
      setStartDismissed,
      interaction,
      paletteHidden,
      hintSeen,
      dismissHint,
    ],
  );
  const tips = useMemo(
    () => <NodeTipLayer tips={nodeTips} enabled={tipsEnabled} covered={!!menu} root={wrapper} />,
    [nodeTips, tipsEnabled, menu, wrapper],
  );

  const flowView = useMemo(
    () => (
      <ReactFlow<FlowNode, DiagramFlowEdge>
        fitView={bootstrapFit}
        fitViewOptions={presenting ? FIT_PRESENT : FIT}
        // Focus brings a node into view clear of the chrome (revealFocused above).
        autoPanOnNodeFocus={false}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onClickConnectStart={onClickConnectStart}
        onClickConnectEnd={onClickConnectEnd}
        connectionLineComponent={ConnectionLine}
        isValidConnection={isValidConnection}
        connectionMode={ConnectionMode.Loose}
        onEdgeDoubleClick={readOnly ? undefined : onEdgeDoubleClick}
        // Every drag, the selection's frame included (see onNodeDragStart).
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        onSelectionContextMenu={onSelectionContextMenu}
        onDoubleClick={onPaneDoubleClick}
        onMoveStart={onMoveStart}
        onMove={onMove}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        colorMode={theme}
        // Bottom-right, lifted above the minimap (canvas.css): never under the live bar or the hint.
        attributionPosition="bottom-right"
        proOptions={bezel || viewer?.attribution === "hide" ? HIDE_ATTRIBUTION : undefined}
        minZoom={0.15}
        maxZoom={2.5}
        snapToGrid={prefs.snap}
        snapGrid={SNAP_GRID}
        elevateNodesOnSelect={false}
        // Viewing modes and Space pan from nodes without starting editing gestures.
        nodesDraggable={placing && !spaceHeld}
        nodesConnectable={placing && !spaceHeld}
        connectOnClick={placing}
        elementsSelectable={!readOnly}
        // The wheel and a two-finger swipe pan (Shift+wheel sideways); Ctrl/Cmd+wheel and pinch zoom
        // at the pointer. Embedded in a page, the wheel scrolls the page (pinch / Ctrl+wheel zoom).
        panOnScroll={!readOnly || !!viewer?.wheel}
        panOnScrollSpeed={1}
        zoomOnScroll={false}
        preventScrolling={!readOnly || !!viewer?.wheel}
        // Editing: a drag on empty canvas draws the selection box (it picks what it touches), the
        // middle button and Space+drag pan, Shift/Ctrl/Cmd+click toggle. Elsewhere a drag pans.
        panOnDrag={editGestures && !spaceHeld ? PAN_MIDDLE : true}
        // usePanKeys owns Space; React Flow's global listener would cancel reading-region scrolling.
        panActivationKeyCode={null}
        selectionOnDrag={editGestures}
        selectionKeyCode={editGestures ? null : "Shift"}
        multiSelectionKeyCode={editGestures ? MULTI_SELECT_KEYS : undefined}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        connectionLineType={
          edgeStyle === "bezier"
            ? ConnectionLineType.Bezier
            : edgeStyle === "straight"
              ? ConnectionLineType.Straight
              : ConnectionLineType.SmoothStep
        }
      >
        {flowChildren}
      </ReactFlow>
    ),
    [
      bootstrapFit,
      bezel,
      presenting,
      handleNodesChange,
      handleEdgesChange,
      onConnect,
      onConnectStart,
      onConnectEnd,
      onClickConnectStart,
      onClickConnectEnd,
      isValidConnection,
      readOnly,
      onEdgeDoubleClick,
      onNodeDragStart,
      onNodeDragStop,
      onPaneContextMenu,
      onNodeContextMenu,
      onEdgeContextMenu,
      onSelectionContextMenu,
      onPaneDoubleClick,
      onMoveStart,
      onMove,
      onNodeMouseEnter,
      onNodeMouseLeave,
      theme,
      viewer,
      prefs.snap,
      spaceHeld,
      placing,
      editGestures,
      edgeStyle,
      flowChildren,
    ],
  );

  return (
    <CameraContext.Provider value={controller}>
      <InteractionContext.Provider value={interaction}>
        <DiagramContext.Provider value={ui}>
          <div
            className={`canvas-view${presenting ? " is-presenting" : ""}${live ? " is-live" : ""}`}
            data-testid="canvas-view"
            onContextMenu={(e) => {
              // The app owns right-click; text fields keep the native menu (spellcheck, paste).
              if (!isEditableTarget(e.target)) e.preventDefault();
            }}
          >
            {!hideChrome && (
              <Palette
                collapsed={paletteHidden}
                mode={settings.libraryPinned ? "pinned" : "flyout"}
                onToggle={togglePalette}
                onAdd={addFromPalette}
                onAnnotate={annotateFromPalette}
                nodeVariant={nodeVariant}
              />
            )}
            {!hideChrome && toolSurface === "annotate" && (
              <div className="annotate-flyout" data-testid="palette-annotate-flyout">
                <AnnotateGroup
                  items={ANNOTATE}
                  className="is-flyout"
                  onAdd={(kind, shape) => {
                    annotateFromPalette(kind, shape);
                    tools.open("closed");
                  }}
                />
              </div>
            )}
            <div className="canvas-column">
              <div
                className={`canvas-wrap${diagramColor ? " has-diagram-color" : ""}`}
                data-testid="canvas-wrap"
                data-detail-view={!readOnly && !presenting ? controller.state.view : undefined}
                // Without a history of its own, what Undo would cancel is a layout still waiting.
                data-layout-pending={editor.canUndo(false) || undefined}
                data-toast-area
                data-summary={summary && ""}
                tabIndex={-1}
                ref={wrapper}
                style={diagramColor ? ({ "--diagram-color": diagramColor } as CSSProperties) : undefined}
                onFocusCapture={(e) => {
                  // Selection delivers its own reveal. Its deferred focus must not stop a newer fit.
                  if (interaction.focusing?.revealed && interaction.focusing.target.kind === "node") return;
                  if (e.target instanceof Element && e.target.closest('[data-testid^="rf__node-"]')) interruptFit();
                }}
                onPointerDownCapture={(e) => {
                  // Shift+drag on empty canvas adds the box's pick to the selection, as Shift+click adds a node.
                  const onPane = e.target instanceof Element && e.target.classList.contains("react-flow__pane");
                  if (!onPane || e.button !== 0 || !e.shiftKey) return void (boxBaseRef.current = null);
                  const { nodes: ns, edges: es } = store.getState();
                  boxBaseRef.current = {
                    nodes: new Set(ns.filter((n) => n.selected).map((n) => n.id)),
                    edges: new Set(es.filter((x) => x.selected).map((x) => x.id)),
                  };
                }}
                onPointerMove={(e) => {
                  pointer.current = { x: e.clientX, y: e.clientY };
                  sendCursor({ x: e.clientX, y: e.clientY });
                  const target =
                    e.target instanceof Element ? e.target.closest<HTMLElement>('[data-testid^="rf__node-"]') : null;
                  if (target && wrapper.current) {
                    const hoveredId = target.dataset.testid?.slice("rf__node-".length);
                    if (hoveredId && getNode(hoveredId)?.type === "diagram")
                      wrapper.current.dataset.detailHover = hoveredId;
                  }
                  if (controller.fitting && target && !restingPointer(e)) {
                    // Hover is input too: keep the target still and arm its tooltip after
                    // stopping the fit (whose move-start dismisses the previous tooltip).
                    interruptFit();
                    const id = target.dataset.testid?.slice("rf__node-".length);
                    const node = id ? getNode(id) : undefined;
                    if (node?.type === "diagram" && !editing)
                      showTip(target, {
                        nodeId: node.id,
                        label: node.data.label || node.id,
                        sublabel: node.data.sublabel,
                        stencil: node.data.stencil,
                        description: node.data.description,
                      });
                  }
                  // Ctrl/Cmd during a box selection: only what's wholly inside.
                  containRef.current = e.ctrlKey || e.metaKey;
                }}
                onPointerLeave={() => {
                  pointer.current = null;
                  sendCursor(null);
                }}
                onDragOver={(e) => {
                  if (
                    e.dataTransfer.types.includes(STENCIL_DND_MIME) ||
                    e.dataTransfer.types.includes(ANNOTATION_DND_MIME)
                  ) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }
                  if (e.dataTransfer.types.includes(STENCIL_DND_MIME)) onRailDragOver(e);
                }}
                onDragLeave={(e) => {
                  if (!wrapper.current?.contains(e.relatedTarget as Node | null)) endRailDrop();
                }}
                onDrop={(e) => {
                  onDrop(e);
                  tools.open("closed");
                }}
              >
                {EDGE_MARKERS}
                {!hideChrome && copyNotice && <CopyNotice text={copyNotice} />}
                {flowView}
                <FlowGraph nodes={ariaNodes} edges={ariaEdges} />
                {summary && drawn.Layer && (
                  <drawn.Layer
                    summary={summary}
                    control={summaryControl}
                    uncover={drawn.uncover}
                    nodes={nodes}
                    edges={edges}
                    host={summaryHost}
                    editor={readOnly ? undefined : editor}
                    wrapper={wrapper}
                    live={live}
                  />
                )}
                <CommentsHost
                  on={editGestures && !viewer}
                  comments={meta.comments}
                  nodes={commented ? nodes : NO_NODES}
                  edges={commented ? edges : NO_EDGES}
                  editor={editor}
                  documentId={documentId}
                  room={room}
                  summary={summary}
                />
                {overlays}
              </div>
              <div className="live-caption-mount" ref={setCaption} data-testid="live-caption-mount" />
            </div>
            {!hideChrome && (
              <Inspector
                onSelectionActions={editGestures ? openSelectionActions : undefined}
                privacy={privacy}
                diagramReset={
                  modified &&
                  !ownDiagram && (
                    <button
                      className="link-btn"
                      data-testid="reset-diagram"
                      onClick={reset}
                      title={tr("canvas.discardYourEditsToThisDiagramUndoable")}
                    >
                      <Icon name="reset" size={13} />
                      {tr("canvas.editedReset")}
                    </button>
                  )
                }
                editor={editor}
                checksStore={checks}
                checksHost={checksHost}
                revision={hostRevision}
                readDiagram={readInspectorDiagram}
                meta={meta}
                selectedNodes={selectedNodes}
                selectedGroups={selectedGroups}
                selectedEdges={selectedEdges}
                selectedAnnotations={selectedAnnotations}
                groups={groupNodes}
                cards={summary?.cards}
                nodeLabel={nodeLabel}
                counts={inspectorCounts}
                collapsed={inspectorHidden}
                onResize={inspectorResize}
                onTextSettled={settleText}
                onToggle={inspectorToggle}
                focus={inspectorFocus}
                takeFocus={takeInspectorFocus}
                connection={
                  naming && selectedNodes[0]?.id === naming.node
                    ? { id: naming.edge, label: edges.find((e) => e.id === naming.edge)?.data?.label ?? "" }
                    : undefined
                }
                onNamed={onNamed}
                findings={inspectorFindings}
              />
            )}
            {transport === undefined && <div className="live-transport-mount is-local" ref={setLocalTransport} />}
          </div>
          {menu &&
            (menu.connected ? (
              <ConnectedQuickAddMenu
                {...menu}
                query={interaction.guide?.quickAdd}
                anchor={menu.connected}
                root={wrapper}
                items={menuItems}
                onClose={closeMenu}
                returnFocus={false}
              />
            ) : (
              <ContextMenu
                {...menu}
                query={menu.searchable ? interaction.guide?.quickAdd : undefined}
                items={menuItems}
                onClose={closeMenu}
                returnFocus={false}
              />
            ))}
          {shortcutsOpen && <ShortcutsDialog onClose={closeShortcuts} onTutorials={onTutorials} />}
          {selectionAreaOpen && editGestures && (
            <SelectionAreaDialog
              editor={editor}
              direction={direction}
              onClose={(reason = "escape") => interaction.closeMenu(reason, menuSeq)}
            />
          )}
          {!readOnly && (
            <div
              className="sr-only"
              role="status"
              aria-live="polite"
              data-testid="canvas-announce"
              data-seq={announcement.seq}
            >
              <span key={announcement.seq}>{announcement.text}</span>
            </div>
          )}
          {tips}
        </DiagramContext.Provider>
      </InteractionContext.Provider>
    </CameraContext.Provider>
  );
}

/** The controlled graph's only React Flow write, with the same passive handoff as StoreUpdater.
 * Keep graph changes out of ReactFlow's props so its unrelated infrastructure can bail out.
 * No defaultNodes/defaultEdges: selection, dragging and commands still use our controlled handlers.
 */
function FlowGraph({ nodes, edges }: { nodes: FlowNode[]; edges: DiagramFlowEdge[] }) {
  const store = useStoreApi<FlowNode, DiagramFlowEdge>();
  useEffect(() => store.getState().setNodes(nodes), [store, nodes]);
  useEffect(() => store.getState().setEdges(edges), [store, edges]);
  return null;
}
