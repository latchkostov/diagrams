import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build, normalizePath, type Plugin, type PluginOption, type Rollup, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { catalog } from "../src/stencils/catalog";
import { PAYLOAD_BLOCK, STENCIL_ICONS_OPEN, viewerCsp } from "../src/export/inject";
import { deploymentDefines } from "./deployment-env";
import { eagerImports } from "./eager-imports";
import { i18n } from "./i18n-plugin";
import { stencilTablePlugin, type StencilField } from "./stencil-table";

/**
 * The Interactive HTML export's template (File ▸ Export as ▸ Interactive HTML…, docs/INTEROP.md): the viewer
 * (src/export/viewerEntry.tsx) built on its own into ONE self-contained HTML page, its script and styles
 * inline, the fonts as data URIs, and a placeholder for the diagram that src/export/inject.ts fills.
 *
 *  - Its own Vite build (an IIFE, no code splitting), so nothing of it lands in the app's chunks, and the app
 *    never loads it until someone exports: the build emits it as `export/interactive-viewer-<hash>.html`, and
 *    the app reads that name from `virtual:interactive-viewer` and fetches it same-origin. The name changes with
 *    its content, so a cached copy is never stale.
 *  - Deterministic: the same sources give the same bytes (no dates, no build ids, no environment variables),
 *    so a copy kept elsewhere (the agent skill's offline export) can be checked against a fresh build.
 *  - The page's CSP allows exactly its one inline script and one inline style, by sha256.
 *  - No module worker (file:// can't load one) and no blob: worker either (a host's CSP may forbid it): the
 *    live particles draw on the main thread, the renderer's fallback. The worker's `new Worker(…)` is cut out
 *    of the build, so no worker file is emitted or referenced.
 *  - Icons: the app's 175 icon files are left out; the viewer's iconUrls reads the few the file carries.
 *  - Fonts: Mona Sans and Geist Mono, Latin only (what the app's text needs; other scripts fall back to the
 *    system's fonts), inlined: font-src data:.
 */

/** What a file reads of a stencil (scripts/stencil-table.ts). */
export const VIEWER_STENCIL_FIELDS: readonly StencilField[] = ["label", "icon", "accent", "simRole"];

export const VIEWER_ENTRY = "src/export/viewerEntry.tsx";
const VIRTUAL = "virtual:interactive-viewer";
const RESOLVED = "\0" + VIRTUAL;
/** Where the template lives in the dev server (the build hashes the name). */
const DEV_PATH = "export/interactive-viewer.html";

export const FONTS: { family: string; file: string }[] = [
  {
    family: "Mona Sans Variable",
    file: "node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-wght-normal.woff2",
  },
  {
    family: "Geist Mono Variable",
    file: "node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
  },
];
/** Fontsource's "latin" unicode-range. */
export const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

/** Modules that must never be in the exported file: they reach the network, AI, or the app's storage. */
const FORBIDDEN: [string, RegExp][] = [
  ["the stencil icon files", /[/\\]src[/\\]stencils[/\\]icons[/\\]/],
  ["the particle worker", /[/\\]src[/\\]live[/\\]particleWorker\.ts$/],
  ["the AI panel and agent tools", /[/\\]src[/\\]ai[/\\](ui[/\\]AiPanel|webmcp|ondevice)/],
  ["cloud storage", /[/\\]src[/\\]interop[/\\](storage|gdrive)[/\\]/],
  // Making or opening links. The password crypto itself (passwordCrypto.ts, encryptedToken.ts) is in: a
  // password-protected file decrypts with it (src/export/lock.ts).
  ["share links", /[/\\]src[/\\]interop[/\\](share|shareCrypto|passwordLink)\.ts$/],
  ["the example diagrams", /[/\\]src[/\\]examples[/\\][^/\\]+\.json$/],
  ["local-only examples", /[/\\]examples[/\\]private[/\\]|[/\\]localOnly\.dev\.ts$/],
  // Architecture checks are for editing: the engine, the Checks card and the checks worker never ship in a file.
  ["the architecture checks", /[/\\]src[/\\]checks[/\\]/],
  // Review comments never go into the file, and a read-only page has no use for their code.
  ["the review comments", /[/\\]src[/\\]comments[/\\]/],
  ["the checks markers", /[/\\]src[/\\]canvas[/\\]checks[/\\]ChecksMarkers\.tsx$/],
  // Message-type analysis serves the inspector, Checks and the app's edge reader; a file carries none of them.
  ["the message-type analysis", /[/\\]src[/\\](model[/\\]messageTypes|canvas[/\\]edges[/\\]carriedTypes)\.ts$/],
  ["shedding inspector fields", /[/\\]src[/\\]canvas[/\\]inspector[/\\](QueueFields|PriorityField)\.tsx$/],
  ["fix-ladder authoring", /[/\\]src[/\\]live[/\\](threadFixes|resilienceFixPlan)\.ts$/],
  // The dependency-free sandbox identifier is shared with diagram IO; tutorial UI is dev/e2e only.
  ["tutorial UI", /[/\\]src[/\\]tutorials[/\\](?!sandbox\.ts$)/],
  // Owners of the interop CSS trimmed below: a viewer cannot import, share links or open cloud files.
  [
    "file import, storage and link authoring UI",
    /[/\\]src[/\\]interop[/\\]ui[/\\](DropOverlay|menus|StorageDialog|dialogs|passwordDialogs|PasswordField|ImportReportDialog|ImportPickSection)\.tsx$/,
  ],
  ["the collaboration room UI", /[/\\]src[/\\]collab[/\\]room[/\\]RoomUi\.tsx$/],
  ["HTML export authoring", /[/\\]src[/\\]export[/\\]HtmlExportDialog\.tsx$/],
  ["the app embed loader", /[/\\]src[/\\]interop[/\\]embed[/\\]EmbedView\.tsx$/],
  ["stencil education", /[/\\]src[/\\]stencils[/\\]education(?:Summary)?\.ts$/],
  [
    "Markdown and annotation editing helpers",
    /[/\\]src[/\\](?:components[/\\]markdown[/\\]markdownKeys\.ts|canvas[/\\]nodes[/\\]AnnotationFormatting\.tsx)$/,
  ],
  ["custom injection frame", /[/\\]src[/\\]live[/\\]InjectFrame\.tsx$/],
  ["placing new cards", /[/\\]src[/\\]canvas[/\\]placement\.ts$/],
  ["offers to add traffic", /[/\\]src[/\\]live[/\\]traffic(Hint|Offers|OfferButtons)\.tsx?$/i],
  ["cache policy menu authoring", /[/\\]src[/\\]editor[/\\]cachePolicy\.ts$/],
  [
    "the example registry and thumbnails",
    /[/\\]src[/\\](?:examples[/\\]index|lib[/\\]exampleConversations|lib[/\\]thumbnail)\.ts$/,
  ],
  ["persisted file handles", /[/\\]src[/\\](?:lib[/\\]fileHandleStore|interop[/\\]fileHandle)\.ts$/],
];

/**
 * Editing-only panels the read-only canvas never shows (CanvasView renders them only with its editing chrome,
 * LiveSession's simulation editor only with an editor), each swapped for a stub with the same exports. A single
 * bundle would otherwise carry all of them (about 150 kB). A new export one of them gains fails the build
 * ("missing export"), and the module itself coming back fails it too (FORBIDDEN, below).
 */
export const EDITOR_ONLY: { name: string; path: string; stub: (root: string) => string }[] = [
  {
    // ViewerApp and BundleApp import Toaster statically. The editor's pre-download queue and
    // history binding are unreachable; the shared renderer/runtime still handle every viewer action.
    name: "the editor's lazy notification ingress",
    path: "/src/interop/ui/toast.ts",
    stub: (root) =>
      `export { toast, notify, subscribe, installToastRuntime, HISTORY_PENDING } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/toast.ts")))};`,
  },
  {
    name: "document editing commands",
    path: "/src/editor/useEditor.ts",
    stub: (root) =>
      `export { useEditor } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/readOnlyEditor.ts")))};`,
  },
  {
    name: "document editing history",
    path: "/src/editor/useHistory.ts",
    stub: (root) =>
      `export { useHistory } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/readOnlyHistory.ts")))};`,
  },
  {
    name: "document editing shortcuts and clipboard",
    path: "/src/editor/useCanvasShortcuts.ts",
    stub: (root) =>
      `export { useCanvasShortcuts, inCanvas } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/readOnlyShortcuts.ts")))};`,
  },
  // Edit-mode card tips are disabled on a read-only canvas. Live readouts are separate.
  {
    name: "edit-mode node tooltip events",
    path: "/src/canvas/useNodeTooltip.ts",
    stub: () =>
      "const none = () => {}; export const useNodeTipKeyboard = none; export const useNodeTooltip = () => ({ show: none, hide: none, dismissOnMove: none, resting: () => false });",
  },
  {
    name: "the edit-mode node tooltip",
    path: "/src/canvas/NodeTooltip.tsx",
    stub: () => "export const NodeTipLayer = () => null;",
  },
  // The shared planning barrel also exports authoring controls. A file can inspect
  // capacity, but cannot edit admission policies or upgrade the saved model.
  {
    name: "the admission editor",
    path: "/src/planning/AdmissionFields.tsx",
    stub: () => "export const AdmissionFields = () => null; export const BulkAdmissionFields = () => null;",
  },
  {
    name: "the planning upgrade editor",
    path: "/src/planning/PlanningUpgrade.tsx",
    stub: () => "export const PlanningUpgrade = () => null;",
  },
  {
    name: "the connected-node plus",
    path: "/src/canvas/nodes/GrowChip.tsx",
    stub: () => "export const GrowChip = () => null;",
  },
  {
    name: "connection port feedback",
    path: "/src/canvas/interaction/useConnectPort.ts",
    stub: () => "export const useConnectPort = () => undefined;",
  },
  {
    name: "the connection preview",
    path: "/src/canvas/ConnectionLine.tsx",
    stub: () => "export const ConnectionLine = () => null;",
  },
  // Quick-add is guarded by readOnly; the connected menu can only be opened by those editing gestures.
  {
    name: "quick-add placement",
    path: "/src/canvas/placement/useQuickAddPlacement.ts",
    stub: () =>
      "const none = () => {}; export const useQuickAddPlacement = () => [none, none, none]; export const paneQuickAdd = () => none;",
  },
  {
    name: "the connected quick-add menu",
    path: "/src/canvas/ConnectedQuickAddMenu.tsx",
    stub: () => "export const ConnectedQuickAddMenu = () => null;",
  },
  {
    name: "the placement outline",
    path: "/src/canvas/LandingOutline.tsx",
    stub: () => "export const LandingOutline = () => null;",
  },
  // Read-only canvases never enable editGestures or React Flow's selection box.
  {
    name: "box selection",
    path: "/src/canvas/selection/useBoxSelection.ts",
    stub: () =>
      'import { useRef } from "react"; export const useBoxSelection = () => ({ contain: useRef(false), boxBase: useRef(null) });',
  },
  // A viewer displays saved bends, but never carries or resets them by moving nodes.
  {
    name: "node-move route editing",
    path: "/src/editor/routeCarry.ts",
    stub: () =>
      "export const sharedDelta = () => undefined; export const carryWaypoints = edges => edges; export const resetMovedWaypoints = edges => edges;",
  },
  {
    name: "node-drag route previews",
    path: "/src/canvas/interaction/routeGesture.ts",
    stub: () => "export const routeGestures = { get: () => undefined, set() {}, delete() {} };",
  },
  {
    name: "node-drag placement",
    path: "/src/canvas/placement/useDragPlacement.ts",
    // Measurements still reach the controlled canvas; read-only nodes cannot start a drag.
    stub: (root) =>
      `export { readOnlyDragPlacement as useDragPlacement } from ${JSON.stringify(
        normalizePath(resolve(root, "src/canvas/placement/readOnlyDragPlacement.ts")),
      )};`,
  },
  // Read-only canvases never open editing menus or quick-add. In particular, saved-route
  // rendering must not carry the actions that author and reset those routes.
  // A read-only canvas never writes message rules, so rule identity has nothing to assign. The engine's
  // behavioral view (src/model/emitsMapping.ts) stays.
  {
    name: "message-rule identity",
    path: "/src/model/messageRules.ts",
    stub: () => "export const editMessageProps = (props) => props;",
  },
  {
    name: "the editing action catalog",
    path: "/src/editor/builtinActions.ts",
    stub: () => "export const builtinActions = () => []; export const quickAddMenu = () => [];",
  },
  {
    // The viewer keeps its weight-only Latin face to stay inside the fixed skill ZIP cap.
    name: "the embedded canvas font",
    path: "/src/live/canvasFonts.ts",
    stub: () => "export const loadCanvasFonts = () => Promise.resolve();",
  },
  { name: "the inspector", path: "/src/canvas/Inspector.tsx", stub: () => "export const Inspector = () => null;" },
  {
    name: "the editor dock state",
    path: "/src/canvas/inspector/dockState.ts",
    stub: () =>
      'const state = { value: "closed", last: "properties" }; export const useWorkbenchDock = () => state; export const workbenchDock = { get: () => state, show() {}, close() {}, back() {}, snap() {} };',
  },
  {
    name: "the editor dock actions",
    path: "/src/canvas/inspector/dockActions.ts",
    stub: () => "export const activateDock = () => {}; export const closeWorkbenchDock = () => {};",
  },
  // NodePlanning's hover readout loads planning/ui through the shared lazy barrel. That barrel also exports
  // these inspector-only editors: in a single-file viewer their dynamic imports would retain the editors too.
  {
    name: "the routing editor",
    path: "/src/planning/RoutingFields.tsx",
    stub: () =>
      [
        "export const RouteTableFields = () => null;",
        "export const TrafficMixFields = () => null;",
        "export const EdgeRouteFields = () => null;",
        "export const RequestRoutesSection = () => null;",
      ].join("\n"),
  },
  {
    name: "the autoscaling editor",
    path: "/src/planning/AutoscalingFields.tsx",
    // Keep the shared planning readout at the same cascade position without the unreachable inspector layout.
    stub: (root) =>
      `import ${JSON.stringify(normalizePath(resolve(root, "src/styles/readout.css")))}; export const AutoscalingFields = () => null;`,
  },
  // A file shows Inputs & capacity and calculates its limits, but plays nothing in the background: it has no workers of
  // its own to fetch, and the skill download keeps its size budget.
  {
    name: "trying more traffic in the simulation",
    path: "/src/live/tryTraffic/useTryTraffic.tsx",
    stub: () => "export const useTryTraffic = () => undefined;",
  },
  // Monthly use shows in a file, with the prices saved in it; typing prices and the inspector's copy need an editor.
  {
    name: "typing into a Monthly use row",
    path: "/src/cost/rowEditing.tsx",
    stub: () => "export const useRowEditing = () => undefined;",
  },
  {
    name: "the price list's settings",
    path: "/src/cost/PriceList.tsx",
    stub: () => "export const PriceList = () => null; export const NoPrices = PriceList;",
  },
  {
    name: "the inspector's Monthly use",
    path: "/src/cost/NodeCostSection.tsx",
    stub: () => "export const NodeCostSection = () => null;",
  },
  // A file shows NodePlanning only as a hover readout: the connections under it belong to the inspector.
  {
    name: "the inspector's planning connections",
    path: "/src/planning/PlanningConnections.tsx",
    stub: () => "export const PlanningConnections = () => null;",
  },
  {
    name: "the docked node Live readout",
    path: "/src/planning/LiveDetails.tsx",
    stub: () => "export const LiveDetails = () => null; export const LiveOutcomes = () => null;",
  },
  {
    name: "the docked connection Live readout",
    path: "/src/planning/EdgeLiveDetails.tsx",
    stub: () => "export const EdgeLiveDetails = () => null;",
  },
  {
    name: "the stencil rail",
    path: "/src/canvas/Palette.tsx",
    stub: (root) =>
      `export const Palette = () => null; export const AnnotateGroup = () => null; export const ANNOTATE = [];\nexport { STENCIL_DND_MIME } from ${JSON.stringify(
        resolve(root, "src/lib/canvasBridge.ts").replaceAll("\\", "/"),
      )};`,
  },
  {
    name: "the stencil rail loader",
    path: "/src/canvas/lazyPalette.tsx",
    stub: () => "export const Palette = () => null;",
  },
  {
    name: "the annotation tiles and search",
    path: "/src/canvas/AnnotateGroup.tsx",
    stub: () => "export const AnnotateGroup = () => null; export const ANNOTATE = [];",
  },
  {
    // Read-only canvases never open editing menus; their playback controls use their own menus.
    // Keeping this component would also retain the quick-add stencil search and its alias dictionary.
    name: "the editing context menu",
    path: "/src/components/ContextMenu.tsx",
    stub: () => "export const ContextMenu = () => null;",
  },
  {
    name: "the editor tool rail bridge",
    path: "/src/canvas/chrome/tools.ts",
    stub: () =>
      'export const useToolSurface = () => "closed"; export const tools = { open() {}, connect() { return () => {}; } };',
  },
  // Carried types on hovered and focused flow edges: the app shows them; a file stays within the skill's download
  // budget (src/ai/skill/skill.heavy.test.ts) without the message-type analysis they need.
  {
    name: "the carried-types reader",
    path: "/src/canvas/edges/EdgeMessages.tsx",
    stub: () => "export const EdgeMessages = () => null;",
  },
  // Shaping is editing chrome too: keep its code, styles and pointer adapter out of offline viewers.
  {
    name: "the route-shaping handles",
    path: "/src/canvas/edges/EdgeRouteHandles.tsx",
    stub: () => "export const EdgeRouteHandles = () => null;",
  },
  // A read-only canvas never moves an edge's end: no reconnect handles, so none of their pointer gesture either.
  {
    name: "the reconnect handles",
    path: "/src/canvas/edges/EdgeEnds.tsx",
    stub: () => "export const EdgeEnds = () => null;",
  },
  // Nor does it draw connections: no connection gesture, snap radius or dot resolver (connectDots.ts and its lazy
  // connectTarget.ts). Its annotation lookup only serves the stencil rail's drops, and the rail is stubbed too.
  {
    name: "the connection gesture",
    path: "/src/canvas/placement/useConnectionPlacement.ts",
    stub: () =>
      "const none = () => {};\nexport const useConnectionPlacement = () => [() => undefined, none, none, none, none, none];",
  },
  {
    name: "the connection snap radius",
    path: "/src/canvas/interaction/ConnectionRadius.tsx",
    stub: () => "export const ConnectionRadius = () => null;",
  },
  {
    name: "the connection dot resolver",
    path: "/src/canvas/interaction/connectDots.ts",
    stub: () =>
      [
        "export const requestDots = () => {};",
        "export const onDots = () => () => {};",
        'export const connectionAt = () => ({ target: { kind: "outside" }, at: { x: 0, y: 0 } });',
        "export const connectionPreview = () => ({ at: connectionAt, clear() {} });",
      ].join("\n"),
  },
  {
    name: "the editor frame detail",
    path: "/src/canvas/FrameDetail.tsx",
    stub: (root) =>
      `export { IdentityDetail as FrameDetail } from ${JSON.stringify(
        normalizePath(resolve(root, "src/canvas/IdentityDetail.tsx")),
      )};`,
  },
  {
    name: "editor viewport decoration queries",
    path: "/src/canvas/viewportParts.ts",
    // Exported files keep the complete identity pass, including every off-screen part.
    stub: () => "export const viewportParts = () => () => null;",
  },
  {
    name: "editor Live badge viewport and image-capture policy",
    path: "/src/live/badgeViewport.ts",
    // A file keeps every readout current and has no whole-diagram image capture.
    stub: () => "export const watchBadgeViewport = () => () => {};",
  },
  { name: "the start card", path: "/src/canvas/StartCard.tsx", stub: () => "export const StartCard = () => null;" },
  {
    name: "the first-run hint",
    path: "/src/canvas/FirstRunHint.tsx",
    stub: () => "export const FirstRunHint = () => null;",
  },
  {
    name: "the shortcuts sheet",
    path: "/src/components/ShortcutsDialog.tsx",
    stub: () => "export const ShortcutsDialog = () => null;",
  },
  {
    name: "the editing-only selection area dialog",
    path: "/src/canvas/selection/SelectionAreaDialog.tsx",
    stub: () => "export const selectionAreaWhenReady = async () => () => null;",
  },
  {
    name: "editing-only subset and area selection",
    path: "/src/editor/selectionCommands.ts",
    stub: () =>
      "export const extendPick = (pick) => pick; export const removePick = () => null; export const pickArea = () => null; export const pickCount = () => 0;",
  },
  { name: "the simulation editor", path: "/src/live/SimPanel.tsx", stub: () => "export const SimPanel = () => null;" },
  {
    name: "the simulation editor loader",
    path: "/src/live/lazySimPanel.tsx",
    stub: () => "export const SimPanel = Object.assign(() => null, { preload() {} });",
  },
  // Architecture checks (editing only): a read-only canvas runs none, so no count, card, markers or worker.
  {
    name: "the checks scheduler",
    path: "/src/canvas/checks/useChecks.ts",
    stub: () =>
      [
        "const state = { result: null, stale: false, warnings: 0, byElement: new Map(), name: () => undefined, evidence: { status: 'none' } };",
        "const store = { subscribe: () => () => {}, get: () => state, getHot: () => null, setHot() {}, markStale() {}, runSimulations() {}, stopSimulations: () => false };",
        "export const useChecks = () => store;",
      ].join("\n"),
  },
  {
    name: "the checks worker client",
    path: "/src/canvas/checks/runner.ts",
    stub: () => 'export const runChecksOffThread = () => Promise.reject(new Error("No checks in an exported file."));',
  },
  {
    name: "editor-only callout fixes",
    path: "/src/live/useObservedTrouble.ts",
    stub: () => "export const useObservedTrouble = () => ({ trouble: undefined, dismiss() {}, shown() {} });",
  },
  {
    name: "the fix callout",
    path: "/src/live/TroubleCallout.tsx",
    stub: () => "export const TroubleCallout = () => null;",
  },
  {
    name: "live fix authoring",
    path: "/src/live/session/useLiveFixes.ts",
    stub: (root) =>
      [
        `export { useLiveDiagramChanges } from ${JSON.stringify(normalizePath(resolve(root, "src/live/session/useLiveDiagramChanges.ts")))};`,
        "const none = () => {};",
        "const fixes = { addReader: none, runTroubleAction: none, troubleOnScreen: undefined, troubleDownloadFailed: false, retryTroubleDownload: none, troubleAnnouncement: { current: null }, troubleActionHere: () => false, troubleShown: none, dismissTrouble: none, saveInputs: none };",
        "export const useLiveFixes = () => fixes;",
      ].join("\n"),
  },
  {
    name: "the checks count, card and markers",
    path: "/src/canvas/checks/ChecksViews.tsx",
    stub: () =>
      [
        "export const DiagramCardMeta = () => null;",
        "export const ChecksCardView = () => null;",
        "export const ChecksMarkersView = () => null;",
        "export const SelectionFindings = () => null;",
      ].join("\n"),
  },
  {
    name: "the review comments",
    path: "/src/canvas/comments/CommentsHost.tsx",
    stub: () => "export const CommentsHost = () => null;",
  },
  // Read-only viewers render Markdown (MarkdownView) and annotations, never inline or inspector editors.
  {
    name: "the Markdown editor",
    path: "/src/components/markdown/MarkdownEditor.tsx",
    stub: () => "export const MarkdownEditor = () => null;",
  },
  {
    name: "the inline annotation editor",
    path: "/src/canvas/nodes/AnnotationEditor.tsx",
    stub: () => "export const AnnotationEditor = () => null;",
  },
  // Only an editable document turns comments on (commentsPanel.sync, from CommentsHost above).
  {
    name: "what is open of the review comments",
    path: "/src/canvas/comments/panel.ts",
    stub: () => "export const commentsPanel = { setHere() {} }; export const useCommentsUsed = () => false;",
  },
  // Only a room makes someone follow another's run (watchBridge.setFollower, from src/collab/room/watch.ts), and a
  // file has no rooms.
  {
    name: "following a shared run",
    path: "/src/live/watchBridge.ts",
    stub: () =>
      "export const watchBridge = { follower: null }; export const useFollowing = () => false; export const useWatchBridge = () => {};",
  },
  // Collaboration rooms are forbidden in offline viewers: no peer presence outlines, cursors or CSS.
  {
    name: "collaboration presence outlines and cursors",
    path: "/src/canvas/PresenceLayer.tsx",
    stub: () => "export const PresenceLayer = () => null;",
  },
  // Read-only viewers pass editor=undefined to LiveView/LiveSession: no live context-menu actions,
  // custom injection dialog, cache-origin menu authoring, edit-mode capacity overlay or trouble fallback UI.
  {
    name: "live context-menu registration",
    path: "/src/live/session/useLiveContextMenu.ts",
    stub: () => "export const useLiveContextMenu = () => {};",
  },
  {
    name: "live context-menu actions",
    path: "/src/live/liveActions.ts",
    stub: () =>
      [
        "export function liveMutationGuard(active) {",
        '  return { enabled: () => !active(), hint: () => (active() ? "Exit slow motion (Esc) first" : undefined) };',
        "}",
        "export const liveActions = () => [];",
      ].join("\n"),
  },
  // The eager build would carry both downloads, and what only they need: the storm generator and placing new cards.
  {
    // A file has no context menu and no command palette to ask for them.
    name: "the live submenus",
    path: "/src/live/submenus.ts",
    stub: () => "export const openLivePalette = () => () => {};",
  },
  {
    // A capacity fix still tries out on the run (src/live/capacityFix.ts).
    name: "live diagram edits, and waiting for their download",
    path: "/src/live/session/edits.ts",
    stub: (root) => `export * from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/edits.ts")))};`,
  },
  {
    // A file says that nothing sends traffic; it can't add any.
    name: "the offer to send traffic",
    path: "/src/live/session/useTrafficHint.tsx",
    stub: (root) =>
      `export { useTrafficHint } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/trafficHint.ts")))};`,
  },
  {
    name: "adding a consumer or a dead-letter queue",
    path: "/src/live/addConsumer.ts",
    stub: () =>
      "export const addConsumer = () => null; export const addDeadLetterQueue = addConsumer; export const sayConsumerAdded = () => {};",
  },
  {
    name: "saving a simulation or its inputs",
    path: "/src/live/capacityPersistence.ts",
    stub: () => "export const capacitySaveError = () => null; export const capacitySaveCandidate = () => null;",
  },
  {
    name: "the storm generator",
    path: "/src/live/stormSimulation.ts",
    stub: () => "export const createStormSimulation = () => null;",
  },
  {
    name: "the custom injection dialog",
    path: "/src/live/InjectDialog.tsx",
    stub: () => "export const InjectDialog = () => null;",
  },
  {
    name: "deploying a new version by hand, and its report",
    path: "/src/live/deploy/lazy.tsx",
    stub: () =>
      "export const DeployDialog = () => null; export const DeployReport = () => null; export const HandReport = () => null;",
  },
  {
    name: "the custom injection loading shell",
    path: "/src/live/InjectLoading.tsx",
    stub: () => "export const InjectLoading = () => null;",
  },
  {
    name: "cache-origin context menu authoring",
    path: "/src/live/cacheOriginMenu.ts",
    stub: () => "export {};",
  },
  {
    name: "the edit-mode capacity heat map",
    path: "/src/live/session/EditCapacity.tsx",
    stub: () =>
      "export const EditCapacity = () => null; export const editCapacityWhenReady = async () => EditCapacity;",
  },
  {
    name: "trouble callout download recovery",
    path: "/src/live/TroubleDownloadError.tsx",
    stub: () => "export const TroubleDownloadError = () => null; export const CalloutUnavailable = () => null;",
  },
  {
    name: "the simulation editor frame",
    path: "/src/live/SimPanelFrame.tsx",
    stub: () => "export const SimPanelFrame = () => null;",
  },
  // Read-only canvases suppress browser context menus without building editor menus or action registries.
  {
    name: "canvas context menu builders",
    path: "/src/canvas/menus/useCanvasMenus.ts",
    stub: () =>
      [
        "const empty = [];",
        "const prevent = (e) => e?.preventDefault?.();",
        "const handlers = [prevent, prevent, prevent, prevent, prevent];",
        'export const toolbarViewMenu = () => ({ label: "", items: () => empty });',
        "export const useCanvasMenuItems = () => empty;",
        'export const platform = () => "other";',
        "export const useCanvasContextMenus = () => handlers;",
      ].join("\n"),
  },
  {
    name: "the editing action registry",
    path: "/src/editor/actions.ts",
    stub: () =>
      [
        "const none = () => {};",
        "export const builtinSections = [];",
        "export const menuDiagram = (ctx) => ctx.editor.getDiagram();",
        "export const actionRegistry = { register: () => none, registerSection: () => none, build: () => [] };",
      ].join("\n"),
  },
  {
    name: "canvas naming, settling and rail-add commands",
    path: "/src/canvas/placement/useCanvasEditCommands.ts",
    stub: () =>
      [
        "const none = () => {};",
        "const ref = { current: none };",
        "export const useCanvasNaming = () => [none, none, ref];",
        "export const usePlacementSettling = () => [none, none];",
        "export const useAddFromPalette = () => none;",
        "export const useAnnotateFromPalette = () => none;",
      ].join("\n"),
  },
  {
    name: "stencil-rail drag-and-drop placement",
    path: "/src/canvas/placement/useRailPlacement.ts",
    stub: () => "const none = () => {}; export const useRailPlacement = () => [none, none, none];",
  },
  // Unreachable editor chrome and host bridges (viewers are readOnly=true, presenting=false, no AI/Checks/Palette).
  {
    name: "the editor dialogs' loading frame",
    path: "/src/interop/ui/loadingDialog.tsx",
    stub: () => "export const loadingDialog = () => () => null;",
  },
  {
    name: "presentation fullscreen toggle",
    path: "/src/canvas/PresentFullscreen.tsx",
    stub: () => "export const PresentFullscreen = () => null;",
  },
  {
    name: "example-copy toast banner",
    path: "/src/canvas/CopyNotice.tsx",
    stub: () => "export const CopyNotice = () => null;",
  },
  {
    name: "the editor privacy badge",
    path: "/src/canvas/chrome/PrivateBadge.tsx",
    stub: () => "export const PrivateBadge = () => null;",
  },
  // A file has nothing to download: the scaling policies are in it from the start (they install themselves, below).
  {
    name: "the scaling policies' download",
    path: "/src/sim/scalingBridge.ts",
    stub: (root) =>
      [
        `import ${JSON.stringify(normalizePath(resolve(root, "src/sim/scalingRuntime.ts")))};`,
        // A var, with functions around it: the policies import this module back, and may install before it runs.
        "var installed;",
        "export function installScalingRuntime(runtime) { installed = runtime; }",
        "export function requireScalingRuntime() { return installed; }",
        "export const scalingReady = () => true;",
        "export const needsScaling = () => false;",
        "export const assertScaling = () => {};",
        "export const loadScaling = () => Promise.resolve();",
      ].join("\n"),
  },
  {
    name: "waiting for the scaling policies",
    path: "/src/live/scalingWait.ts",
    stub: () => "export const whenScaling = () => () => {};",
  },
  {
    name: "the Checks panel store",
    path: "/src/canvas/checks/checksPanel.ts",
    stub: () =>
      [
        "const state = { open: false, available: false };",
        "const none = () => {};",
        "export const checksPanel = { isOpen: () => false, isAvailable: () => false, open: none, opener: () => null, close: none, toggle: none, setAvailable: none, subscribe: () => none };",
        "export const useChecksPanel = () => state;",
      ].join("\n"),
  },
  {
    name: "Checks card offset measurement",
    path: "/src/canvas/checks/useBelow.ts",
    stub: () => "export const useBelow = () => 0;",
  },
  {
    name: "the AI dock store",
    path: "/src/ai/ui/dock.ts",
    stub: () =>
      [
        "const state = { open: false, width: 360 };",
        "const none = () => {};",
        "export const DOCK_MIN = 300; export const DOCK_MAX = 640; export const DOCK_DEFAULT = 360; export const RAIL_WIDTH = 40;",
        "export const clampWidth = (w) => w;",
        "export const aiDock = { get: () => state, target: () => null, mount: none, subscribe: () => none, set: none, toggle: none };",
        "export const useAiDock = () => state; export const collapseDock = none;",
      ].join("\n"),
  },
  {
    name: "command palette canvas bridge",
    path: "/src/palette/canvasHost.ts",
    stub: () => "export const useCanvasHost = () => {};",
  },
  {
    name: "command palette host store",
    path: "/src/palette/host.ts",
    stub: () =>
      [
        "const state = { canvas: null, live: null, session: null, pendingRun: null };",
        "const none = () => {};",
        "export const publish = () => none;",
        "export const paletteHost = { get: () => state, subscribe: () => none, runSimulation: () => false, activateRun: none, cancelRun: none, reset: none };",
        "export const useLiveHost = none; export const useLiveSessionHost = none;",
      ].join("\n"),
  },
  // Viewer roots always pass `initial` with readOnly=true: no local library index, autosave or example catalog.
  {
    name: "document library loading and autosave",
    path: "/src/canvas/document/useCanvasDocument.ts",
    stub: (root) =>
      `export { useDocumentLoad, useDocumentSave, useAutosave, useDocumentHandle } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/readOnlyDocument.ts")))};`,
  },
  {
    name: "browser diagram library storage",
    path: "/src/lib/diagramIO.ts",
    stub: () =>
      [
        'export const DRAFT_SLUG = "new";',
        'export const TUTORIAL_SLUG = "tutorial";',
        'export const UNTITLED = "Untitled diagram";',
        'export const DIAGRAMS_CHANGED = "diagrams:changed";',
        "export const isLibrarySlug = () => false;",
        "export const getDiagramIdentity = (slug) => `example:${slug}`;",
        "export const setDiagramPrivate = () => false;",
        "export const setOnDeviceAllowed = () => false;",
        "export const getPrivacyFlags = () => ({});",
        'export const createDiagram = () => "";',
      ].join("\n"),
  },
  {
    name: "library privacy flag subscription",
    path: "/src/lib/usePrivacy.ts",
    stub: () =>
      'const EMPTY = {}; export const PRIVACY_REQUEST = "diagrams:privacy-request"; export const usePrivacyFlags = () => EMPTY;',
  },
  // It listens to the whole window from the start, for the app's image export. A file saves pictures of sequences
  // only (svgToPng, in the same module as that export), which holds nothing.
  {
    name: "holding input during an image export",
    path: "/src/lib/inputHold.ts",
    stub: () =>
      'export const holdInput = () => { throw new Error("An exported file cannot hold the page\'s input."); }; export const inputHeld = () => false; export const subscribeInputHold = () => () => {};',
  },
  // Editing zoom controls and minimap sit behind !hideChrome; viewers keep ZoomVar and DotGrid.
  {
    name: "editing zoom toolbar and minimap",
    path: "/src/canvas/chrome/CanvasControls.tsx",
    stub: (root) =>
      `export { ZoomVar, DotGrid, CanvasControls, CanvasMinimap } from ${JSON.stringify(normalizePath(resolve(root, "src/export/viewer/canvasControls.tsx")))};`,
  },
];
const STUB = "\0interactive-viewer:editor-only:";
/** An import whose last segment names one of them (the resolved path is checked before it's swapped). */
const STUBBED = new RegExp(
  `(?:^|/)(${EDITOR_ONLY.map((p) => (p.path.split("/").pop() ?? "").replace(/\.tsx?$/, "")).join("|")})$`,
);
const pathPattern = (path: string) => new RegExp(`${path.replace(/[.]/g, "\\.").replace(/\//g, "[/\\\\]")}$`);
FORBIDDEN.push(...EDITOR_ONLY.map(({ name, path }): [string, RegExp] => [name, pathPattern(path)]));

const NO_LOCAL = "\0interactive-viewer:no-local-examples";

/** The swaps that make the app's modules fit a file with no network (see the header). */
export function viewerSwaps(root: string): Plugin {
  const own = (id: string, path: string) => id.replaceAll("\\", "/").endsWith(path);
  return {
    name: "interactive-viewer-swaps",
    enforce: "pre",
    async resolveId(source, importer, options) {
      // Forward slashes, as Vite ids are: a Windows path would make a second copy of the module (two icon maps).
      if (source.endsWith("/stencils/iconUrls")) return normalizePath(resolve(root, "src/export/viewer/iconUrls.ts"));
      if (/i18n\/(?:stencils|stencilDescriptions)$/.test(source))
        return normalizePath(resolve(root, "src/export/viewer/stencilText.ts"));
      // Development's content check for local-only examples: never in a file (a single bundle keeps a stub of
      // every module it reaches, used or not).
      if (source === "./localOnly.dev" && importer && own(importer, "/src/lib/localOnly.ts")) return NO_LOCAL;
      // The editing-only panels, whoever imports them.
      if (!importer || importer.startsWith("\0") || !STUBBED.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      const panel = resolved && EDITOR_ONLY.find((p) => own(resolved.id, p.path));
      return panel ? `${STUB}${panel.path}:stub` : null;
    },
    load(id) {
      if (id === NO_LOCAL) return "export const matchesLocalExample = () => false;";
      const panel = id.startsWith(STUB) && EDITOR_ONLY.find((p) => id === `${STUB}${p.path}:stub`);
      return panel ? panel.stub(root) : null;
    },
    transform(code, id) {
      if (own(id, "/src/styles/interop.css")) {
        // Only these editor-owned sections disappear. Keep menus, dialogs, forms, embeds and ALL toast
        // styles: sequence copy/export, recording and download-failure feedback are reachable in a file.
        const ranges = [
          [".ix-mono {", ".ix-error {"],
          [".ix-privacy-list {", ".ix-muted {"],
          [".ix-badge {", "/* ---------- embed viewer"],
          ["/* ---------- password links", "/* File names and extensions"],
        ];
        for (const [from, to] of ranges) {
          const start = code.indexOf(from);
          const end = code.indexOf(to, start);
          if (start < 0 || end < start) this.error("interactive viewer: editor interop styles changed");
          code = code.slice(0, start) + code.slice(end);
        }
        return code;
      }
      if (own(id, "/src/canvas/edges/FlowEdge.tsx")) {
        // Files have no chip selection or keyboard edge navigation to reactivate a dismissed card.
        const start = code.indexOf("  const chipSelected =");
        const end = code.indexOf("  const card = tooltip.open;", start);
        if (start < 0 || end < start) this.error("interactive viewer: edge tooltip activation changed");
        return `${code.slice(0, start)}${code.slice(end)}`;
      }
      if (own(id, "/src/editor/shortcuts.ts")) {
        // A file has Tab and the zoom keys. Nothing in it edits, copies or extends a selection by keyboard.
        for (const [from, to] of [
          ['  { id: "undo", keys', '  { id: "select-next", keys'],
          ['  {\n    id: "select-toward"', '  {\n    id: "escape"'],
        ]) {
          const start = code.indexOf(from);
          const end = code.indexOf(to, start);
          if (start < 0 || end < start) this.error("interactive viewer: the shortcut table changed");
          code = code.slice(0, start) + code.slice(end);
        }
        return code;
      }
      // The run-end drill report, story and latency budgets stay in the app: the skill download keeps its size budget.
      if (own(id, "/src/live/DrillReport.tsx")) return "export const DrillReport = () => null;";
      if (own(id, "/src/sim/drillReport.ts")) return "export const createDrillRecorder = () => undefined;";
      if (own(id, "/src/live/deploy/useHandDrills.ts")) return "export const useHandDrills = (state) => state;";
      if (own(id, "/src/live/lazyRunStory.tsx")) return "export const RunStory = () => null;";
      if (own(id, "/src/live/LatencyBudget.tsx")) return "export const LatencyBudget = () => null;";
      if (own(id, "/src/editor/loadSimulationEdits.ts")) return "export const simulationEdit = () => {};";
      if (own(id, "/src/sim/latencyHops.ts")) return "export const latencyHops = () => undefined;";
      const drillHooks: Record<string, [string, string]> = {
        "/src/sim/simulation.ts": [
          'const drilled = timeline.some((step) => step.action.do === "fault");\n  engine.setLatencySinceFault(drilled);\n  const drills = drilled\n    ? requireScalingRuntime().drills(simulationSetup(diagram, simulation).diagram, sourceIds, engine, (n) =>\n        toRealUnits(n, scale),\n      )\n    : undefined;',
          'engine.setLatencySinceFault(timeline.some((step) => step.action.do === "fault"));\n  const drills = undefined;',
        ],
        "/src/live/NoteCallout.tsx": [
          '{result && !report && <RunStory controller={ui.controller} state={state} onJump={() => setExpanded(false)} />}\n        {result && ended.run?.drills && (\n          <DrillReport\n            key={state.generation}\n            windows={ended.run.drills}\n            diagram={ui.controller.currentDiagram}\n            context={report?.context ?? (state.needsRestart ? undefined : () => ui.controller.verificationContext())}\n          />\n        )}\n        {ended.withoutHand && (\n          <p className="lv-drill-more is-alone" data-testid="live-drill-without-hand">\n            {t("fault.reportWithoutHand")}\n          </p>\n        )}\n        {result && (state.running ?? state.simulation)?.expectations?.length ? (\n          <LatencyBudget\n            expectations={(state.running ?? state.simulation)!.expectations!}\n            results={state.run!.expectations}\n            diagram={ui.controller.currentDiagram}\n            nodes={state.snapshot.nodes}\n            run={state.needsRestart ? undefined : ui.controller}\n            untilMs={state.run!.time}\n          />\n        ) : null}',
          "",
        ],
        "/src/sim/engine/readouts.ts": [
          "    lostTotal(only) {\n      let lost = 0;\n      for (const node of nodes.values()) if (!only || node.id === only) lost += node.dropped + node.shedLost;\n      return roundDots(lost);\n    },\n    fallbackCalls: (nodeId) => roundDots(nodes.get(nodeId)?.fallbacks ?? 0),\n",
          "",
        ],
      };
      if (own(id, "/src/sim/engine.ts")) {
        // Only the recorder asks what a fault changes.
        const [asked, told] = ["setFault(fault, applying)", "      applying?.();\n"];
        if (!code.includes(asked) || !code.includes(told))
          this.error("interactive viewer: fault recorder hook changed");
        return code.replace(asked, "setFault(fault)").replace(told, "");
      }
      const hook = Object.entries(drillHooks).find(([path]) => own(id, path))?.[1];
      if (hook && !id.includes("?")) {
        if (!code.includes(hook[0])) this.error("interactive viewer: drill report hook changed");
        return code.replace(hook[0], hook[1]);
      }
      if (own(id, "/src/live/NodeBadges.tsx")) {
        // Files keep all readouts current, just as the identity pass below keeps all cards.
        // Drop the editor's subscriptions and capture loader, not only the spatial query.
        const start = code.indexOf("  const zoom = useStore((s) => s.transform[2]);");
        const end = code.indexOf("  const outageMembers =", start);
        const visibility = "            visible={!visible || visible.has(n.id)}\n";
        if (start < 0 || end < start || !code.includes(visibility))
          this.error("interactive viewer: badge visibility pass changed");
        const trimmed =
          `${code.slice(0, start)}  const zoom = useStore((s) => s.transform[2]);\n${code.slice(end)}`.replace(
            visibility,
            "",
          );
        // A read-only file has no Properties dock that can claim a selected node's readout.
        const dock = trimmed.indexOf("  const dock = useWorkbenchDock();");
        const focus = trimmed.indexOf("  const focusClaim =", dock);
        if (dock < 0 || focus < dock) this.error("interactive viewer: badge dock ownership changed");
        return `${trimmed.slice(0, dock)}  const candidate = useHoveredNode(nodes, state);\n  const pointed = candidate;\n${trimmed.slice(focus)}`;
      }
      if (own(id, "/src/live/badgeMemo.ts")) {
        const visibility = " || a.visible !== b.visible";
        const defer = "  if (b.visible === false && !BROKERS.has(b.s.role)) return true;\n";
        if (!code.includes(visibility) || !code.includes(defer))
          this.error("interactive viewer: badge visibility comparison changed");
        return code.replace(visibility, "").replace(defer, "");
      }
      if (own(id, "/src/canvas/IdentityDetail.tsx")) {
        // A file fits every identity; it needs neither spatial queries nor editing/follow retention inputs.
        const start = code.indexOf("      const visible =");
        const end = code.indexOf("      // One query indexes every title:", start);
        if (start < 0 || end < start) this.error("interactive viewer: identity visibility pass changed");
        return `${code.slice(0, start)}      const visible = null;\n${code.slice(end)}`;
      }
      if (own(id, "/src/canvas/selection/useCanvasNavigation.ts")) {
        // CanvasView is always read-only in a file: Space/Alt authoring modifiers never install listeners.
        // Keep pointer capture and autoscroll prevention, which also serve the read-only pan gesture.
        const start = code.indexOf("  const [spaceHeld, setSpaceHeld] = useState(false);");
        const end = code.indexOf("  // The middle button pans", start);
        const held = "  return spaceHeld;";
        if (start < 0 || end < start || !code.includes(held, end))
          this.error("interactive viewer: authoring pan modifiers changed");
        return `${code.slice(0, start)}${code.slice(end)}`.replace(held, "  return false;");
      }
      if (!own(id, "/src/live/liveRenderer.ts")) return null;
      const pick = 'return canRenderInWorker() ? "worker" : "main";';
      if (!code.includes(pick)) this.error("interactive viewer: renderer capability check changed");
      // Worker construction is unreachable in a file. The main renderer has its own module,
      // so the worker host/protocol can disappear from the single-file build entirely.
      const factory = code.indexOf("export function createWorkerRenderer(");
      if (factory < 0) this.error("interactive viewer: worker factory changed");
      return (
        code.slice(0, factory).replace(pick, 'return "main";') +
        'export const createWorkerRenderer = () => { throw new Error("The exported file draws on the main thread."); };'
      );
    },
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        const ids = Object.entries(out.modules)
          .filter(([, m]) => m.renderedLength > 0)
          .map(([id]) => id);
        for (const [what, pattern] of FORBIDDEN)
          if (ids.some((id) => pattern.test(id)))
            this.error(
              `interactive viewer: ${what} got into the template (${ids.filter((id) => pattern.test(id)).join(", ")})`,
            );
      }
    },
  };
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");

function fontFaces(root: string): string {
  return FONTS.map(
    ({ family, file }) =>
      `@font-face{font-family:"${family}";font-style:normal;font-display:swap;font-weight:100 900;` +
      `src:url(data:font/woff2;base64,${readFileSync(resolve(root, file)).toString("base64")}) format("woff2");` +
      `unicode-range:${LATIN}}`,
  ).join("");
}

/** Text that can't end the element it's inlined in. */
function checkInline(text: string, tag: "script" | "style") {
  if (new RegExp(`</${tag}|<!--`, "i").test(text))
    throw new Error(`interactive viewer: the inline ${tag} contains "</${tag}" or "<!--"`);
}

/** The page around the code: `script` and `style` exactly as they go in (their hashes are of these strings). */
export function assembleTemplate(script: string, style: string): string {
  checkInline(script, "script");
  checkInline(style, "style");
  const icons = Object.fromEntries(catalog.map((s) => [s.id, s.icon]).sort(([a], [b]) => (a < b ? -1 : 1)));
  return [
    "<!doctype html>",
    '<html lang="en" data-theme="light">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${viewerCsp(sha256(script), sha256(style))}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="generator" content="Live Diagrams (livediagrams.dev): interactive HTML export">',
    // No favicon request: an empty icon of its own.
    '<link rel="icon" href="data:,">',
    "<title>Live Diagrams</title>",
    `<style>${style}</style>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `${STENCIL_ICONS_OPEN}${JSON.stringify(icons).replace(/</g, "\\u003c")}</script>`,
    PAYLOAD_BLOCK,
    `<script>${script}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * Builds the template. `plugins`: extra build checks to run on the viewer's bundle too (vite.config.ts passes
 * the private-example guard). Usable from Node on its own: `await buildViewerTemplate(process.cwd())`.
 */
export async function buildViewerTemplate(root: string, plugins: PluginOption[] = []): Promise<string> {
  return (await buildViewer(root, plugins)).html;
}

/** The template and the modules its script is made of (the tests check what's in and what isn't). */
export async function buildViewer(
  root: string,
  plugins: PluginOption[] = [],
): Promise<{ html: string; modules: string[] }> {
  // Vite and the React plugin read NODE_ENV for production mode (Vitest sets "test"): always production.
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    return await buildTemplate(root, plugins);
  } finally {
    process.env.NODE_ENV = env;
  }
}

async function buildTemplate(root: string, plugins: PluginOption[]): Promise<{ html: string; modules: string[] }> {
  const result = await build({
    configFile: false,
    root,
    base: "./",
    mode: "production",
    logLevel: "warn",
    // No environment variables (a prefix none has): none belongs in a file people pass around, and the
    // output stays fixed.
    envPrefix: "LIVE_DIAGRAMS_VIEWER_NEVER_",
    // The viewer stays English: its code calls t() like the app's, with no catalogs to switch to.
    plugins: [
      viewerSwaps(root),
      stencilTablePlugin(VIEWER_STENCIL_FIELDS),
      i18n({ catalogs: false }),
      react(),
      eagerImports(),
      ...plugins,
    ],
    define: {
      // A production build whatever the process says (the e2e build, Vitest), so the output never varies.
      "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env.DEV": "false",
      "import.meta.env.PROD": "true",
      "import.meta.env.MODE": JSON.stringify("production"),
      "import.meta.env.VITE_E2E": JSON.stringify(""),
      // Test-only engine oracles fold out (vite.config.ts).
      __TEST_ORACLES__: "false",
      // The lazy surfaces' chunk names, which only tests read (vite.config.ts).
      __LAZY_SURFACE_METADATA__: "false",
      // Nor does it play What breaks first (src/sim/luck.ts).
      __MESSAGE_LUCK__: "false",
      // And nothing is added to the diagram it shows (src/sim/joins.ts).
      __RUN_JOINS__: "false",
      __BUILD_SHA__: JSON.stringify(""),
      // The public site's switches (src/lib/deployment.ts): the viewer has no links or AI of its own anyway.
      ...deploymentDefines({}),
    },
    build: {
      write: false,
      copyPublicDir: false,
      modulePreload: false,
      cssCodeSplit: false,
      reportCompressedSize: false,
      assetsInlineLimit: 0,
      rolldownOptions: {
        input: resolve(root, VIEWER_ENTRY),
        // Vite's preload helper passes import.meta.url beside each lazy import; with every import inlined it
        // preloads nothing, so the IIFE's `{}` in its place is harmless.
        onwarn(warning, warn) {
          if (warning.code !== "EMPTY_IMPORT_META") warn(warning);
        },
        output: {
          format: "iife",
          codeSplitting: false,
          entryFileNames: "viewer.js",
          assetFileNames: "[name][extname]",
        },
      },
    },
  });
  const output = (Array.isArray(result) ? result : [result]).flatMap((r) => (r as Rollup.RolldownOutput).output);
  const chunks = output.filter((o): o is Rollup.OutputChunk => o.type === "chunk");
  const assets = output.filter((o): o is Rollup.OutputAsset => o.type === "asset");
  if (chunks.length !== 1) throw new Error(`interactive viewer: expected one script, got ${chunks.length}`);
  const others = assets.filter((a) => !a.fileName.endsWith(".css"));
  if (others.length)
    throw new Error(
      `interactive viewer: files the page would have to fetch: ${others.map((a) => a.fileName).join(", ")}`,
    );
  const css = assets.map((a) => String(a.source)).join("");
  // A style sheet leaves no code in the script, so it counts whenever it's part of the build.
  const modules = Object.entries(chunks[0].modules)
    .filter(([id, m]) => m.renderedLength > 0 || id.endsWith(".css"))
    .map(([id]) => id.replaceAll("\\", "/"));
  return { html: assembleTemplate(chunks[0].code.trim(), fontFaces(root) + css.trim()), modules };
}

/** The template's file name in a build: its content's hash in the name. */
export const templateFileName = (template: string) =>
  `export/interactive-viewer-${createHash("sha256").update(template).digest("hex").slice(0, 10)}.html`;

/**
 * Builds the template beside the app and tells the app where it is (`virtual:interactive-viewer`). In the dev
 * server it's built on first request, again after a change.
 */
export function interactiveViewer(
  plugins: () => PluginOption[] = () => [],
): Plugin & { api: { template: () => Promise<string> } } {
  let root = process.cwd();
  let isBuild = false;
  let template: Promise<string> | undefined;
  const get = () => (template ??= buildViewerTemplate(root, plugins()));
  return {
    name: "interactive-viewer",
    /** The current template (the agent skill's /skill/ folder and zip serve it: scripts/skill-assets.ts). */
    api: { template: () => get() },
    configResolved(config) {
      root = config.root;
      isBuild = config.command === "build";
    },
    buildStart() {
      // A fresh template per build (the watcher's rebuilds too); started now, beside the app's own build.
      template = undefined;
      if (isBuild) void get().catch(() => {});
    },
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      const path = isBuild ? templateFileName(await get()) : DEV_PATH;
      return `/** The Interactive HTML template, relative to the page (scripts/interactive-viewer.ts). */\nexport const templatePath = ${JSON.stringify(path)};\n`;
    },
    async generateBundle() {
      if (!isBuild) return;
      const html = await get();
      this.emitFile({ type: "asset", fileName: templateFileName(html), source: html });
    },
    configureServer(server: ViteDevServer) {
      server.watcher.on("change", () => (template = undefined));
      server.middlewares.use(`/${DEV_PATH}`, (_req, res, next) => {
        get().then(
          (html) => {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(html);
          },
          (error: unknown) => {
            template = undefined;
            next(error);
          },
        );
      });
    },
  };
}
