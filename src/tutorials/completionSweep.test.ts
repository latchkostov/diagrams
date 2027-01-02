import "../sim/cache/cacheRuntime";
import { planTurn } from "../ai/ui/apply";
import { parseReply } from "../ai/ui/reply";
import { workerReply, renameReply } from "./catalog/agentReplies";
import { HistoryController } from "../editor/historyController";
import { toFlow, fromFlow } from "../canvas/convert";
import { runChecks } from "../checks/run";
import { importFiles } from "../interop/formats";
import { importCompose } from "../interop/infra/pipeline";
import { observationPorts } from "../lib/observations";
import { visibilityFixtures } from "./visibility.fixture";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasInteraction } from "../canvas/interaction/canvasInteraction";
import {
  editorModeStep,
  initialEditorMode,
  type EditorModeEvent,
  type EditorModeState,
} from "../canvas/interaction/mode";
import { GROUP_PREFIX } from "../canvas/types";
import type { EditorApi } from "../editor/types";
import { effectiveCallerPolicy } from "../editor/callerPolicy";
import { LiveController, type LiveState } from "../live/controller";
import { liveActions } from "../live/liveActions";
import { liveSubmenus } from "../live/liveSubmenus";
import { addConsumer } from "../live/addConsumer";
import { planningHost } from "../live/planningHost";
import { capacityView } from "../live/capacityView";
import { freePlaySimulation, withFix } from "../live/capacityModel";
import { capacityOverlay } from "../live/capacityOverlay";
import type { LiveUi } from "../live/context";
import type { SlowState } from "../live/slowmo/session";
import { withSavedSimulation } from "./simulations";
import { actionRegistry, type MenuNode } from "../editor/actions";
import { inferKind } from "../stencils/edgeKind";
import type {
  AnnotationKind,
  DiagramEdge,
  DiagramFile,
  DiagramNode,
  Expectation,
  Side,
  Simulation,
} from "../model/types";
import type { paletteHost } from "../palette/host";
import { allTutorials as tutorials } from "./catalog";
import { commandPalette } from "./catalog/commandPalette";
import { annotate } from "./catalog/annotate";
import { arrange } from "./catalog/arrange";
import { sharePresent } from "./catalog/sharePresent";
import { insertOnEdge } from "./catalog/insertOnEdge";
import { boundaries } from "./catalog/boundaries";
import { partitions } from "./catalog/partitions";
import { outbox } from "./catalog/outbox";
import { threadsBlock } from "./catalog/threadsBlock";
import { timeoutsPools } from "./catalog/timeoutsPools";
import { autoscaling } from "./catalog/autoscaling";
import { scaleToZero } from "./catalog/scaleToZero";
import { webhooks } from "./catalog/webhooks";
import { retryStorm } from "./catalog/retryStorm";
import { backoffBudget } from "./catalog/backoffBudget";
import { circuitBreaker } from "./catalog/circuitBreaker";
import { rateLimit } from "./catalog/rateLimit";
import { sharedApiQuotas } from "./catalog/sharedApiQuotas";
import { backlogLag } from "./catalog/backlogLag";
import { dependencies2 } from "./catalog/dependencies2";
import { studyCheckout } from "./catalog/studyCheckout";
import { studyDispatch } from "./catalog/studyDispatch";
import { studyPayments } from "./catalog/studyPayments";
import { studyFanout } from "./catalog/studyFanout";
import { studyRag } from "./catalog/studyRag";
import { studyCells } from "./catalog/studyCells";
import { dependencyVisibility } from "../canvas/dependencyVisibility";
import { traceSlowmo } from "./catalog/traceSlowmo";
import { authorADrill } from "./catalog/authorADrill";
import { faults } from "./catalog/faults";
import { stencils } from "../stencils/registry";
import { editorHarness } from "../test/editorHarness";
import { overlaps } from "../canvas/placement";
import { groupOf } from "../canvas/membership";
import { inStep } from "./machine";
import { observeSteps, resolveSubjects } from "./checks";
import { savedProgress, saveProgress } from "./progress";
import { createTutorialRunner } from "./runner";
import type { Check, Demo, PatchValue, PropPatch, Tutorial, TutorialStep } from "./types";
import { patchProps } from "./paths";
import { repairedRun, type RepairTarget } from "./repair";
import { resolve } from "./paths";
import { simulationEdges } from "../sim/topology";
import { LiveSync } from "../live/session/liveSync";
import { capacitySaveCandidate } from "../live/inputEdits";
import { capacitySaveError } from "../live/capacityPersistence";
import {
  addNameFixture,
  liveControlsFixture,
  livePanelsFixture,
  metricsFixture,
  membershipFixture,
  pathsFixture,
  savedSimulationsFixture,
  slowMotionFixture,
  tutorialFixtures,
} from "../test/tutorialFixtures";

/**
 * The runner's completion contract, swept over every step of every tutorial in the catalog (src/tutorials/catalog):
 *
 *   (a) Skip from `active` advances to the next step.
 *   (b) A learner's own edit that leaves its settlement pending (a name still being typed, an annotation's editor still
 *       open, the wrong selection) waits in `completing`; Skip from there advances without repeating an edit.
 *   (c) Continue from a step saved there lands on it (or on the first later step a fresh sandbox already satisfies,
 *       as Skip would), with no extra input and without saving lower progress.
 *   (d) Show me changes neither the selection nor the document, and Skip still advances after it.
 *
 * The sandbox below stands in for the canvas with the editor's real semantics where a step depends on them: a new
 * node is selected, connect is idempotent, an annotation opens its editor (committed with the render, then focused),
 * and the editor's mode is the real reducer (mode.ts). Live is the real controller (src/live/controller.ts) over the
 * sandbox's document, so metric checks read real replicas and counters; its time moves only when a case advances it.
 * A step Skip passes over (its predecessor's demo already did it) can't be current, so its cases assert it's complete
 * instead. The runner's fixture lessons (src/test/tutorialFixtures.ts) go through the same cases as the catalog.
 */

const quarantineReason = "quarantined: see docs/backlog/2026-10-24-tutorials-quarantine.md";
const itFor = (tutorial: Tutorial) =>
  tutorial.quarantined
    ? (name: string, fn: () => void | Promise<void>) => it.skip(`${name} (${quarantineReason})`, fn)
    : it;

const cleanup: (() => void)[] = [];
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
});
afterEach(() => {
  cleanup.reverse().forEach((f) => f());
  cleanup.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const startOf = (tutorial: Tutorial): DiagramFile =>
  structuredClone(
    typeof tutorial.start === "function"
      ? tutorial.start()
      : (JSON.parse(readFileSync(join("src/examples", `${tutorial.start.example}.json`), "utf8")) as DiagramFile),
  );

/**
 * lateAdds: a new node lands in the document after the editor call that made it returns, as the editor's commits do.
 * lateConnects: a repaired connection also commits after connect returns, including when its nodes already exist.
 * lazyLive: going live shows free play first; Live's actions arrive a task later, as the lazy session's chunk mounts
 * them, and a queued saved run a task after that (the session's own effect activates it).
 */
function sandbox(
  tutorial: Tutorial,
  {
    lateAdds = false,
    lateConnects = false,
    lazyLive = false,
    savedDocument = undefined as DiagramFile | undefined,
  } = {},
) {
  let diagram = savedDocument ?? startOf(tutorial);
  let version = 0;
  const source = { documentId: "tutorial-sandbox", identity: {} };
  let mode: EditorModeState = { ...initialEditorMode, annotating: null };
  let made = 0;
  const docs = new Set<() => void>();
  const modes = new Set<(m: EditorModeState, p: EditorModeState) => void>();
  const sessions = new Set<() => void>();
  const pending = new Set<Promise<void>>();
  const track = <T>(p: Promise<T>): Promise<T> => {
    const settled = p.then(
      () => {},
      () => {},
    );
    pending.add(settled);
    void settled.finally(() => pending.delete(settled));
    return p;
  };
  const microtask = (f: () => void) => void track(Promise.resolve().then(f));
  const notify = () => docs.forEach((f) => f());
  const toMode = (event: EditorModeEvent) => {
    const previous = mode;
    mode = editorModeStep(mode, event);
    if (mode !== previous) modes.forEach((f) => f(mode, previous));
  };
  const select = (ids: readonly string[]) => toMode({ type: "selection", ids });
  const history = tutorial.steps.some((step) => step.reconstruct)
    ? new HistoryController(toFlow(diagram), 0)
    : undefined;
  /** A document write, and the canvas republishing it. */
  const write = (next: DiagramFile) => {
    const simulationsBefore = diagram.simulations;
    history?.commit(toFlow(next), undefined, version + 1);
    diagram = next;
    version++;
    notify();
    if (tutorial.id === "checks-and-fixes")
      microtask(() =>
        observationPorts.checks.publish({
          ...source,
          status: "done",
          result: runChecks(diagram),
        }),
      );
    // Live takes the edit after the canvas republishes it: props patched in, a topology change rebuilt.
    controller?.updateDiagram(diagram);
    // Saved simulations reach the session as LiveSession re-renders: its list, then LiveSync's replay of the selected
    // run (useLiveDiagramChanges), never inside the write.
    if (controller && diagram.simulations !== simulationsBefore) renderUi();
  };
  /** A node-adding write: now, or once the editor's call has returned. */
  const commit = (make: () => DiagramFile) => (lateAdds ? microtask(() => write(make())) : write(make()));
  let controller: LiveController | undefined;
  let offController: (() => void) | undefined;
  let offActions: (() => void) | undefined;
  let offUi: (() => void) | undefined;
  /** Live's panels, as the session holds them; published with its controller (planningHost), as LiveSession does. */
  const panels = { capacityOpen: false, panelOpen: false, events: { open: false, nodeId: null as string | null } };
  /**
   * The session's unsaved draft (useLiveSessionState's draftRef/draft) and the commands over it, as useLiveCommands
   * has them on master: Run keeps a working copy a draft unless it equals the saved one; Save writes the document and
   * ends a draft of that id; selecting a run prefers the draft of that id. Nothing else writes the session.
   */
  let draft: Simulation | null = null;
  /** The Simulations panel's working copy (SimPanel's local state), while it's open on a run. */
  let panelCopy: Simulation | null = null;
  let closedPanelCopy: Simulation | null = null;
  let liveSync: LiveSync | undefined;
  const session = {
    get draft() {
      return draft;
    },
    get panelCopy() {
      return panelCopy;
    },
    get closedPanelCopy() {
      return closedPanelCopy;
    },
    openPanel(sim: Simulation | null) {
      panelCopy = sim && structuredClone(sim);
    },
    /** The panel's own edit command, as SimPanel registers it: only the run it shows. */
    editPanelCopy(id: string, edit: (sim: Simulation) => Simulation) {
      if (panelCopy?.id === id) panelCopy = edit(panelCopy);
    },
    selectSimulation(id: string | null) {
      const c = controller!;
      const sim = id ? (draft?.id === id ? draft : diagram.simulations?.find((s) => s.id === id)) : null;
      c.selectSimulation(sim ?? null);
      if (sim) c.setTraffic(false);
      c.setPlaying(true);
    },
    runDraft(sim: Simulation) {
      const c = controller!;
      if (c.selectSimulation(sim) === "rejected") return;
      const saved = (diagram.simulations ?? []).some(
        (s) => s.id === sim.id && JSON.stringify(s) === JSON.stringify(sim),
      );
      draft = saved ? null : sim;
      c.setTraffic(false);
      c.setPlaying(true);
      renderUi();
    },
    saveSimulation(sim: Simulation) {
      const list = [...(diagram.simulations ?? [])];
      const i = list.findIndex((s) => s.id === sim.id);
      if (i >= 0) list[i] = sim;
      else list.push(sim);
      if (capacitySaveError({ ...diagram, simulations: list })) return false;
      editor.updateMeta({ simulations: list });
      if (draft?.id === sim.id) draft = null;
      renderUi();
      return true;
    },
  };
  /** Live's panels publish as LiveSession renders: after the call that changed them, never inside it. */
  const renderUi = () => microtask(publishUi);
  const publishUi = () => {
    const c = controller;
    if (!c) return;
    liveSync ??= new LiveSync(c);
    liveSync.simulations(diagram.simulations ?? [], () => draft?.id);
    offUi?.();
    offUi = planningHost.publish({
      controller: c,
      slowmo: slow,
      openSequence: () => {
        const trace = c.getState().trace?.current;
        if (trace)
          observationPorts.sequence.publish({
            ...source,
            traceId: trace.rootId,
            open: true,
            arrows: trace.steps.filter((s) => s.kind === "send").length,
          });
      },
      simulations: diagram.simulations ?? [],
      draft,
      saveSimulation: session.saveSimulation,
      runDraft: session.runDraft,
      editPanelCopy: session.editPanelCopy,
      ...panels,
      events: { ...panels.events },
      openCapacity: (open = true) => {
        panels.capacityOpen = open;
        if (open) capacityOverlay.showForSession();
        renderUi();
      },
      showEvents: (nodeId: string | null, open = true) => {
        panels.events = { open, nodeId };
        renderUi();
      },
      openPanel: () => {
        panels.panelOpen = true;
        renderUi();
      },
      closePanel: () => {
        panels.panelOpen = false;
        closedPanelCopy = panelCopy;
        panelCopy = null;
        renderUi();
      },
    } as unknown as LiveUi);
  };
  /** Slow motion, as its session publishes it: started by Live's actions, played to the end of its script. */
  const slowListeners = new Set<() => void>();
  const SLOW_SCRIPT = { duration: 1200 };
  let slowState: Pick<SlowState, "status" | "playing" | "t"> & { script: { duration: number } | null } = {
    status: "off",
    playing: false,
    t: 0,
    script: null,
  };
  const setSlow = (next: typeof slowState) => {
    slowState = next;
    slowListeners.forEach((f) => f());
  };
  const slow = {
    getState: () => slowState,
    subscribe: (f: () => void) => {
      slowListeners.add(f);
      return () => void slowListeners.delete(f);
    },
    pause: () => setSlow({ ...slowState, playing: false }),
    seek: (t: number) => setSlow({ ...slowState, t: Math.max(0, Math.min(SLOW_SCRIPT.duration, t)) }),
    step: (_dir: 1 | -1) =>
      setSlow({
        ...slowState,
        playing: false,
        t: Math.min(SLOW_SCRIPT.duration, slowState.t + SLOW_SCRIPT.duration / 4),
      }),
    end: () => setSlow({ status: "off", playing: false, t: 0, script: null }),
    start: () => setSlow({ status: "on", playing: true, t: 0, script: SLOW_SCRIPT }),
    /** Its replay plays on: at the end of the script it stops there (the machine's `finished`). */
    play(ms: number) {
      if (slowState.status !== "on" || !slowState.playing) return;
      const t = Math.min(SLOW_SCRIPT.duration, slowState.t + ms);
      setSlow({ ...slowState, t, playing: t < SLOW_SCRIPT.duration });
    },
  };
  /** The same capacity calculation and saved-run fix as the real Apply fix control. */
  const capacityFix = () => {
    const c = controller;
    if (!c || !capacityOverlay.get()) return undefined;
    const state = c.getState();
    return capacityView(diagram, state.running ?? freePlaySimulation(diagram, state.inputs)).fix ?? undefined;
  };
  /** Live's own actions over this run, as its session registers them: Skip's controls press these rows. */
  const actionsOf = (c: LiveController) =>
    liveActions(
      {
        controller: c,
        slowMotionActive: () => slowState.status !== "off",
        openInject: () => {},
        startStorm: () => {},
        showEvents: () => {},
        trace: () => {},
        tracing: () => null,
        traceNext: (nodeId) => c.traceNext(nodeId),
        traceSlowest: () => {},
        traceDeadLettered: () => controller?.traceDeadLettered(),
        slowMotion: () => slow.start(),
        slowMotionTrace: () => {},
        canReplayTrace: () => false,
        endTrace: () => c.endTrace(),
        tracingMessage: () => c.getState().trace !== null,
        flash: () => {},
        messageType: () => "",
        openRecord: () => {},
      },
      liveSubmenus,
    );
  const goLive = (simulation?: string) => {
    hostState.canvas.live = true;
    const mounting = !controller;
    if (!controller) {
      controller = new LiveController(diagram);
      offController = controller.subscribe(() => sessions.forEach((f) => f()));
    }
    const c = controller;
    const publishLive = () => {
      notify();
      sessions.forEach((f) => f());
    };
    // As Live's session does (useLiveSessionState, useLiveCommands): it mounts in free play with Continuous traffic,
    // playing; a saved run starts with its own traffic only (Continuous traffic off), playing.
    const mount = () => {
      if (controller !== c || !mounting) return;
      c.setTraffic(true);
      c.setPlaying(true);
      hostState.session.state = c.getState;
      offActions = actionRegistry.register([
        ...actionsOf(c),
        {
          id: "sim.capacity-fix",
          section: "simulation",
          targets: ["canvas"],
          modes: ["live"],
          paletteOnly: true,
          label: "Apply fix",
          when: () => !!capacityFix(),
          run: () => {
            const fix = capacityFix();
            if (!fix) return;
            const base = c.getState().simulation;
            if (base) {
              const next = withFix(base, fix);
              editor.updateMeta({
                simulations: (diagram.simulations ?? []).map((sim) => (sim.id === next.id ? next : sim)),
              });
              c.setBase(next);
            } else {
              for (const change of fix.changes) editor.setNodeProps(change.nodeId, { [change.key]: change.to });
            }
          },
        },
      ]);
      publishUi();
    };
    const run = () => {
      if (controller !== c || !simulation) return;
      session.selectSimulation(simulation);
    };
    if (!lazyLive) {
      mount();
      run();
      return publishLive();
    }
    // The canvas republishes as the live view takes over: for a moment there's no editor to act through.
    const editorApi = hostState.canvas.editor;
    if (mounting) hostState.canvas.editor = undefined as unknown as EditorApi;
    publishLive();
    const later = (f: () => void) =>
      track(
        new Promise<void>((resolve) =>
          setTimeout(() => {
            try {
              f();
            } finally {
              resolve();
            }
          }, 0),
        ),
      );
    later(() => {
      hostState.canvas.editor = editorApi;
      publishLive();
      later(() => {
        mount();
        publishLive();
        later(() => {
          run();
          publishLive();
        });
      });
    });
  };
  const leaveLive = () => {
    hostState.canvas.live = false;
    slow.end();
    offUi?.();
    offUi = undefined;
    panels.capacityOpen = panels.panelOpen = false;
    panels.events = { open: false, nodeId: null };
    capacityOverlay.endSession();
    hostState.session.state = () => undefined;
    offActions?.();
    offActions = undefined;
    offController?.();
    controller?.dispose();
    controller = undefined;
    // The session's draft and panel go with it, as LiveSession unmounts.
    draft = null;
    panelCopy = null;
    liveSync = undefined;
    notify();
  };
  cleanup.push(() => {
    leaveLive();
    // Module stores outlive a sandbox: the next lesson starts as a fresh app would.
    capacityOverlay.set(false);
  });
  const isGroup = (id: string) => !!diagram.groups?.some((g) => g.id === id);
  const newNode = (stencil: string): DiagramNode => ({
    id: `made-${++made}`,
    stencil,
    label: "New",
    x: 200 * made,
    y: 500,
  });
  const newEdge = (from: string, to: string): DiagramEdge => ({
    id: `edge-${++made}`,
    from,
    to,
    kind: inferKind(diagram.nodes.find((n) => n.id === from)?.stencil, diagram.nodes.find((n) => n.id === to)?.stencil),
  });
  const patchEdge = (id: string, patch: Partial<DiagramEdge>) =>
    write({ ...diagram, edges: diagram.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  const historyStep = (action: "undo" | "redo") => {
    if (!history) throw new Error("History is not enabled for this fixture");
    const snapshot = history.step(action, { nodes: [], edges: [] });
    if (!snapshot) return;
    diagram = fromFlow(snapshot.meta, snapshot.nodes, snapshot.edges);
    version++;
    observationPorts.history.publish({ ...source, action });
    notify();
  };
  const editor = {
    canUndo: () => !!history && history.history.index > 0,
    canRedo: () => !!history && history.history.index < history.history.entries.length - 1,
    undo: () => historyStep("undo"),
    redo: () => historyStep("redo"),
    getDiagram: () => diagram,
    // Live demos reveal Properties before changing a setting; this headless host models the editor API.
    openInspector: vi.fn(),
    getNode: (id: string) => diagram.nodes.find((node) => node.id === id),
    getEdge: (id: string) => diagram.edges.find((edge) => edge.id === id),
    getDocumentVersion: () => ({ identity: source.identity, revision: version }),
    getSelection: () => ({
      nodeIds: mode.selection.filter((id) => diagram.nodes.some((n) => n.id === id)),
      groupIds: mode.selection.filter((id) => id.startsWith(GROUP_PREFIX)).map((id) => id.slice(GROUP_PREFIX.length)),
      edgeIds: mode.selection.filter((id) => diagram.edges.some((e) => e.id === id)),
    }),
    clearSelection: () => select([]),
    select: ({
      nodeIds = [],
      groupIds = [],
      edgeIds = [],
    }: {
      nodeIds?: string[];
      groupIds?: string[];
      edgeIds?: string[];
    }) => select([...nodeIds, ...groupIds.map((g) => GROUP_PREFIX + g), ...edgeIds]),
    applyDiagram: (next: DiagramFile) => write(structuredClone(next)),
    deleteElements: ({ edgeIds = [], nodeIds = [] }: { edgeIds?: string[]; nodeIds?: string[] }) =>
      write({
        ...diagram,
        nodes: diagram.nodes.filter((n) => !nodeIds.includes(n.id)),
        edges: diagram.edges.filter(
          (e) => !edgeIds.includes(e.id) && !nodeIds.includes(e.from) && !nodeIds.includes(e.to),
        ),
      }),
    asOne: <T>(run: () => T) => run(),
    addNode(stencil: string): string {
      return editor.addStencil(stencil);
    },
    addStencil(stencil: string) {
      const node = newNode(stencil);
      commit(() => ({ ...diagram, nodes: [...diagram.nodes, node] }));
      select([node.id]);
      return node.id;
    },
    createConnected({ from, stencil }: { from: string; stencil: string }) {
      const node = newNode(stencil);
      // Quick-add infers from the new stencil before its node is committed, as the real editor does.
      const edge = {
        ...newEdge(from, node.id),
        kind: inferKind(diagram.nodes.find((n) => n.id === from)?.stencil, stencil),
      };
      commit(() => ({ ...diagram, nodes: [...diagram.nodes, node], edges: [...diagram.edges, edge] }));
      select([node.id]);
      return { id: node.id, edge: edge.id, merge: "add" };
    },
    connect(from: string, to: string, sides?: { sourceSide?: Side; targetSide?: Side }) {
      const existing = diagram.edges.find((e) => e.from === from && e.to === to);
      if (existing) {
        // The same pair again: its sides change, never a second connection.
        if (sides) {
          patchEdge(existing.id, sides);
          select([existing.id]);
        }
        return existing.id;
      }
      const edge = { ...newEdge(from, to), ...sides };
      const publish = () => write({ ...diagram, edges: [...diagram.edges, edge] });
      if (lateConnects) microtask(publish);
      else publish();
      return edge.id;
    },
    updateNode: (id: string, patch: Partial<DiagramNode>) =>
      write({ ...diagram, nodes: diagram.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }),
    updateGroup: (id: string, patch: { label?: string }) =>
      write({ ...diagram, groups: diagram.groups?.map((g) => (g.id === id ? { ...g, ...patch } : g)) }),
    updateEdge: patchEdge,
    updateMeta: (patch: Partial<DiagramFile>) => write({ ...diagram, ...patch }),
    setEdgeProps: (id: string, props: Record<string, unknown>) =>
      patchEdge(id, { props: { ...diagram.edges.find((e) => e.id === id)?.props, ...props } }),
    setNodeProps: (id: string, props: Record<string, unknown>) =>
      editor.updateNode(id, { props: { ...diagram.nodes.find((n) => n.id === id)?.props, ...props } }),
    reconnectEdge: (id: string, end: "source" | "target", to: string) =>
      patchEdge(id, end === "target" ? { to } : { from: to }),
    insertNode(edgeId: string, stencil: string) {
      const old = diagram.edges.find((e) => e.id === edgeId);
      if (!old) return null;
      const node = newNode(stencil);
      write({
        ...diagram,
        nodes: [...diagram.nodes, node],
        edges: [
          ...diagram.edges.filter((e) => e !== old),
          { ...old, to: node.id },
          { ...old, id: `${old.id}-out`, from: node.id },
        ],
      });
      select([node.id]);
      return { id: node.id, edge: old.id, merge: "insert" };
    },
    insertIntoEdge(edgeId: string, id: string) {
      const old = diagram.edges.find((e) => e.id === edgeId);
      if (!old) return false;
      write({
        ...diagram,
        edges: [
          ...diagram.edges.filter((e) => e !== old),
          { ...old, to: id },
          { ...old, id: `${old.id}-out`, from: id },
        ],
      });
      return true;
    },
    moveIntoBoundary(ids: readonly string[], groupId: string) {
      return track(
        (async () => {
          const h = editorHarness(diagram);
          const changed = await h.api.moveIntoBoundary(ids, groupId);
          if (changed) write(h.api.getDiagram());
          return changed;
        })(),
      );
    },
    groupNodes(ids: string[]) {
      const id = `box-${++made}`;
      const members = diagram.nodes.filter((n) => ids.includes(n.id));
      const x = Math.min(...members.map((n) => n.x)) - 40,
        y = Math.min(...members.map((n) => n.y)) - 60;
      write({
        ...diagram,
        groups: [...(diagram.groups ?? []), { id, label: "Boundary", x, y, width: 900, height: 300 }],
        nodes: diagram.nodes.map((n) => (ids.includes(n.id) ? { ...n, group: id } : n)),
      });
      select([GROUP_PREFIX + id]);
      // A new boundary's Label takes focus: it's being named.
      toMode({ type: "field.focused", target: GROUP_PREFIX + id });
      return id;
    },
    addAnnotation(kind: AnnotationKind) {
      const id = `ann-${++made}`;
      // In the browser's order: the editor reports its opening editor first (CanvasView's setEditing port), then the
      // annotation is inserted, which something can already observe; in the commit, the editor's field takes focus in
      // its own layout effect (a child's runs first), the canvas reports the selection, then republishes.
      toMode({ type: "annotating", id });
      write({
        ...diagram,
        annotations: [...(diagram.annotations ?? []), { id, kind, text: "", x: 0, y: -300, width: 240, height: 80 }],
      });
      toMode({ type: "field.focused", target: id });
      select([id]);
      notify();
      return id;
    },
    align(ids: string[]) {
      const y = Math.round(
        diagram.nodes.filter((n) => ids.includes(n.id)).reduce((sum, n) => sum + n.y, 0) / Math.max(1, ids.length),
      );
      write({ ...diagram, nodes: diagram.nodes.map((n) => (ids.includes(n.id) ? { ...n, y } : n)) });
    },
    startEditing: ({ kind, id }: { kind: string; id: string }) =>
      toMode({ type: "field.focused", target: kind === "group" ? GROUP_PREFIX + id : id }),
  };
  let readout: { kind: "node" | "edge"; id: string; pinned: boolean } | null = null;
  const readoutListeners = new Set<() => void>();
  const readouts = {
    get: () => readout,
    subscribe: (f: () => void) => {
      readoutListeners.add(f);
      return () => void readoutListeners.delete(f);
    },
  };
  /** The pointer over an item in Live, opening its hover card (or off everything). */
  const hover = (target: { kind: "node" | "edge"; id: string } | null) => {
    readout = target && { ...target, pinned: false };
    readoutListeners.forEach((f) => f());
  };
  const hostState = {
    canvas: {
      editor: editor as unknown as EditorApi,
      live: false,
      documentId: source.documentId,
      addStencil: editor.addStencil,
      // The palette's go-to selects; a tutorial's Show me must use revealNode, which only moves the camera.
      focusNode: vi.fn((id: string) => select([id])),
      revealNode: vi.fn(),
    },
    live: {
      goLive: () => goLive(),
      toggle: () => (hostState.canvas.live ? leaveLive() : goLive()),
    },
    session: {
      run: () => {},
      get disabledHint() {
        return slow.getState().status === "on" ? "Slow motion owns engine mutations" : undefined;
      },
      // Each session publishes its own controller's reader (useLiveSessionState): a remount is another session.
      state: (() => undefined) as () => LiveState | undefined,
      slowmo: slow,
      subscribe: (f: () => void) => {
        sessions.add(f);
        return () => void sessions.delete(f);
      },
    },
    pendingRun: null,
  };
  const host: Pick<typeof paletteHost, "get" | "subscribe"> &
    Partial<Pick<typeof paletteHost, "runSimulation" | "cancelRun">> = {
    get: () => hostState as unknown as ReturnType<typeof paletteHost.get>,
    subscribe: (f) => {
      docs.add(f);
      return () => void docs.delete(f);
    },
    runSimulation: (id: string) => {
      goLive(id);
      return true;
    },
    cancelRun: () => {},
  };
  cleanup.push(
    canvasInteraction.publish({
      get mode() {
        return mode;
      },
      setGuide: () => {},
      // The controller: naming.done for the mode, and the focus policy moves focus to the item (row N1). The field
      // that had focus blurs: a name is done, an annotation's editor commits and closes.
      dispatch: (event) => {
        toMode({ type: "naming.done" });
        if (mode.annotating === event.flowId) toMode({ type: "annotating", id: null });
        toMode({ type: "field.left" });
      },
      subscribeMode: (f) => {
        modes.add(f);
        return () => void modes.delete(f);
      },
      // Live's hover cards: attached while Live shows them, as NodeBadges attaches its readout layer.
      get readouts() {
        return hostState.canvas.live ? readouts : null;
      },
    }),
  );
  const app = { presenting: false, sharing: false };
  let agentCheckpoint: DiagramFile | undefined;
  const externalExport = (format: "svg" | "png" | "html") =>
    track(
      Promise.resolve().then(() => {
        observationPorts.exports.publish({ ...source, format, bytes: 100 });
      }),
    );
  const externalPeer = (action: "join" | "edit" | "watch" | "leave") =>
    track(
      Promise.resolve().then(() => {
        observationPorts.collaboration.publish({
          ...source,
          status: action === "leave" ? "left" : "joined",
          role: "creator",
          practice: { phase: action, viewerRefused: true, converged: true, run: "local-run", recovery: true },
        });
      }),
    );
  const externalAgent = (action: "add" | "rename" | "undo" | "revert") =>
    track(
      (async () => {
        if (action === "undo" || action === "revert") {
          const ids = new Set(agentCheckpoint?.nodes.filter((n) => n.stencil === "service.go").map((n) => n.id));
          const next =
            action === "undo"
              ? {
                  ...diagram,
                  nodes: diagram.nodes.filter((n) => !ids.has(n.id)),
                  edges: diagram.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)),
                }
              : agentCheckpoint;
          if (!next) throw new Error("Missing checkpoint");
          const changed = diagram.nodes.filter((n) => n.stencil === "service.go").map((n) => n.id);
          write(structuredClone(next));
          observationPorts.ai.publish({ ...source, kind: action, changed });
          return;
        }
        const existing = diagram.nodes.find((n) => n.stencil === "service.go");
        const reply =
          action === "add" && existing
            ? JSON.stringify({
                layout: "none",
                ops: [
                  { op: "update", target: existing.id, label: "Status worker" },
                  { op: "connect", from: "api", to: existing.id, kind: "async" },
                ],
              })
            : action === "add"
              ? workerReply
              : renameReply;
        const plan = planTurn(diagram, parseReply(reply));
        if (!plan.ok || !plan.hasChanges) throw new Error("Fixture refused");
        write(plan.next);
        if (action === "add") agentCheckpoint = structuredClone(plan.next);
        observationPorts.ai.publish({ ...source, kind: "change", changed: plan.changed });
      })(),
    );
  const runner = createTutorialRunner(tutorial, {
    exportArtifact: externalExport,
    localPeer: externalPeer,
    agentFixture: externalAgent,
    copyAiContext: () =>
      track(
        Promise.resolve().then(() => {
          observationPorts.ai.publish({ ...source, kind: "context", changed: ["api"], copiedBytes: 100 });
        }),
      ),
    openAi: () => {
      observationPorts.dock.publish({ ...source, tab: "ai", snap: "half", live: false, presenting: false });
    },
    shareChoices: () => {
      app.sharing = true;
      runner.appChanged({ ...app });
    },
    close: vi.fn(),
    host,
    initial: savedDocument ?? startOf(tutorial),
    importPractice: (signal) =>
      track(
        (async () => {
          const outcome = await importFiles([
            { name: "tutorial-status-compose.yaml", text: readFileSync("public/tutorial-status-compose.yaml", "utf8") },
          ]);
          signal.throwIfAborted();
          if (outcome.ok !== true) throw new Error("Fixture import failed");
          write(outcome.diagram);
          observationPorts.imports.publish({
            ...source,
            format: outcome.format,
            source: "tutorial-status-compose.yaml",
          });
        })(),
      ),
    present: (on) => {
      app.presenting = on;
      runner.appChanged({ ...app });
    },
  });
  cleanup.push(runner.connect());
  const subject = (name: string) => runner.getSnapshot().subjects[name]!;
  /** A Live registry row, as a menu offers it now (its availability guards included); throws if it isn't offered. */
  function pressRow(id: string, targetId?: string, kind: "node" | "edge" | "group" = "node") {
    const find = (items: MenuNode[]): (() => void) | undefined => {
      for (const item of items) {
        if (item.type !== "item" || item.disabled) continue;
        if (item.id === id) return item.run;
        const nested = item.children && find(item.children);
        if (nested) return nested;
      }
    };
    const run = find(
      actionRegistry.build({
        editor: editor as unknown as EditorApi,
        mode: "live",
        surface: "palette",
        selection: editor.getSelection(),
        ...(targetId === undefined
          ? { target: "canvas" as const }
          : kind === "edge"
            ? { target: "edge" as const, edgeId: targetId }
            : kind === "group"
              ? { target: "group" as const, groupId: targetId }
              : { target: "node" as const, nodeId: targetId }),
      }),
    );
    if (!run) throw new Error(`Live doesn't offer ${id} now`);
    run();
  }
  return {
    runner,
    get agentCheckpoint() {
      return agentCheckpoint;
    },
    editor,
    hostState,
    get mode() {
      return mode;
    },
    get version() {
      return version;
    },
    get diagram() {
      return diagram;
    },
    toMode,
    subject,
    app,
    pending,
    /** The sandbox's Live run, while it's live. */
    get live() {
      return controller;
    },
    /** Live's session commands (Run, Save, selection) and its unsaved draft. */
    session,
    /** The Inputs panel's Save to simulation (useLiveFixes.saveInputs on master), for the selected run. */
    saveInputs() {
      const c = controller!;
      const candidate = capacitySaveCandidate(diagram, c.getState().simulation, c.getState().inputs);
      c.flush();
      if (candidate.saved && session.saveSimulation(candidate.saved))
        c.commitInputs(candidate.saved, candidate.diagram);
    },
    slow,
    hover,
    /** Live's own registry row, pressed as the learner presses it in a menu. */
    press: (id: string, nodeId?: string) => pressRow(id, nodeId),
    /** The learner's own edit for a demo, through the UI's editor calls (not the runner's). */
    learn(demo: Demo) {
      const id = (name: string) => subject(name);
      const edge = (pair: readonly [string, string]) =>
        diagram.edges.find((e) => e.from === id(pair[0]) && e.to === id(pair[1]))!;
      switch (demo.kind) {
        case "copyAiContext":
          observationPorts.ai.publish({ ...source, kind: "context", changed: ["api"], copiedBytes: 100 });
          return;
        case "aiDock":
          observationPorts.dock.publish({ ...source, tab: "ai", snap: "half", live: false, presenting: false });
          return;
        case "shareChoices":
          app.sharing = true;
          return runner.appChanged({ ...app });
        case "exportArtifact":
          return externalExport(demo.format);
        case "localPeer":
          return externalPeer(demo.action);
        case "agentFixture":
          return externalAgent(demo.action);
        case "draftSimulation":
          return session.runDraft(demo.simulation);
        case "openSequence":
          return planningHost.get()?.openSequence?.();
        case "slowControl":
          if (demo.action === "pause") return slow.pause();
          if (demo.action === "step") return slow.step(1);
          return slow.end();
        case "importFixture": {
          const outcome = importCompose([
            { name: "tutorial-status-compose.yaml", text: readFileSync("public/tutorial-status-compose.yaml", "utf8") },
          ]);
          if (outcome.ok !== true) throw new Error("Fixture import failed");
          write(outcome.diagram);
          observationPorts.imports.publish({
            ...source,
            format: outcome.format,
            source: "tutorial-status-compose.yaml",
          });
          return;
        }
        case "stencil":
          return editor.updateNode(id(demo.subject), { stencil: demo.stencil });
        case "remove":
          return editor.deleteElements({ nodeIds: [id(demo.subject)] });
        case "add":
          return demo.after
            ? editor.createConnected({ from: id(demo.after), stencil: demo.stencil })
            : editor.addStencil(demo.stencil);
        case "connect":
          return editor.connect(id(demo.from), id(demo.to), {
            sourceSide: demo.sourceSide,
            targetSide: demo.targetSide,
          });
        case "reconnect":
          return editor.reconnectEdge(edge(demo.edge).id, "target", id(demo.to));
        case "insert":
          return editor.insertNode(edge(demo.edge).id, demo.stencil);
        case "field":
          return editor.updateNode(id(demo.subject), { [demo.field]: demo.value() });
        case "name":
          return editor.startEditing({ kind: "node", id: id(demo.subject) });
        case "rename":
          return diagram.edges.some((e) => e.id === id(demo.subject))
            ? patchEdge(id(demo.subject), { label: demo.label() })
            : isGroup(id(demo.subject))
              ? editor.updateGroup(id(demo.subject), { label: demo.label() })
              : editor.updateNode(id(demo.subject), { label: demo.label() });
        case "prop":
          return demo.edge
            ? editor.setEdgeProps(edge(demo.edge).id, demo.props)
            : editor.setNodeProps(id(demo.subject), demo.props);
        case "patch": {
          // The learner's own edit to the same effect, through the inspector's prop writes (the diagram's own props).
          const target = demo.edge ? edge(demo.edge) : diagram.nodes.find((n) => n.id === id(demo.subject))!;
          const changed = patchProps(target.props, demo.patches) ?? {};
          return demo.edge ? editor.setEdgeProps(target.id, changed) : editor.setNodeProps(target.id, changed);
        }
        case "relation":
          return patchEdge(edge([demo.from, demo.to]).id, {
            relation: demo.relation,
            ...(demo.edgeKind ? { kind: demo.edgeKind } : {}),
          });
        case "group":
          return editor.groupNodes(demo.subjects.map(id));
        case "annotate":
          return editor.addAnnotation(demo.annotation);
        case "runSimulation":
          return host.runSimulation!(demo.id);
        case "select":
          return select(demo.subjects.map(id));
        case "member":
          return editor.updateNode(id(demo.subject), { group: id(demo.boundary) });
        case "align":
          return editor.align(demo.subjects ? demo.subjects.map(id) : editor.getSelection().nodeIds);
        case "dependencies":
          return dependencyVisibility.set(demo.visible);
        case "present":
          app.presenting = demo.on;
          return runner.appChanged({ ...app });
        case "live":
          return goLive();
        case "traffic":
          return controller!.setTraffic(demo.on);
        case "trace":
          if (demo.deadLetter) return controller!.traceDeadLettered();
          if (controller!.getState().trace) return;
          return controller!.traceNext(demo.subject ? id(demo.subject) : undefined);
        case "fault": {
          const target = demo.edge ? edge(demo.edge).id : id(demo.subject);
          const group = isGroup(target);
          // An uncut link offers Cut, not Restore: a restore demo has nothing for the learner to do.
          if (
            demo.restore &&
            demo.fault === "cut" &&
            !controller!.getState().snapshot.faults?.some((fault) => fault.kind === "link" && fault.edge === target)
          )
            return;
          // As the Fault menu offers them: Take down and Cut toggle (their Restore is the same row).
          const action =
            demo.fault === "cut"
              ? "sim.cut-link"
              : demo.fault === "down"
                ? group
                  ? "sim.boundary-down"
                  : "sim.kill"
                : demo.restore
                  ? "sim.clear-faults"
                  : demo.fault === "slow"
                    ? "sim.slow:5"
                    : "sim.failure:0.5";
          return pressRow(action, target, demo.edge ? "edge" : group ? "group" : "node");
        }
        case "slowmo":
          return demo.subject ? pressRow("sim.slowmo-from", id(demo.subject)) : slow.start();
        case "inject":
          return pressRow(`sim.inject:${demo.count}`, id(demo.subject));
        case "applyFix":
          return pressRow("sim.capacity-fix");
        case "inputs":
          return controller!.setInputs({ ...controller!.getState().inputs, [demo.input]: demo.value });
        case "openView": {
          const ui = planningHost.get()!;
          const open = demo.open ?? true;
          if (demo.view === "capacity") return capacityOverlay.set(open);
          if (demo.view === "inputs") return ui.openCapacity(open);
          if (demo.view === "events") return ui.showEvents(demo.subject ? id(demo.subject) : null, open);
          if (!open) return ui.closePanel();
          return ui.openPanel();
        }
        case "saveSimulation": {
          const simulations = withSavedSimulation(diagram, {
            ...demo,
            drills: demo.drills?.map((d) => ({ ...d, target: d.target ? id(d.target) : undefined })),
          });
          return simulations && editor.updateMeta({ simulations });
        }
        case "continueNote":
          // The learner reads the note, then presses its Continue.
          if (controller?.getState().run?.waiting) controller.resume();
          return;
      }
    },
  };
}
type Sandbox = ReturnType<typeof sandbox>;

it("author-a-drill: Skip can run after the learner saved their Drill under another id", async () => {
  const s = sandbox(authorADrill);
  const run = authorADrill.steps.findIndex((step) => step.id === "run");
  expect(await reach(s, authorADrill, run)).toBe(true);
  s.editor.updateMeta({
    simulations: s.diagram.simulations?.map((sim) => (sim.id === "simulation" ? { ...sim, id: "learner-drill" } : sim)),
  });
  await skip(s, authorADrill);
  expect(state(s).value).toBe("finished");
  expect(s.diagram.simulations?.some((sim) => sim.id === "learner-drill")).toBe(true);
});

it("author-a-drill: closing the editor at Run keeps progress until the saved Drill is picked", async () => {
  const s = sandbox(authorADrill);
  const run = authorADrill.steps.findIndex((step) => step.id === "run");
  expect(await reach(s, authorADrill, run)).toBe(true);
  cleanup.push(planningHost.publish({ ...planningHost.get()!, panelOpen: false }));
  expect(state(s)).toMatchObject({ index: run, value: "active" });
  s.live!.selectSimulation(s.diagram.simulations!.find((sim) => sim.id === "simulation")!);
  expect(state(s)).toMatchObject({ index: run, value: "active" });
  s.live!.setTraffic(true);
  for (let frame = 0; frame < 60; frame++) s.live!.advance(100);
  s.live!.publish();
  expect(state(s).value).toBe("finished");
});

const state = (s: Sandbox) => s.runner.getSnapshot().state;
const beyond = (s: Sandbox, i: number) => state(s).value === "finished" || (inStep(state(s)) && state(s).index > i);

/** A check that needs the run to have played for a while: Live's time has to move for it. */
const checkNeedsTime = (check: Check): boolean =>
  check.kind === "all"
    ? check.checks.some(checkNeedsTime)
    : (check.kind === "simulation" && !!check.atLeastMs) ||
      check.kind === "routeEvidence" ||
      check.kind === "newRun" ||
      (check.kind === "trace" && (!!check.complete || !!check.deadLetter)) ||
      check.kind === "processed" ||
      check.kind === "metric" ||
      check.kind === "compare" ||
      check.kind === "expectation" ||
      check.kind === "note" ||
      check.kind === "sequence" ||
      check.kind === "event" ||
      (check.kind === "prop" && !!check.effective);
/** A step whose check needs run time, or whose injected messages need it to arrive. */
const needsRunTime = (step: TutorialStep): boolean =>
  checkNeedsTime(step.check) || step.demo.some((d) => d.kind === "inject");

/** Simulated advances allowed per wait (240 × 250 ms = 60 s; longest tutorial replay is 20 s). */
const MAX_SIM_STEPS = 240;
/** Idle turns with no pending sandbox work and no observable state change before failing a stuck wait. */
const MAX_IDLE_TURNS = 16;

function advanceLive(s: Sandbox): boolean {
  const before = s.live?.getState();
  if (!before?.playing) return false;
  s.live!.advance(250);
  s.live!.publish();
  const after = s.live?.getState();
  return (
    after?.snapshot.time !== before.snapshot.time ||
    after?.run?.time !== before.run?.time ||
    after?.generation !== before.generation
  );
}

/**
 * Wait until `check()` holds, advancing Live by hand when `advance()` is given.
 * Bounded by progress (pending sandbox work, simulated-time steps, and idle turns with no state change)
 * rather than wall-clock time, so slow CI never flakes a valid run while a real hang still fails promptly.
 */
async function waitUntil(
  s: Sandbox,
  check: () => void,
  {
    advance,
    maxSimSteps = MAX_SIM_STEPS,
    maxIdleTurns = MAX_IDLE_TURNS,
  }: { advance?: () => boolean; maxSimSteps?: number; maxIdleTurns?: number } = {},
) {
  const progress = () => {
    const st = state(s);
    const live = s.live?.getState();
    return [
      s.version,
      st.value,
      st.index,
      st.observed.join(),
      st.settled.join(),
      st.latched.join(),
      s.runner.journal().length,
      s.hostState.canvas.live,
      !!s.hostState.canvas.editor,
      s.app.presenting,
      s.app.sharing,
      live?.generation,
      live?.playing,
      live?.traffic,
      live?.running?.id,
      live?.run?.time,
      live?.run?.waiting,
      live?.snapshot.time,
    ].join("|");
  };
  let lastError: unknown;
  let simSteps = 0;
  let idleTurns = 0;
  let prev = progress();
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      lastError = error;
    }
    if (state(s).value === "failed") throw lastError;
    if (s.pending.size > 0) {
      await Promise.race(s.pending);
      await Promise.resolve();
      prev = progress();
      idleTurns = 0;
      continue;
    }
    if (advance?.()) {
      simSteps++;
      if (simSteps > maxSimSteps) throw lastError;
      await Promise.resolve();
      prev = progress();
      idleTurns = 0;
      continue;
    }
    await Promise.resolve();
    const now = progress();
    if (now === prev) {
      idleTurns++;
      if (idleTurns > maxIdleTurns) throw lastError;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    } else {
      prev = now;
      idleTurns = 0;
    }
  }
}

async function skip(s: Sandbox, tutorial: Tutorial) {
  const before = state(s);
  const step = tutorial.steps[before.index];
  s.runner.send({ type: "skip", stepId: step.id });
  await waitUntil(s, () => expect(beyond(s, before.index), `Skip on ${step.id}`).toBe(true), {
    // Live keeps playing while Skip's edits land, as on the canvas; only a step that needs run time sees it move,
    // so no other step's moment passes early.
    advance: () => needsRunTime(step) && advanceLive(s),
  });
}

/** Start, then Skip until step i is current or passed over. Returns whether i is current. */
async function reach(s: Sandbox, tutorial: Tutorial, i: number): Promise<boolean> {
  s.runner.send({ type: "start" });
  while (inStep(state(s)) && state(s).index < i) await skip(s, tutorial);
  return inStep(state(s)) && state(s).index === i;
}

/** A step Skip passed over is complete: its check holds (or it's a latched moment). */
function expectPassedOver(s: Sandbox, i: number) {
  const st = state(s);
  expect(st.latched[i] || (st.observed[i] && st.settled[i]), "a step passed over is complete").toBe(true);
}

/** The text a step's check reads is still being typed: a label in its name field, an annotation in its editor. */
function typing(s: Sandbox, check: Check): boolean {
  if (check.kind === "all") return check.checks.some((c) => typing(s, c));
  if (check.kind === "annotation") return !!s.mode.annotating;
  if (check.kind !== "label") return false;
  const id = s.runner.getSnapshot().subjects[check.subject];
  return s.mode.value === "naming" && !!id && (s.mode.target === id || s.mode.target === GROUP_PREFIX + id);
}

/** Where Skip lands from the start once it reaches step k: what Continue from k must land on too. */
async function skipLanding(tutorial: Tutorial, k: number) {
  const stored = localStorage.getItem("diagrams.tutorials.v1");
  const s = sandbox(tutorial);
  await reach(s, tutorial, k);
  const landed = state(s).value === "finished" ? tutorial.steps.length : state(s).index;
  cleanup.reverse().forEach((f) => f());
  cleanup.length = 0;
  // This independent probe may finish the lesson; its completion must not become the resume case's saved input.
  if (stored === null) localStorage.removeItem("diagrams.tutorials.v1");
  else localStorage.setItem("diagrams.tutorials.v1", stored);
  return landed;
}

describe("design study evidence", () => {
  it.each(["email", "sms", "push"])(
    "final fan-out evidence rejects a wrong delivery limit on %s despite valid outcomes",
    async (channel) => {
      const s = sandbox(studyFanout);
      await reach(s, studyFanout, 2);
      await skip(s, studyFanout);
      const session = s.live!.getState();
      const diagram = structuredClone(s.diagram);
      expect(observeSteps(studyFanout, { diagram, live: true, session, processed: () => 0 })[2]).toBe(true);
      diagram.nodes.find((n) => n.id === s.subject(`${channel}Queue`))!.props!.maxDeliveryCount = 3;
      expect(observeSteps(studyFanout, { diagram, live: true, session, processed: () => 0 })[2]).toBe(false);
    },
  );
  it.each(["booking", "neighbour"])(
    "cell evidence rejects disconnecting %s even with valid recorded counters",
    async (name) => {
      const s = sandbox(studyCells);
      await reach(s, studyCells, 1);
      await skip(s, studyCells);
      const session = s.live!.getState();
      const diagram = structuredClone(s.diagram);
      expect(observeSteps(studyCells, { diagram, live: true, session, processed: () => 0 })[1]).toBe(true);
      diagram.edges = diagram.edges.filter((e) => !(e.from === s.subject("east") && e.to === s.subject(name)));
      expect(observeSteps(studyCells, { diagram, live: true, session, processed: () => 0 })[1]).toBe(false);
    },
  );
  const play = (s: Sandbox, ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 250) {
      s.live!.advance(250);
      s.live!.publish();
    }
  };

  it.each(["email", "sms", "push"])(
    "fan-out: Skip recovers after saved-run override changed (%s)",
    async (provider) => {
      const s = sandbox(studyFanout);
      await reach(s, studyFanout, 0);
      s.learn({ kind: "runSimulation", id: "provider-limits" });
      const editor = s.editor as unknown as EditorApi;
      // The Live inspector writes to the saved run, not the diagram's connection.
      effectiveCallerPolicy(editor, `${provider}-provider`, {
        controller: s.live!,
        slowmo: { active: false },
      })!.set({ poolConnections: 10, replyMs: 17 });
      await skip(s, studyFanout);
      const session = s.live!.getState();
      expect(session.running!.setup!.edges![`${provider}-provider`].caller).toMatchObject({
        poolConnections: 1,
        replyMs: 17,
      });
      expect(session.snapshot.nodes[s.subject(provider)].rejected).toBe(0);
      expect(state(s)).toMatchObject({ index: 1, value: "active" });
    },
  );

  itFor(studyFanout)("fan-out: reconstruction repairs saved-run overrides before restoring", async () => {
    const tutorial: Tutorial = {
      ...studyFanout,
      start: () => {
        const diagram = startOf(studyFanout);
        for (const run of diagram.simulations!)
          run.setup = { edges: { "sms-provider": { caller: { poolConnections: 10, replyMs: 17 } } } };
        return diagram;
      },
    };
    saveProgress(tutorial, 1, false);
    const s = sandbox(tutorial);
    s.runner.send({ type: "resume" });
    for (let frame = 0; frame < 400 && state(s).value === "reconstructing"; frame++) {
      if (s.live?.getState().playing) play(s, 250);
      await Promise.resolve();
    }
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    for (const run of s.diagram.simulations!)
      expect(run.setup!.edges!["sms-provider"].caller).toEqual({ poolConnections: 1, replyMs: 17 });
    await skip(s, tutorial);
    await skip(s, tutorial);
    expect(state(s).value).toBe("finished");
  });

  it.each([
    ["email", "generic.queue"],
    ["sms", "aws.sqs"],
    ["push", "azure.service-bus.queue"],
  ])("fan-out: Skip recovers after learner disconnected a channel queue (%s)", async (channel, stencil) => {
    const s = sandbox(studyFanout);
    await reach(s, studyFanout, 1);
    const dlq = s.editor.addStencil(stencil);
    s.learn({ kind: "insert", edge: ["events", `${channel}Sender`], subject: `${channel}Queue`, stencil });
    const queue = s.subject(`${channel}Queue`);
    s.editor.connect(queue, dlq);
    s.editor.applyDiagram({
      ...s.diagram,
      edges: s.diagram.edges.filter((edge) => !(edge.from === s.subject("events") && edge.to === queue)),
    });
    const nodes = s.diagram.nodes.length;
    const edges = s.diagram.edges.length;
    await skip(s, studyFanout);
    expect(s.subject(`${channel}Queue`)).toBe(queue);
    expect(s.subject(`${channel}Dlq`)).toBe(dlq);
    expect(s.diagram.nodes).toHaveLength(nodes + 4); // Only the other two queues and their DLQs.
    expect(s.diagram.edges).toHaveLength(edges + 5);
    expect(s.diagram.edges.filter((edge) => edge.from === s.subject("events") && edge.to === queue)).toHaveLength(1);
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
  });

  it.each([
    ["email", "generic.queue"],
    ["sms", "aws.sqs"],
    ["push", "azure.service-bus.queue"],
  ])(
    "fan-out: Skip recovers after learner removed a channel queue's sender connection (%s)",
    async (channel, stencil) => {
      const s = sandbox(studyFanout);
      await reach(s, studyFanout, 1);
      const sender = s.subject(`${channel}Sender`);
      s.learn({ kind: "insert", edge: ["events", `${channel}Sender`], subject: `${channel}Queue`, stencil });
      const queue = s.subject(`${channel}Queue`);
      s.editor.applyDiagram({
        ...s.diagram,
        edges: s.diagram.edges.filter((edge) => !(edge.from === queue && edge.to === sender)),
      });
      // Still on the router's flow: the queue keeps its binding (never mistaken for a DLQ, nor replaced).
      expect(s.subject(`${channel}Queue`)).toBe(queue);
      const nodes = s.diagram.nodes.length;
      await skip(s, studyFanout);
      expect(s.subject(`${channel}Queue`)).toBe(queue);
      expect(s.diagram.edges.filter((edge) => edge.from === queue && edge.to === sender)).toHaveLength(1);
      expect(s.diagram.edges.filter((edge) => edge.from === s.subject("events") && edge.to === queue)).toHaveLength(1);
      expect(s.diagram.nodes).toHaveLength(nodes + 5); // The other two queues, and all three DLQs.
      expect(state(s)).toMatchObject({ index: 2, value: "active" });
    },
  );

  it.each(["ask", "retrieve", "answer"])(
    "RAG budget rejects timed-out answers on %s despite low latency and completed model work",
    async (edge) => {
      const s = sandbox(studyRag);
      await reach(s, studyRag, 0);
      s.editor.setEdgeProps(edge, { caller: { deadlineMs: 250 } });
      s.learn({ kind: "runSimulation", id: "questions" });
      play(s, 6000);
      const snapshot = s.live!.getState().snapshot;
      expect(snapshot.nodes[s.subject("questions")].latency!.p95).toBeLessThanOrEqual(2000);
      expect(snapshot.nodes[s.subject("llm")].processed).toBeGreaterThanOrEqual(8);
      expect(snapshot.edges[edge].calls!.timedOut).toBeGreaterThan(0);
      expect(state(s)).toMatchObject({ index: 0, value: "active" });
      expect(state(s).latched[0]).toBe(false);
    },
  );

  for (const tutorial of [studyCheckout, studyDispatch, studyPayments, studyFanout, studyRag, studyCells])
    itFor(tutorial)(
      `${tutorial.id}: the starting diagram fails every milestone throughout every saved run`,
      async () => {
        const s = sandbox(tutorial);
        await reach(s, tutorial, 0);
        for (const simulation of s.diagram.simulations!) {
          s.learn({ kind: "runSimulation", id: simulation.id });
          for (let tick = 0; tick < 48; tick++) {
            play(s, 250);
            expect(state(s).observed).not.toContain(true);
            expect(state(s).latched).not.toContain(true);
          }
        }
      },
    );

  it.each([
    ["email", "service.python", "generic.queue"],
    ["sms", "service.java", "aws.sqs"],
    ["push", "service.go", "azure.service-bus.queue"],
  ])("fan-out accepts DLQ-first construction: %s", async (channel, workerStencil, stencil) => {
    const s = sandbox(studyFanout);
    await reach(s, studyFanout, 1);
    const dlq = s.editor.addStencil(stencil);
    const queue = s.editor.addStencil(stencil);
    expect(s.runner.getSnapshot().subjects[`${channel}Queue`]).toBeUndefined();
    expect(s.runner.getSnapshot().subjects[`${channel}Dlq`]).toBeUndefined();
    const diagram = structuredClone(s.diagram);
    const worker = diagram.nodes.find((node) => node.stencil === workerStencil)!.id;
    diagram.edges = diagram.edges.filter((edge) => !(edge.from === s.subject("events") && edge.to === worker));
    diagram.nodes.find((node) => node.id === queue)!.props = { maxDeliveryCount: 2 };
    diagram.edges.push(
      { id: "learner-in", from: s.subject("events"), to: queue, kind: "async" },
      { id: "learner-out", from: queue, to: worker, kind: "async" },
      { id: "learner-dlq", from: queue, to: dlq, kind: "async", props: { dlq: true } },
    );
    s.editor.applyDiagram(diagram);
    expect(s.subject(`${channel}Queue`)).toBe(queue);
    expect(s.subject(`${channel}Dlq`)).toBe(dlq);
    // Build the other channels through learner edits; never Skip the queues milestone.
    for (const demo of studyFanout.steps[1].demo)
      if (
        !("subject" in demo && demo.subject === `${channel}Queue`) &&
        !(demo.kind === "add" && demo.subject === `${channel}Dlq`)
      )
        s.learn(demo);
    expect(beyond(s, 1)).toBe(true);
    expect(s.subject(`${channel}Queue`)).toBe(queue);
    expect(s.subject(`${channel}Dlq`)).toBe(dlq);
  });

  it("RAG budget rejects an asynchronous model call", async () => {
    const edge = "answer";
    const s = sandbox(studyRag);
    await reach(s, studyRag, 0);
    s.editor.updateEdge(edge, { kind: "async" });
    s.learn({ kind: "runSimulation", id: "questions" });
    play(s, 6000);
    const nodes = s.live!.getState().snapshot.nodes;
    expect(nodes[s.subject("questions")].latency!.p95).toBeLessThanOrEqual(2000);
    expect(nodes[s.subject("llm")].processed).toBeGreaterThanOrEqual(8);
    expect(state(s)).toMatchObject({ index: 0, value: "active" });
    expect(state(s).latched[0]).toBe(false);
    await skip(s, studyRag);
    expect(s.diagram.edges.find((e) => e.id === edge)).toMatchObject({ kind: "sync", relation: "flow" });
    expect(beyond(s, 0)).toBe(true);
  });

  it.each(["failed", "dropped"] as const)(
    "cells evacuation rejects backup %s despite completed traffic",
    async (unsafe) => {
      const s = sandbox(studyCells);
      await reach(s, studyCells, 2);
      for (const demo of studyCells.steps[2].demo) if (demo.kind !== "runSimulation") s.learn(demo);
      s.learn({ kind: "runSimulation", id: "evacuate-region" });
      play(s, 6000);
      const session = structuredClone(s.live!.getState());
      const backup = session.snapshot.nodes[s.subject("backup")];
      expect(backup.processed).toBeGreaterThanOrEqual(10);
      expect(backup.failed).toBe(0);
      expect(backup.dropped).toBe(0);
      const view = { diagram: s.diagram, live: true, session, processed: () => 0 };
      const subjects = s.runner.getSnapshot().subjects;
      expect(observeSteps(studyCells, view, subjects)[2]).toBe(true);
      // Isolate the safety predicates: engine processing failures also count as drops.
      // A snapshot with only one unsafe counter proves each guard independently.
      backup[unsafe] = 1;
      expect(observeSteps(studyCells, view, subjects)[2]).toBe(false);
      backup[unsafe] = 0;
      expect(observeSteps(studyCells, view, subjects)[2]).toBe(true);
    },
  );

  it.each([
    ["booking", "neighbour"],
    ["neighbour", "booking"],
  ])("cells complete splitting and isolation with %s grouped before %s", async (first, second) => {
    const s = sandbox(studyCells);
    await reach(s, studyCells, 0);
    s.learn({ kind: "add", subject: "neighbour", stencil: "service.java", after: "east" });
    for (const name of [first, second]) {
      s.editor.groupNodes([s.subject(name)]);
      s.toMode({ type: "field.left" });
    }
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    expect(s.subject("cellA")).toBe(s.diagram.nodes.find((node) => node.id === s.subject("booking"))!.group);
    expect(s.subject("cellB")).toBe(s.diagram.nodes.find((node) => node.id === s.subject("neighbour"))!.group);
    s.learn({ kind: "runSimulation", id: "bad-deploy" });
    play(s, 6000);
    expect(beyond(s, 1)).toBe(true);
    const nodes = s.live!.getState().snapshot.nodes;
    expect(nodes[s.subject("booking")].failed).toBeGreaterThan(0);
    expect(nodes[s.subject("neighbour")].failed).toBe(0);
    expect(nodes[s.subject("neighbour")].processed).toBeGreaterThanOrEqual(5);
  });

  it.each(["email", "sms", "push"])(
    "each provider independently blocks completion on rejection: %s",
    async (provider) => {
      const s = sandbox(studyFanout);
      await reach(s, studyFanout, 0);
      for (const demo of studyFanout.steps[0].demo)
        if (demo.kind === "patch" && demo.edge?.[1] !== provider) s.learn(demo);
      s.learn({ kind: "runSimulation", id: "provider-limits" });
      play(s, 6000);
      expect(s.live!.getState().run!.time).toBeGreaterThan(5000);
      for (const name of ["email", "sms", "push"]) {
        const metrics = s.live!.getState().snapshot.nodes[s.subject(name)];
        expect(metrics.processed).toBeGreaterThanOrEqual(3);
        if (name === provider) expect(metrics.rejected).toBeGreaterThan(0);
        else expect(metrics.rejected).toBe(0);
      }
      expect(state(s)).toMatchObject({ index: 0, value: "active" });
      await skip(s, studyFanout);
    },
  );

  it("RAG cannot pass with the initial slow model, then measures completed answers after the fix", async () => {
    const s = sandbox(studyRag);
    await reach(s, studyRag, 0);
    s.learn({ kind: "runSimulation", id: "questions" });
    play(s, 6000);
    expect(state(s)).toMatchObject({ index: 0, value: "active" });
    expect(s.live!.getState().snapshot.nodes[s.subject("questions")].latency!.p95).toBeGreaterThan(2000);
    for (const demo of studyRag.steps[0].demo) s.learn(demo);
    play(s, 6000);
    expect(s.live!.getState().snapshot.nodes[s.subject("questions")].latency!.p95).toBeLessThanOrEqual(2000);
    expect(beyond(s, 0)).toBe(true);
  });

  it("fan-out has recovery evidence by six simulated seconds, including deliveries during the outage", async () => {
    const s = sandbox(studyFanout);
    await reach(s, studyFanout, 2);
    s.learn({ kind: "runSimulation", id: "sms-outage" });
    play(s, 6000);
    expect(state(s).value).toBe("finished");
    expect(s.live!.getState().run!.expectations.map((e) => e.status)).toEqual(["pass", "pass"]);
  });

  it("cell isolation requires both real failures in the deployed cell and successful neighbouring traffic", async () => {
    const s = sandbox(studyCells);
    await reach(s, studyCells, 1);
    s.learn({ kind: "runSimulation", id: "bad-deploy" });
    // Neither zero failures before the deploy nor an idle neighbour establishes containment.
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    play(s, 6000);
    expect(beyond(s, 1)).toBe(true);
    const nodes = s.live!.getState().snapshot.nodes;
    expect(nodes[s.subject("booking")].failed).toBeGreaterThan(0);
    expect(nodes[s.subject("neighbour")].processed).toBeGreaterThanOrEqual(5);
    expect(nodes[s.subject("neighbour")].failed).toBe(0);
  });

  it.each([
    "containment rejects an idle neighbour",
    "containment rejects neighbouring failures",
    "containment requires deployed-cell failures",
  ])("%s", async (missing) => {
    const s = sandbox(studyCells);
    await reach(s, studyCells, 1);
    if (missing !== "containment rejects neighbouring failures") {
      s.learn({
        kind: "patch",
        edge: ["east", missing === "containment rejects an idle neighbour" ? "neighbour" : "booking"],
        patches: [{ op: "set", path: ["filter"], value: ["Unused"] }],
      });
    } else {
      s.editor.updateMeta({
        simulations: s.diagram.simulations!.map((simulation) =>
          simulation.id !== "bad-deploy"
            ? simulation
            : {
                ...simulation,
                timeline: [
                  {
                    atMs: 1000,
                    action: {
                      do: "fault",
                      fault: {
                        kind: "fail",
                        node: s.subject("neighbour"),
                        rate: 0.5,
                      },
                    },
                  },
                  ...(simulation.timeline ?? []),
                ],
              },
        ),
      });
    }
    s.learn({ kind: "runSimulation", id: "bad-deploy" });
    play(s, 6000);
    expect(s.live!.getState().run!.time).toBeGreaterThan(5000);
    const nodes = s.live!.getState().snapshot.nodes;
    const booking = nodes[s.subject("booking")];
    const neighbour = nodes[s.subject("neighbour")];
    if (missing === "containment requires deployed-cell failures") expect(booking.failed).toBe(0);
    else expect(booking.failed).toBeGreaterThan(0);
    if (missing === "containment rejects neighbouring failures") expect(neighbour.failed).toBeGreaterThan(0);
    else expect(neighbour.failed).toBe(0);
    if (missing === "containment rejects an idle neighbour") expect(neighbour.processed).toBe(0);
    else expect(neighbour.processed).toBeGreaterThanOrEqual(5);
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    expect(state(s).latched[1]).toBe(false);
  });
});

describe("membership selector fixture", () => {
  it.each([false, true])("completes with reversed creation order: %s", async (reverse) => {
    const s = sandbox(membershipFixture);
    await reach(s, membershipFixture, 0);
    const groups = [["one", "two"], ["three"]];
    if (reverse) groups.reverse();
    // An unrelated boundary must never take either subject, even when created first.
    s.editor.groupNodes([s.editor.addStencil("generic.database")]);
    s.toMode({ type: "field.left" });
    for (const members of groups) {
      s.editor.groupNodes(members.map((name) => s.subject(name)));
      s.toMode({ type: "field.left" });
    }
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    expect(s.subject("firstCell")).toBe(s.diagram.nodes.find((n) => n.id === s.subject("one"))!.group);
    expect(s.subject("secondCell")).toBe(s.diagram.nodes.find((n) => n.id === s.subject("three"))!.group);
    await skip(s, membershipFixture);
    expect(state(s).value).toBe("finished");
  });
});

/** The opt-in property form must observe Live edits even without a metric or simulation check alongside it. */
const savedCallerFixture: Tutorial = {
  ...studyPayments,
  id: "fixture-saved-caller",
  steps: [
    {
      ...studyPayments.steps[1],
      id: "effective-deadline",
      sticky: false,
      check: {
        kind: "prop",
        edge: ["payments", "psp"],
        prop: ["caller", "deadlineMs"],
        effective: true,
        op: "=",
        value: 250,
      },
    },
  ],
};

it("effective property fixture observes inspector edits without a document property change", async () => {
  const s = sandbox(savedCallerFixture);
  await reach(s, savedCallerFixture, 0);
  s.learn({ kind: "runSimulation", id: "psp-brownout" });
  expect(state(s)).toMatchObject({ value: "active", index: 0 });
  effectiveCallerPolicy(s.editor, "payments-psp", { controller: s.live!, slowmo: { active: false } })!.set({
    deadlineMs: 250,
  });
  await waitUntil(s, () => expect(state(s).value).toBe("finished"));
  expect(s.diagram.edges.find((e) => e.id === "payments-psp")!.props!.caller).not.toHaveProperty("deadlineMs");
});

/** A step's run repairs (src/tutorials/repair.ts): its patch demos that name runs, and its run-setting patches. */
type RunRepair = Extract<Demo, { kind: "patch" }>;
const runRepairs = (step: TutorialStep): RunRepair[] =>
  step.demo.filter((d): d is RunRepair => d.kind === "patch" && !!d.runs?.length);
/** The saved run a step's repairs name first: the one its perturbations override. */
const repairedRunId = (step: TutorialStep) =>
  runRepairs(step)
    .flatMap((d) => d.runs ?? [])
    .find((run): run is string => typeof run === "string");
/** The saved run a step's Skip replays as its reference, if any. */
const replayedRunId = (step: TutorialStep) => step.demo.flatMap((d) => (d.kind === "runSimulation" ? [d.id] : []))[0];
const coversRun = (demo: RunRepair, id: string, selected: string | undefined) =>
  (demo.runs ?? []).some((run) => (typeof run === "string" ? run === id : run.selected && selected === id));

/** The opposite of what a repair writes: a value its milestone rejects. */
function contrary(patch: PropPatch): PropPatch {
  const key = String(patch.path.at(-1));
  // A deleted cache rule is a valid learner edit. Null is not a runnable cache table.
  if (patch.op === "ensureItem" && patch.path[0] === "cache") return { op: "set", path: patch.path, value: [] };
  if (patch.op === "atLeast") return { op: "set", path: patch.path, value: patch.value / 8 };
  const value = patch.op === "set" ? resolve(patch.value) : undefined;
  const bad =
    patch.path[0] === "cache" && key === "policy"
      ? { ttlMs: 1000, keys: 20, popularity: "even" }
      : patch.path[0] === "cache" && key === "ttlMs"
        ? 100
        : typeof value === "boolean"
          ? !value
          : typeof value === "number"
            ? key === "deadlineMs" || key === "latencyMs"
              ? value * 4
              : key === "failureRate"
                ? 0
                : key === "poolConnections"
                  ? 10
                  : key === "capacity"
                    ? 2
                    : 1
            : null;
  return { op: "set", path: patch.path, value: bad as PatchValue };
}

/** The repair's target in this sandbox: a node or connection by its subjects, or the run itself. */
function repairTarget(s: Sandbox, demo: RunRepair): RepairTarget {
  if (demo.subject) return { node: s.subject(demo.subject) };
  const [from, to] = demo.edge!.map((name) => s.subject(name));
  return { edge: s.diagram.edges.find((e) => e.from === from && e.to === to)!.id };
}

/** `sim` overriding each repaired key with its contrary value, as a learner's own run-only edits would. */
function spoiled(
  diagram: DiagramFile,
  sim: Simulation,
  target: RepairTarget,
  patches: readonly PropPatch[],
): Simulation {
  const bad = patches.map(contrary);
  if ("run" in target) {
    const multipliers = patchProps({}, bad)?.multipliers as Simulation["multipliers"];
    return { ...sim, multipliers: { traffic: sim.multipliers?.traffic ?? 1, ...multipliers } } as Simulation;
  }
  if ("node" in target) {
    const own = sim.setup?.props?.[target.node];
    const node = diagram.nodes.find((n) => n.id === target.node)!;
    const changed = patchProps({ ...node.props, ...own }, bad) ?? {};
    return {
      ...sim,
      setup: { ...sim.setup, props: { ...sim.setup?.props, [target.node]: { ...own, ...changed } } },
    } as Simulation;
  }
  const props = simulationEdges(diagram, sim).edges.find((e) => e.id === target.edge)!.props;
  const caller = (patchProps(props, bad)?.caller ?? {}) as Record<string, unknown>;
  const before = (props?.caller ?? {}) as Record<string, unknown>;
  const override = sim.setup?.edges?.[target.edge];
  const delta = Object.fromEntries(
    Object.entries(caller).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])),
  );
  return {
    ...sim,
    setup: {
      ...sim.setup,
      edges: { ...sim.setup?.edges, [target.edge]: { ...override, caller: { ...override?.caller, ...delta } } },
    },
  } as Simulation;
}

/** Nothing the step repairs is still overridden in this copy of a run. */
function expectRepaired(s: Sandbox, step: TutorialStep, sim: Simulation, selected?: string) {
  for (const demo of runRepairs(step))
    if (coversRun(demo, sim.id, selected))
      expect(repairedRun(s.diagram, sim, repairTarget(s, demo), demo.patches), `${sim.id} still overrides`).toBe(sim);
}

/** Every copy retains the authored load, with omitted fields using playback's defaults. */
function expectAuthoredMultipliers(tutorial: Tutorial, copies: readonly Simulation[] = []) {
  const authored = startOf(tutorial).simulations ?? [];
  for (const copy of copies) {
    const original = authored.find((sim) => sim.id === copy.id)!;
    expect(copy.multipliers?.traffic ?? 1, `${tutorial.id}/${copy.id} traffic`).toBe(
      original.multipliers?.traffic ?? 1,
    );
    expect(copy.multipliers?.capacity ?? 1, `${tutorial.id}/${copy.id} capacity`).toBe(
      original.multipliers?.capacity ?? 1,
    );
  }
}

describe("every tutorial's completion contract", () => {
  for (const tutorial of [...tutorials, ...tutorialFixtures, ...visibilityFixtures, savedCallerFixture])
    describe(tutorial.id, () => {
      const lessonIt = itFor(tutorial);
      tutorial.steps.forEach((step, i) => {
        for (const perturbation of [
          "clear selection",
          "single node",
          "extra subject-type node",
          ...(runRepairs(step).some((d) => d.subject) && repairedRunId(step) ? ["learner edited saved Inputs"] : []),
          ...(runRepairs(step).some((d) => d.edge) && repairedRunId(step) ? ["saved override changed"] : []),
          ...(repairedRunId(step) ? ["learner has an unsaved draft of the target simulation"] : []),
          ...(tutorial.study && replayedRunId(step) ? ["learner-changed multipliers before the reference replay"] : []),
          ...(tutorial.id === "study-fanout" && step.demo.some((demo) => demo.kind === "insert")
            ? ["learner disconnected a channel queue"]
            : []),
          ...(Object.values(tutorial.subjects).some((spec) => typeof spec.boundary === "object")
            ? ["unrelated boundary"]
            : []),
        ])
          lessonIt(`${step.id}: (e) Skip recovers after ${perturbation} without duplicate subjects`, async () => {
            const s = sandbox(tutorial);
            if (!(await reach(s, tutorial, i))) return expectPassedOver(s, i);
            const run = repairedRunId(step);
            const savedBefore = run ? s.diagram.simulations?.find((sim) => sim.id === run) : undefined;
            if (perturbation === "learner edited saved Inputs") {
              // Through the Inputs panel: its what-ifs on the selected run, then Save to simulation.
              // Reselecting the current run would satisfy a restart milestone before making the learner edit.
              if (s.live?.getState().simulation?.id !== run) s.learn({ kind: "runSimulation", id: run! });
              const live = s.live!;
              for (const demo of runRepairs(step)) {
                if (demo.edge) continue;
                const target = repairTarget(s, demo);
                const bad = spoiled(s.diagram, savedBefore!, target, demo.patches);
                const inputs = live.getState().inputs;
                if ("node" in target)
                  live.setInputs({
                    ...inputs,
                    props: {
                      ...inputs.props,
                      [target.node]: { ...inputs.props[target.node], ...bad.setup!.props![target.node] },
                    },
                  });
              }
              s.saveInputs();
              await new Promise<void>((done) => queueMicrotask(done));
            } else if (perturbation === "saved override changed") {
              // Through the Live inspector, which writes the selected saved run's own caller settings.
              s.learn({ kind: "runSimulation", id: run! });
              for (const demo of runRepairs(step)) {
                if (!demo.edge) continue;
                const target = repairTarget(s, demo) as { edge: string };
                const sim = s.diagram.simulations!.find((x) => x.id === run)!;
                const caller = spoiled(s.diagram, sim, target, demo.patches).setup!.edges![target.edge].caller;
                effectiveCallerPolicy(s.editor as unknown as EditorApi, target.edge, {
                  controller: s.live!,
                  slowmo: { active: false },
                })!.set(caller);
              }
              await new Promise<void>((done) => queueMicrotask(done));
            } else if (perturbation === "learner has an unsaved draft of the target simulation") {
              // Simulations… › edit the run (its title, its seed) with run-only settings overriding every repaired
              // key, then Run without Save.
              s.hostState.live.goLive();
              let draft: Simulation = { ...savedBefore!, title: "Learner draft", seed: 4242 };
              for (const demo of runRepairs(step))
                if (coversRun(demo, run!, run)) draft = spoiled(s.diagram, draft, repairTarget(s, demo), demo.patches);
              s.session.runDraft(draft);
              expect(s.session.draft).toBe(draft);
              // The Simulations panel stays open on it, with one more edit not yet Run.
              s.session.openPanel({ ...draft, description: "Pending" } as Simulation);
              await new Promise<void>((done) => queueMicrotask(done));
            } else if (perturbation === "learner-changed multipliers before the reference replay") {
              // Save learner changes to both multipliers on the run this step replays.
              s.learn({ kind: "runSimulation", id: replayedRunId(step)! });
              s.live!.setInputs({ ...s.live!.getState().inputs, capacity: 0.25, traffic: 0.5 });
              s.saveInputs();
              await new Promise<void>((done) => queueMicrotask(done));
              expect(s.diagram.simulations!.find((sim) => sim.id === replayedRunId(step))!.multipliers!.capacity).toBe(
                0.25,
              );
            } else if (perturbation === "clear selection") s.editor.clearSelection();
            else if (perturbation === "single node") {
              // Empty lessons get a real node too, rather than silently repeating deselection.
              const id = s.diagram.nodes[0]?.id ?? s.editor.addStencil("generic.service");
              s.editor.select({ nodeIds: [id] });
            } else if (perturbation === "unrelated boundary") {
              const id = s.editor.addStencil("generic.database");
              s.editor.groupNodes([id]);
              s.toMode({ type: "field.left" });
            } else if (perturbation === "saved-run override changed") {
              s.learn({ kind: "runSimulation", id: "provider-limits" });
              effectiveCallerPolicy(s.editor as unknown as EditorApi, "sms-provider", {
                controller: s.live!,
                slowmo: { active: false },
              })!.set({ poolConnections: 10 });
            } else if (perturbation === "learner disconnected a channel queue") {
              s.learn({ kind: "insert", edge: ["events", "smsSender"], subject: "smsQueue", stencil: "aws.sqs" });
              const queue = s.subject("smsQueue");
              s.editor.applyDiagram({
                ...s.diagram,
                edges: s.diagram.edges.filter((edge) => !(edge.from === s.subject("events") && edge.to === queue)),
              });
            } else {
              const checkSubjects = (c: Check): string[] =>
                c.kind === "all"
                  ? c.checks.flatMap(checkSubjects)
                  : "subject" in c && c.subject
                    ? [c.subject]
                    : "from" in c
                      ? [c.from, c.to]
                      : "subjects" in c
                        ? [...(c.subjects ?? [])]
                        : [];
              const names = checkSubjects(step.check);
              const spec =
                names.map((name) => tutorial.subjects[name]).find((s) => s?.stencils || s?.role) ??
                Object.values(tutorial.subjects).find((s) => s.stencils || s.role);
              const creates = step.demo.find((d) => d.kind === "add" || d.kind === "insert");
              const stencil =
                creates?.stencil ??
                spec?.stencils?.[0] ??
                stencils.find((s) => s.simRole === spec?.role)?.id ??
                "generic.service";
              s.editor.addStencil(stencil);
            }
            const before = s.diagram.nodes.length;
            const agentAction = step.demo.find((demo) => demo.kind === "agentFixture");
            const agentWorkersBefore = s.diagram.nodes.filter((n) => n.stencil === "service.go").length;
            const bindings = s.runner.getSnapshot().subjects;
            const missing = new Set(
              step.demo.flatMap((d) =>
                (d.kind === "add" || d.kind === "insert") && !bindings[d.subject] ? [d.subject] : [],
              ),
            );
            const removed = new Set(
              step.demo.flatMap((d) => (d.kind === "remove" && bindings[d.subject] ? [bindings[d.subject]!] : [])),
            );
            if (!beyond(s, i)) await skip(s, tutorial);
            expect(beyond(s, i)).toBe(true);
            if (perturbation === "learner has an unsaved draft of the target simulation") {
              // Repaired in the draft, which stays the learner's: their edits kept, the saved run untouched.
              const copy = s.session.draft ?? s.live!.getState().simulation!;
              expect(copy).toMatchObject({ id: run, title: "Learner draft", seed: 4242 });
              expectRepaired(s, step, copy, run);
              expect(s.diagram.simulations!.find((sim) => sim.id === run)).toEqual(savedBefore);
              // Inspect the repaired pending copy before an explicitly requested close, or still open otherwise.
              const closesPanel = step.demo.some(
                (demo) => demo.kind === "openView" && demo.view === "simulations" && demo.open === false,
              );
              const pending = closesPanel ? s.session.closedPanelCopy : s.session.panelCopy;
              expect(pending).toMatchObject({ id: run, title: "Learner draft", description: "Pending" });
              expectRepaired(s, step, pending!, run);
              if (closesPanel) expect(s.session.panelCopy).toBeNull();
            } else if (perturbation === "learner-changed multipliers before the reference replay") {
              expectAuthoredMultipliers(tutorial, s.diagram.simulations!);
              expectAuthoredMultipliers(tutorial, [s.live!.getState().simulation!]);
            } else if (perturbation === "learner edited saved Inputs" || perturbation === "saved override changed")
              expectRepaired(
                s,
                step,
                s.diagram.simulations!.find((sim) => sim.id === run)!,
                run,
              );
            const replacesPractice = step.demo.some((demo) => demo.kind === "importFixture");
            if (replacesPractice)
              expect(s.diagram.nodes.map((node) => node.id).sort()).toEqual(["api", "redis", "worker"]);
            else if (agentAction?.kind === "agentFixture" && agentAction.action === "add")
              expect(s.diagram.nodes).toHaveLength(before + (agentWorkersBefore ? 0 : 1));
            else if (agentAction?.kind === "agentFixture" && agentAction.action === "undo")
              expect(s.diagram.nodes).toHaveLength(before - 1);
            else if (agentAction?.kind === "agentFixture" && agentAction.action === "revert")
              expect(s.diagram).toEqual(s.agentCheckpoint);
            else expect(s.diagram.nodes).toHaveLength(before + missing.size - removed.size);
            for (const [name, id] of Object.entries(bindings))
              if (
                id &&
                !tutorial.subjects[name].edge &&
                !replacesPractice &&
                !(agentAction?.kind === "agentFixture" && ["undo", "revert"].includes(agentAction.action))
              ) {
                if (removed.has(id)) expect(s.diagram.nodes.some((node) => node.id === id)).toBe(false);
                else expect(s.subject(name)).toBe(id);
              }
            const bound = Object.values(s.runner.getSnapshot().subjects).filter(Boolean);
            expect(new Set(bound).size).toBe(bound.length);
          });

        lessonIt(`${step.id}: (a) Skip from active advances to the next step`, async () => {
          const s = sandbox(tutorial);
          if (!(await reach(s, tutorial, i))) return expectPassedOver(s, i);
          expect(state(s).value).toBe("active");
          await skip(s, tutorial);
          if (tutorial.study) expectAuthoredMultipliers(tutorial, s.diagram.simulations!);
        });

        lessonIt(`${step.id}: (b) Skip from completing advances without repeating an edit`, async () => {
          const s = sandbox(tutorial);
          if (!(await reach(s, tutorial, i))) return expectPassedOver(s, i);
          // The learner's own way: in the name field first, then the edits (unless the check already holds). A subject
          // the step adds has no name field until it exists: adding it opens it (quick-add names what it makes).
          const learning = state(s).value === "active";
          const names =
            step.settle === "naming"
              ? [step.check, ...(step.check.kind === "all" ? step.check.checks : [])].flatMap((c) =>
                  c.kind === "label" ? [c.subject] : [],
                )
              : [];
          const openName = (name: string) => {
            const id = s.runner.getSnapshot().subjects[name];
            if (id)
              s.toMode({ type: "field.focused", target: tutorial.subjects[name]?.boundary ? GROUP_PREFIX + id : id });
          };
          if (learning) names.forEach(openName);
          if (learning)
            for (const demo of step.demo) {
              s.learn(demo);
              if ((demo.kind === "add" || demo.kind === "insert") && names.includes(demo.subject))
                openName(demo.subject);
            }
          // Live's panels publish when LiveSession renders, just after the click that opened them.
          if (learning) await new Promise<void>((done) => queueMicrotask(done));
          // A run the check wants to have played for a while: the learner watches it play, pressing Continue on each note
          // the step is about.
          const continues = step.demo.some((d) => d.kind === "continueNote");
          if (learning && needsRunTime(step))
            for (let frame = 0; frame < 400 && !beyond(s, i) && s.live?.getState().playing; frame++) {
              if (continues && s.live.getState().run?.waiting) s.live.resume();
              s.live.advance(250);
              s.live.publish();
            }
          if (typing(s, step.check))
            expect(state(s), "never judged while its text is still being typed").toMatchObject({
              index: i,
              value: "completing",
            });
          if (step.settle) expect(state(s)).toMatchObject({ index: i, value: "completing" });
          if (beyond(s, i)) return;
          // Still current: either settling (completing) or a moment the learner can't be modelled doing.
          if (state(s).value !== "completing")
            expect(step.demo, "an edit that holds can't leave its step active").toEqual([]);
          const before = { version: s.version, diagram: s.diagram };
          await skip(s, tutorial);
          if (step.demo.length) {
            expect(s.version, "Skip from completing repeated an edit").toBe(before.version);
            expect(s.diagram).toBe(before.diagram);
          }
        });

        if (repairedRunId(step))
          lessonIt(`${step.id}: (f) Skip repairs saved runs after a reload in between`, async () => {
            // The learner's run-only edits are in the document, so they outlive a reload; the session (its draft,
            // its Inputs) doesn't. Continue rebuilds the earlier milestones over those saved runs, then Skip repairs.
            const run = repairedRunId(step)!;
            const spoiledStart = startOf(tutorial);
            const subjects = resolveSubjects(tutorial, spoiledStart);
            const named = (d: RunRepair): Partial<Record<"node" | "edge", string | undefined>> | { run: true } =>
              d.subject
                ? { node: subjects[d.subject] }
                : {
                    edge: spoiledStart.edges.find(
                      (e) => e.from === subjects[d.edge![0]] && e.to === subjects[d.edge![1]],
                    )?.id,
                  };
            spoiledStart.simulations = spoiledStart.simulations?.map((sim) => {
              if (sim.id !== run) return sim;
              let next = sim;
              for (const demo of runRepairs(step)) {
                const target = named(demo);
                // A subject this step adds isn't in the start: nothing of it to override yet.
                if (Object.values(target).some((id) => id === undefined)) continue;
                next = spoiled(spoiledStart, next, target as RepairTarget, demo.patches);
              }
              return next;
            });
            const reloaded: Tutorial = { ...tutorial, start: () => structuredClone(spoiledStart) };
            if (i > 0) saveProgress(reloaded, i, false);
            const s = sandbox(reloaded);
            s.runner.send({ type: i > 0 ? "resume" : "start" });
            await waitUntil(s, () => expect(state(s).value).not.toBe("reconstructing"), {
              advance: () => state(s).value === "reconstructing" && advanceLive(s),
            });
            if (inStep(state(s)) && state(s).index === i) await skip(s, tutorial);
            expect(beyond(s, i)).toBe(true);
            expectRepaired(
              s,
              step,
              s.diagram.simulations!.find((sim) => sim.id === run)!,
              run,
            );
          });

        lessonIt(`${step.id}: (c) Continue lands where it was left, with no extra input`, async () => {
          const landing = await skipLanding(tutorial, i);
          saveProgress(tutorial, i, false);
          const writes = vi.spyOn(localStorage, "setItem");
          const s = sandbox(tutorial);
          expect(state(s).resumeAt).toBe(i);
          s.runner.send({ type: i > 0 ? "resume" : "start" });
          // Live plays on while Continue replays a step that needs run time, as on the canvas.
          const replaysRunTime = tutorial.steps.slice(0, i).some((st) => needsRunTime(st));
          await waitUntil(
            s,
            () => {
              if (landing === tutorial.steps.length) expect(state(s).value).toBe("finished");
              else expect(state(s)).toMatchObject({ index: landing, value: "active" });
            },
            { advance: () => replaysRunTime && state(s).value === "reconstructing" && advanceLive(s) },
          );
          if (tutorial.study) {
            expectAuthoredMultipliers(tutorial, s.diagram.simulations!);
            const selected = s.live?.getState().simulation;
            if (selected) expectAuthoredMultipliers(tutorial, [selected]);
          }
          if (landing < tutorial.steps.length) expect(savedProgress(tutorial)).toMatchObject({ step: landing });
          for (const [, value] of writes.mock.calls) {
            const saved = (JSON.parse(value) as { progress?: Record<string, { step: number; completed: boolean }> })
              .progress?.[tutorial.id];
            if (saved && !saved.completed)
              expect(saved.step, "Continue saved lower progress").toBeGreaterThanOrEqual(i);
          }
        });

        lessonIt(`${step.id}: (d) Show me changes neither the selection nor the document`, async () => {
          const s = sandbox(tutorial);
          if (!(await reach(s, tutorial, i))) return expectPassedOver(s, i);
          const before = { selection: s.mode.selection, version: s.version };
          s.runner.send({ type: "showMe" });
          expect(state(s).value).toBe("hinting");
          expect(s.mode.selection).toEqual(before.selection);
          expect(s.version).toBe(before.version);
          expect(s.hostState.canvas.focusNode).not.toHaveBeenCalled();
          const node = step.targets.find((t) => t.testId.startsWith("node-{"));
          // Slow motion owns the camera while it's on: Show me points without moving it.
          if (s.slow.getState().status !== "off") expect(s.hostState.canvas.revealNode).not.toHaveBeenCalled();
          else if (node && s.runner.getSnapshot().subjects[node.testId.slice(6, -1)])
            expect(s.hostState.canvas.revealNode).toHaveBeenCalledOnce();
          await skip(s, tutorial);
        });
      });
    });
});

describe("study reference multiplier sweep", () => {
  for (const study of tutorials.filter((tutorial) => tutorial.study))
    for (const run of startOf(study).simulations ?? [])
      for (const action of ["Skip", "Continue"] as const)
        for (const changed of [false, true])
          it(`${study.id}/${run.id}: ${action} restores authored traffic and capacity (changed: ${changed})`, async () => {
            // Exercise every study's saved definitions with non-default authored capacity as well as traffic.
            const authored = { traffic: run.multipliers?.traffic ?? 2, capacity: 3 };
            const lesson: Tutorial = {
              ...study,
              start: () => ({
                ...startOf(study),
                simulations: startOf(study).simulations!.map((sim) =>
                  sim.id === run.id ? { ...sim, multipliers: authored } : sim,
                ),
              }),
              steps: [
                {
                  ...study.steps[0],
                  check: { kind: "simulation", id: run.id, atLeastMs: 250 },
                  demo: [{ kind: "runSimulation", id: run.id }],
                },
                { ...study.steps[0], id: "acknowledge-reference", check: { kind: "acknowledge" }, demo: [] },
              ],
            };
            if (action === "Continue") saveProgress(lesson, 1, false);
            const savedDocument = startOf(lesson);
            if (changed)
              savedDocument.simulations = savedDocument.simulations!.map((sim) =>
                sim.id === run.id ? { ...sim, multipliers: { traffic: 0.5, capacity: 0.25 } } : sim,
              );
            const s = sandbox(lesson, { savedDocument });
            if (action === "Skip") {
              s.runner.send({ type: "start" });
              await skip(s, lesson);
            } else {
              s.runner.send({ type: "resume" });
              await waitUntil(s, () => expect(state(s)).toMatchObject({ value: "active", index: 1 }), {
                advance: () => advanceLive(s),
              });
            }
            expect(s.diagram.simulations!.find((sim) => sim.id === run.id)!.multipliers).toEqual(authored);
            expect(s.live!.getState().simulation!.multipliers).toEqual(authored);
          });
});

describe("completion regressions", () => {
  it.each([
    { replicas: 4, partitions: 3 },
    { replicas: 2, partitions: 2 },
  ])(
    "partition Skip repairs saved Inputs ($replicas replicas, $partitions partitions)",
    async ({ replicas, partitions }) => {
      const s = sandbox(studyDispatch);
      expect(await reach(s, studyDispatch, 1)).toBe(true);
      s.editor.updateMeta({
        simulations: s.diagram.simulations!.map((sim) =>
          sim.id === "more-partitions"
            ? {
                ...sim,
                setup: {
                  ...sim.setup,
                  props: { dispatcher: { replicas, latencyMs: 73 }, pings: { partitions, retentionMs: 12345 } },
                },
              }
            : sim,
        ),
      });
      s.learn({ kind: "runSimulation", id: "more-partitions" });
      await skip(s, studyDispatch);
      expect(state(s).value).toBe("finished");
      expect(s.diagram.simulations!.find((sim) => sim.id === "more-partitions")!.setup!.props).toEqual({
        dispatcher: { replicas: 4, latencyMs: 73 },
        pings: { partitions: 4, retentionMs: 12345 },
      });
      expect(s.live!.getState().configuration.pings.partitions).toBe(4);
      expect(s.live!.getState().snapshot.nodes.dispatcher.replicas).toBe(4);
    },
  );

  it.each(["new draft", "edited saved draft"])(
    "never-double-charge Skip repairs an unsaved %s in place, keeping it the learner's draft",
    async (kind) => {
      const s = sandbox(studyPayments);
      await reach(s, studyPayments, 0);
      s.hostState.live.goLive();
      const savedBefore = structuredClone(s.diagram.simulations!);
      const retry = {
        maxAttempts: 5,
        backoffMs: 123,
        strategy: "fixed" as const,
        retryOn: ["timeout" as const],
        idempotent: false,
      };
      const draft: Simulation = {
        ...s.diagram.simulations![0],
        id: kind === "new draft" ? "learner-draft" : "psp-brownout",
        title: "My unsaved run",
        seed: 73,
        timeline: [{ atMs: 500, action: { do: "note", text: "Mine", focus: [] } }],
        setup: {
          props: { payments: { latencyMs: 37 } },
          edges: { "payments-psp": { caller: { replyMs: 17, retry } } },
        },
      };
      // Simulations… › Run without Save.
      s.session.runDraft(draft);
      expect(s.session.draft).toBe(draft);
      await skip(s, studyPayments);
      expect(beyond(s, 0)).toBe(true);
      const repaired = {
        ...draft,
        setup: {
          ...draft.setup,
          edges: { "payments-psp": { caller: { replyMs: 17, retry: { ...retry, idempotent: true } } } },
        },
      };
      // Only the repaired key changed; the learner's title, seed, timeline and other run-only settings stay theirs.
      expect(s.session.draft).toEqual(repaired);
      expect(s.live!.getState().simulation).toEqual(repaired);
      // Saved runs are not where the learner's draft is: they stay as they were (the diagram's retry is repaired).
      expect(s.diagram.simulations).toEqual(savedBefore);
      expect(s.diagram.edges.find((e) => e.id === "payments-psp")!.props!.caller).toMatchObject({
        retry: { idempotent: true },
      });
      // Reselecting the run prefers its draft, as the session does: still repaired, still unsaved.
      s.session.selectSimulation("poison-disputes");
      s.session.selectSimulation(draft.id);
      expect(s.live!.getState().simulation).toEqual(repaired);
    },
  );

  it("brownout Skip with an edited draft of the run repairs that draft, not the saved run", async () => {
    const s = sandbox(studyPayments);
    expect(await reach(s, studyPayments, 1)).toBe(true);
    s.learn({ kind: "runSimulation", id: "psp-brownout" });
    // The inspector on the saved run first (its own deadline), then Simulations… edits and runs it unsaved.
    effectiveCallerPolicy(s.editor, "payments-psp", { controller: s.live!, slowmo: { active: false } })!.set({
      deadlineMs: 1000,
      replyMs: 17,
    });
    await new Promise<void>((done) => queueMicrotask(done));
    const saved = structuredClone(s.diagram.simulations!.find((sim) => sim.id === "psp-brownout")!);
    const draft: Simulation = {
      ...saved,
      title: "My edited brownout",
      traffic: saved.traffic.map((t) => ({ ...t, shape: { ...t.shape, ratePerSec: 25 } }) as typeof t),
    };
    s.session.runDraft(draft);
    await skip(s, studyPayments);
    expect(beyond(s, 1)).toBe(true);
    const caller = { ...saved.setup!.edges!["payments-psp"].caller, deadlineMs: 250 };
    expect(s.session.draft).toEqual({ ...draft, setup: { ...draft.setup, edges: { "payments-psp": { caller } } } });
    expect(s.diagram.simulations!.find((sim) => sim.id === "psp-brownout")).toEqual(saved);
    // Run again and reselection both play the repaired draft: its 250 ms deadline, the diagram's breaker.
    s.live!.restart();
    for (const id of ["poison-disputes", "psp-brownout"]) s.session.selectSimulation(id);
    expect(
      effectiveCallerPolicy(s.editor, "payments-psp", { controller: s.live!, slowmo: { active: false } })!.caller,
    ).toMatchObject({
      deadlineMs: 250,
      breaker: {},
      replyMs: 17,
    });
    expect(s.live!.getState().simulation!.title).toBe("My edited brownout");
  });

  it("brownout Skip leaves the saved run's caller settings unpinned", async () => {
    const s = sandbox(studyPayments);
    expect(await reach(s, studyPayments, 1)).toBe(true);
    await skip(s, studyPayments);
    // Nothing overrode the deadline or breaker: they're the diagram's, and the run inherits every caller field.
    const saved = s.diagram.simulations!.find((sim) => sim.id === "psp-brownout")!;
    expect(saved.setup?.edges?.["payments-psp"]).toBeUndefined();
    expect(s.diagram.edges.find((edge) => edge.id === "payments-psp")!.props!.caller).toMatchObject({
      deadlineMs: 250,
      breaker: {},
    });
    const retry = {
      maxAttempts: 7,
      backoffMs: 333,
      strategy: "fixed" as const,
      retryOn: ["timeout" as const],
      idempotent: true,
    };
    const caller = s.diagram.edges.find((edge) => edge.id === "payments-psp")!.props!.caller as object;
    s.editor.setEdgeProps("payments-psp", { caller: { ...caller, retry } });
    s.live!.selectSimulation(saved);
    expect(
      effectiveCallerPolicy(s.editor, "payments-psp", { controller: s.live!, slowmo: { active: false } })!.caller.retry,
    ).toEqual(retry);
  });

  it("brownout Skip merges only the repaired fields into a saved run's sparse caller override", async () => {
    const s = sandbox(studyPayments);
    expect(await reach(s, studyPayments, 1)).toBe(true);
    s.learn({ kind: "runSimulation", id: "psp-brownout" });
    const policy = () =>
      effectiveCallerPolicy(s.editor, "payments-psp", { controller: s.live!, slowmo: { active: false } })!;
    policy().set({ deadlineMs: 1000, replyMs: 17 });
    await skip(s, studyPayments);
    // The deadline it overrode is repaired; replyMs stays; the breaker and retries keep inheriting.
    expect(
      s.diagram.simulations!.find((sim) => sim.id === "psp-brownout")!.setup!.edges!["payments-psp"].caller,
    ).toEqual({
      deadlineMs: 250,
      replyMs: 17,
    });
  });

  it("dispatch Skip merges node repairs into saved Inputs, keeping unrelated saved props", async () => {
    const s = sandbox(studyDispatch);
    expect(await reach(s, studyDispatch, 0)).toBe(true);
    s.editor.updateMeta({
      simulations: s.diagram.simulations!.map((sim) =>
        sim.id === "dinner-rush"
          ? { ...sim, setup: { props: { dispatcher: { replicas: 1, latencyMs: 40, concurrency: 7 } } } }
          : sim,
      ),
    });
    await skip(s, studyDispatch);
    expect(s.diagram.simulations!.find((sim) => sim.id === "dinner-rush")!.setup!.props).toEqual({
      dispatcher: { replicas: 2, latencyMs: 40, concurrency: 7 },
    });
  });

  it("dinner-rush Skip normalizes a saved Capacity ×0.25 that leaves one consumer", async () => {
    const s = sandbox(studyDispatch);
    expect(await reach(s, studyDispatch, 0)).toBe(true);
    s.learn({ kind: "runSimulation", id: "dinner-rush" });
    // Inputs & capacity › Capacity ×0.25, Save to simulation.
    s.live!.setInputs({ ...s.live!.getState().inputs, capacity: 0.25 });
    s.saveInputs();
    await new Promise<void>((done) => queueMicrotask(done));
    expect(s.diagram.simulations!.find((sim) => sim.id === "dinner-rush")!.multipliers!.capacity).toBe(0.25);
    await skip(s, studyDispatch);
    expect(beyond(s, 0)).toBe(true);
    expect(s.diagram.simulations!.find((sim) => sim.id === "dinner-rush")!.multipliers!.capacity).toBe(1);
  });

  it("partition Skip normalizes a saved capacity multiplier that scales consumers past the partitions", async () => {
    const s = sandbox(studyDispatch);
    expect(await reach(s, studyDispatch, 1)).toBe(true);
    s.learn({ kind: "runSimulation", id: "more-partitions" });
    // Inputs & capacity › Capacity ×2, Save to simulation (the reference sizes stay as the diagram has them).
    s.live!.setInputs({ ...s.live!.getState().inputs, capacity: 2, traffic: 1.5 });
    s.saveInputs();
    await new Promise<void>((done) => queueMicrotask(done));
    expect(s.diagram.simulations!.find((sim) => sim.id === "more-partitions")!.multipliers).toEqual({
      traffic: 1.5,
      capacity: 2,
    });
    await skip(s, studyDispatch);
    expect(state(s).value).toBe("finished");
    // The reference replay plays the run as designed: both saved multipliers back to ×1, the run otherwise as saved.
    expect(s.diagram.simulations!.find((sim) => sim.id === "more-partitions")!.multipliers).toEqual({
      traffic: 1,
      capacity: 1,
    });
    expect(s.live!.getState().snapshot.nodes.dispatcher.replicas).toBe(4);
  });

  it.each(["ask", "retrieve", "answer"])(
    "RAG budget Skip raises a short %s deadline in the diagram and the saved run",
    async (edge) => {
      const s = sandbox(studyRag);
      await reach(s, studyRag, 0);
      s.editor.setEdgeProps(edge, { caller: { deadlineMs: 250 } });
      s.learn({ kind: "runSimulation", id: "questions" });
      effectiveCallerPolicy(s.editor, edge, { controller: s.live!, slowmo: { active: false } })!.set({
        deadlineMs: 300,
      });
      await new Promise<void>((done) => queueMicrotask(done));
      await skip(s, studyRag);
      expect(beyond(s, 0)).toBe(true);
      expect(s.diagram.edges.find((e) => e.id === edge)!.props!.caller).toEqual({ deadlineMs: 2000 });
      expect(s.diagram.simulations!.find((sim) => sim.id === "questions")!.setup!.edges![edge].caller).toEqual({
        deadlineMs: 2000,
      });
      // A longer deadline, or none, was never the problem: those other Requests are left alone.
      for (const other of ["ask", "retrieve", "answer"].filter((id) => id !== edge))
        expect(s.diagram.edges.find((e) => e.id === other)!.props?.caller).toBeUndefined();
    },
  );

  it("never-double-charge Skip repairs the selected run's unsafe retries", async () => {
    const s = sandbox(studyPayments);
    await reach(s, studyPayments, 0);
    s.learn({ kind: "runSimulation", id: "psp-brownout" });
    const policy = effectiveCallerPolicy(s.editor, "payments-psp", { controller: s.live!, slowmo: { active: false } })!;
    policy.set({ retry: { ...policy.caller.retry!, idempotent: false } });
    await skip(s, studyPayments);
    expect(beyond(s, 0)).toBe(true);
    expect(s.diagram.simulations![0].setup!.edges!["payments-psp"].caller.retry!.idempotent).toBe(true);
  });

  for (const { tutorial, milestone, run, edgeId } of [
    { tutorial: studyCheckout, milestone: "respect-partner-quota", run: "partner-quota", edgeId: "checkout-payments" },
    { tutorial: studyPayments, milestone: "survive-psp-brownout", run: "psp-brownout", edgeId: "payments-psp" },
  ])
    itFor(tutorial)(`${tutorial.id} Skip repairs saved-run caller overrides`, async () => {
      const s = sandbox(tutorial);
      const i = tutorial.steps.findIndex((step) => step.id === milestone);
      expect(await reach(s, tutorial, i)).toBe(true);
      s.learn({ kind: "runSimulation", id: run });
      const policy = () => effectiveCallerPolicy(s.editor, edgeId, { controller: s.live!, slowmo: { active: false } })!;
      if (tutorial === studyCheckout) policy().set({ poolConnections: 10, replyMs: 17 });
      else {
        policy().set({ breaker: {}, replyMs: 17 });
        policy().set({ breaker: undefined, deadlineMs: 1000 });
        expect(policy().caller.breaker).toBeNull();
      }
      await skip(s, tutorial);
      const caller = s.diagram.simulations!.find((sim) => sim.id === run)!.setup!.edges![edgeId].caller;
      expect(caller).toMatchObject(
        tutorial === studyCheckout
          ? { poolConnections: 1, replyMs: 17 }
          : { deadlineMs: 250, breaker: {}, replyMs: 17 },
      );
      expect(beyond(s, i)).toBe(true);
    });

  it.each([false, true])(
    "dead-letter-disputes Skip waits for a repaired DLQ connection (editing: %s)",
    async (editing) => {
      const s = sandbox(studyPayments, { lateAdds: true, lateConnects: true, lazyLive: true });
      const i = studyPayments.steps.findIndex((step) => step.id === "dead-letter-disputes");
      expect(await reach(s, studyPayments, i)).toBe(true);
      if (editing) s.hostState.live.toggle();
      const diagram = structuredClone(s.diagram);
      diagram.nodes.push({ id: "learner-dlq", stencil: "aws.sqs", label: "My recovery queue", x: 900, y: 500 });
      s.editor.applyDiagram(diagram);
      expect(s.subject("dlq")).toBe("learner-dlq");
      const from = s.subject("outbox");
      expect(s.diagram.edges.some((edge) => edge.from === from && edge.to === "learner-dlq")).toBe(false);
      await skip(s, studyPayments);
      const repaired = s.diagram.edges.filter((edge) => edge.from === from && edge.to === "learner-dlq");
      expect(repaired).toHaveLength(1);
      expect(repaired[0]).toMatchObject({ kind: "async", relation: "flow", props: { dlq: true } });
      expect(s.diagram.nodes).toEqual(
        diagram.nodes.map((node) =>
          node.id === s.subject("consumer") ? { ...node, props: { ...node.props, failureRate: 1 } } : node,
        ),
      );
      expect(s.live!.getState().snapshot.nodes["learner-dlq"].processed).toBeGreaterThanOrEqual(1);
      expect(beyond(s, i)).toBe(true);
    },
  );

  for (const tutorial of [studyCheckout, studyPayments, studyRag])
    for (const [i, step] of tutorial.steps.entries()) {
      const relations = (check: Check): Extract<Check, { kind: "relation" }>[] =>
        check.kind === "all" ? check.checks.flatMap(relations) : check.kind === "relation" ? [check] : [];
      for (const required of relations(step.check))
        for (const perturbation of ["learner changed kind", "learner removed a required relationship"] as const)
          itFor(tutorial)(
            `${tutorial.id}: ${step.id} Skip recovers after ${perturbation} (${required.from} → ${required.to})`,
            async () => {
              const s = sandbox(tutorial);
              expect(await reach(s, tutorial, i)).toBe(true);
              // Build the learner's partial outbox in one document write, so a correct intermediate graph cannot
              // advance the milestone before its mistaken relationship lands.
              const diagram = structuredClone(s.diagram);
              const subjects = { ...s.runner.getSnapshot().subjects };
              for (const demo of step.demo) {
                if (demo.kind !== "add") continue;
                const id = subjects[demo.subject] ?? `learner-${demo.subject}`;
                if (!subjects[demo.subject]) {
                  diagram.nodes.push({ id, stencil: demo.stencil, label: "Learner", x: 0, y: 500 });
                  subjects[demo.subject] = id;
                }
                const from = demo.after && subjects[demo.after];
                if (from && !diagram.edges.some((edge) => edge.from === from && edge.to === id))
                  diagram.edges.push({ id: `learner-${from}-${id}`, from, to: id, kind: "async" });
              }
              const from = subjects[required.from]!,
                to = subjects[required.to]!;
              const original = diagram.edges.find((edge) => edge.from === from && edge.to === to)!;
              expect(original).toBeDefined();
              original.props = { ...original.props, latencyMs: 17 };
              if (perturbation === "learner changed kind")
                original.kind = required.edgeKind === "sync" ? "async" : "sync";
              else diagram.edges = diagram.edges.filter((edge) => edge !== original);
              s.editor.applyDiagram(diagram);
              const recoveryIndex = tutorial.id === "study-rag" && step.id === "survive-reindex" ? 1 : i;
              expect(state(s)).toMatchObject({ index: recoveryIndex, value: "active" });
              await skip(s, tutorial);
              if (recoveryIndex !== i) await skip(s, tutorial);
              const repaired = s.diagram.edges.filter((edge) => edge.from === from && edge.to === to);
              expect(repaired).toHaveLength(1);
              expect(repaired[0].kind).toBe(required.edgeKind);
              expect(repaired[0].relation ?? "flow").toBe(required.relation);
              if (perturbation === "learner changed kind") {
                expect(repaired[0].id).toBe(original.id);
                expect(repaired[0].props?.latencyMs).toBe(17);
              }
              expect(s.diagram.nodes).toHaveLength(diagram.nodes.length);
            },
          );
    }

  itFor(studyCheckout)("keep-orders Skip restores the Orders DB Request", async () => {
    const s = sandbox(studyCheckout);
    const i = studyCheckout.steps.findIndex((step) => step.id === "keep-orders");
    expect(await reach(s, studyCheckout, i)).toBe(true);
    s.editor.updateEdge("checkout-orders", { kind: "async" });
    await skip(s, studyCheckout);
    expect(s.diagram.edges.find((edge) => edge.id === "checkout-orders")?.kind).toBe("sync");
    expect(beyond(s, i)).toBe(true);
  });

  it("survive-psp-brownout Skip recovers after learner disabled breaker", async () => {
    const s = sandbox(studyPayments);
    const i = studyPayments.steps.findIndex((step) => step.id === "survive-psp-brownout");
    expect(await reach(s, studyPayments, i)).toBe(true);
    // The inspector's On then Off writes an explicit null, rather than removing the property.
    s.learn({
      kind: "patch",
      edge: ["payments", "psp"],
      patches: [{ op: "set", path: ["caller", "breaker"], value: {} }],
    });
    s.learn({
      kind: "patch",
      edge: ["payments", "psp"],
      patches: [{ op: "set", path: ["caller", "breaker"], value: null }],
    });
    await skip(s, studyPayments);
    expect(s.diagram.edges.find((edge) => edge.id === "payments-psp")!.props!.caller).toMatchObject({ breaker: {} });
    expect(s.live!.getState().snapshot.edges["payments-psp"].breaker?.state).toBe("open");
    expect(beyond(s, i)).toBe(true);
  });

  for (const tutorial of [threadsBlock, timeoutsPools])
    for (const [i, step] of tutorial.steps.entries()) {
      if (!step.demo.some((d) => d.kind === "patch" && d.edge)) continue;
      for (const entry of ["Skip", "Continue"] as const)
        it(`${tutorial.id}: ${entry} past ${step.id} leaves its rerun ready without toggling Live off`, async () => {
          if (entry === "Continue") saveProgress(tutorial, i + 1, false);
          const s = sandbox(tutorial);
          if (entry === "Skip") {
            await reach(s, tutorial, i);
            await skip(s, tutorial);
          } else {
            s.runner.send({ type: "resume" });
            await waitUntil(s, () => expect(state(s).value).toBe("active"), {
              advance: () => state(s).value === "reconstructing" && advanceLive(s),
            });
          }
          expect(s.hostState.canvas.live).toBe(true);
          expect(state(s).index).toBe(i + 2);
          expect(tutorial.steps[state(s).index].solution[0]).toHaveProperty("select", "live-sim-picker");
          const actions = tutorial.steps[state(s).index].demo;
          expect(actions.map((d) => d.kind)).toEqual(["saveSimulation", "runSimulation"]);
          const rerun = actions.at(-1)!;
          expect(rerun.kind).toBe("runSimulation");
          for (const action of actions) await s.learn(action);
          expect(s.live!.getState().running?.id).toBe(rerun.kind === "runSimulation" ? rerun.id : "");
        });
    }

  it("timeouts-pools: leaving Live for the second edit keeps earlier entry complete and the next entry pending", async () => {
    const s = sandbox(timeoutsPools);
    const pool = timeoutsPools.steps.findIndex((step) => step.id === "pool-40");
    await reach(s, timeoutsPools, pool);
    s.hostState.live.toggle();
    expect(state(s)).toMatchObject({ index: pool, value: "active" });
    await s.learn(timeoutsPools.steps[pool].demo[0]);
    expect(state(s)).toMatchObject({ index: pool + 1, value: "active" });
    expect(s.hostState.canvas.live).toBe(false);
    expect(timeoutsPools.steps[pool + 1].solution).toEqual([{ click: "live-toggle" }]);
    s.hostState.live.toggle();
    expect(state(s)).toMatchObject({ index: pool + 2, value: "active" });
  });

  it("autoscaling cannot latch replicas-grow behind the setting step with its readout closed", async () => {
    const s = sandbox(autoscaling);
    const setting = autoscaling.steps.findIndex((step) => step.id === "scale-on-busy-threads");
    const result = autoscaling.steps.findIndex((step) => step.id === "replicas-grow");
    await reach(s, autoscaling, setting);
    for (let t = 0; t < 9000; t += 10) s.live!.advance(10);
    s.live!.publish();
    expect(s.live!.getState().snapshot.nodes[s.subject("caller")].replicas).toBeGreaterThan(4);
    expect(state(s).latched[result]).toBe(false);
    await s.learn(autoscaling.steps[setting].demo[0]);
    expect(state(s)).toMatchObject({ index: result, value: "active" });
    // Changing the scaling policy rebuilds the run. It must still wait for a readout once the fleet grows again.
    for (let t = 0; t < 9000; t += 10) s.live!.advance(10);
    s.live!.publish();
    expect(state(s)).toMatchObject({ index: result, value: "active" });
    s.hover({ kind: "node", id: s.subject("caller") });
    expect(state(s).value).toBe("finished");
  });

  it("scale-to-zero: a late readout still observes the cold start", async () => {
    const s = sandbox(scaleToZero);
    const coldStart = scaleToZero.steps.findIndex((step) => step.id === "cold-start");
    await reach(s, scaleToZero, coldStart);
    // The learner reads the instructions away from the node for longer than the entire saved run.
    for (let frame = 0; frame < 700; frame++) play(s, 100);
    expect(state(s)).toMatchObject({ index: coldStart, value: "active" });
    expect(s.live!.getState().snapshot.nodes[s.subject("worker")].fleet!.starting).toBeGreaterThanOrEqual(1);
    s.hover({ kind: "node", id: s.subject("worker") });
    expect(state(s).value).toBe("finished");
  });

  itFor(arrange)("arrange: Skip recovers after selection is cleared", async () => {
    const s = sandbox(arrange);
    await reach(s, arrange, 1);
    s.editor.clearSelection();
    await skip(s, arrange);
    expect(state(s)).toMatchObject({ index: 2 });
    expect(new Set(s.diagram.nodes.map((n) => n.y)).size).toBe(1);
  });

  itFor(arrange)("arrange: Skip preserves a sufficient learner selection", async () => {
    const s = sandbox(arrange);
    await reach(s, arrange, 1);
    const ids = s.diagram.nodes.slice(1).map((n) => n.id);
    s.editor.select({ nodeIds: ids });
    await skip(s, arrange);
    expect(s.mode.selection).toEqual(ids);
    expect(s.diagram.nodes[0].y).toBe(60);
    expect(new Set(s.diagram.nodes.slice(1).map((n) => n.y)).size).toBe(1);
  });

  for (const original of [
    "present",
    "deleted",
    "partly inserted",
    "connected upstream",
    "connected downstream",
    "both connected",
  ] as const)
    itFor(insertOnEdge)(
      `insert-on-edge: Skip reuses a separately added gateway with original connection ${original}`,
      async () => {
        const s = sandbox(insertOnEdge);
        s.runner.send({ type: "start" });
        const gateway =
          original === "connected upstream"
            ? s.editor.createConnected({ from: "app", stencil: "aws.api-gateway" }).id
            : s.editor.addStencil("aws.api-gateway");
        if (original === "deleted") s.editor.applyDiagram({ ...s.diagram, edges: [] });
        if (original === "partly inserted") s.editor.reconnectEdge("call", "target", gateway);
        if (original === "both connected") s.editor.connect("app", gateway);
        if (original === "connected downstream" || original === "both connected") s.editor.connect(gateway, "api");
        await skip(s, insertOnEdge);
        expect(state(s)).toMatchObject({ index: 1 });
        expect(s.subject("gw")).toBe(gateway);
        expect(s.diagram.nodes.filter((n) => n.stencil === "aws.api-gateway")).toHaveLength(1);
        const chain = [
          ["app", gateway],
          [gateway, "api"],
        ];
        expect(s.diagram.edges.map((e) => [e.from, e.to])).toEqual(
          original === "connected upstream" ? [...chain].reverse() : chain,
        );
      },
    );

  it.each(["upstream", "downstream", "both"] as const)(
    "insert-on-edge: Skip preserves existing connection data (%s)",
    async (halves) => {
      const s = sandbox(insertOnEdge);
      s.runner.send({ type: "start" });
      const gateway = s.editor.addStencil("aws.api-gateway");
      const pairs = [
        ["app", gateway],
        [gateway, "api"],
      ];
      const existing = pairs
        .filter((_, index) => halves === "both" || index === (halves === "upstream" ? 0 : 1))
        .map(([from, to], index) => {
          const id = s.editor.connect(from, to);
          s.editor.updateEdge(id, {
            label: `Learner connection ${index}`,
            kind: index === 0 ? "sync" : "async",
            relation: "flow",
            relationOrigin: "explicit",
            sourceSide: "bottom",
            targetSide: "top",
            props: { latencyMs: 37 + index, timeoutMs: 1234 + index },
          });
          return structuredClone(s.diagram.edges.find((e) => e.id === id)!);
        });
      await skip(s, insertOnEdge);
      expect(state(s)).toMatchObject({ index: 1 });
      expect(s.diagram.edges.map((e) => [e.from, e.to])).toEqual(expect.arrayContaining(pairs));
      expect(s.diagram.edges).toHaveLength(2);
      expect(s.diagram.edges.some((e) => e.from === "app" && e.to === "api")).toBe(false);
      for (const edge of existing) expect(s.diagram.edges.find((e) => e.id === edge.id)).toEqual(edge);
    },
  );

  it("boundaries: Group repair preserves existing members and places missing ones without overlap in one edit", async () => {
    const s = sandbox(boundaries);
    await reach(s, boundaries, 1);
    const a = s.subject("a"),
      b = s.subject("b");
    const boundary = s.editor.groupNodes([a]);
    const before = s.diagram.nodes.find((n) => n.id === a);
    const version = s.version;
    await skip(s, boundaries);
    expect(s.diagram.nodes.find((n) => n.id === a)).toEqual(before);
    expect(s.diagram.nodes.find((n) => n.id === b)?.group).toBe(boundary);
    expect(s.version).toBe(version + 1);
    const h = editorHarness(s.diagram);
    const boxes = h
      .nodes()
      .filter((n) => n.type === "diagram")
      .map((n) => ({ id: n.id, ...n.position, width: 220, height: 72 }));
    for (const first of boxes)
      for (const second of boxes) if (first !== second) expect(overlaps(first, second)).toBe(false);
  });

  it("the editor repairs several missing boundary members atomically, with growth and collision rules", async () => {
    const h = editorHarness({
      format: "diagrams/v1",
      title: "Boundary repair",
      edges: [],
      groups: [{ id: "box", label: "Boundary", x: -40, y: -64, width: 300, height: 176 }],
      nodes: [
        { id: "a", stencil: "generic.service", label: "A", x: 0, y: 0, group: "box" },
        { id: "b", stencil: "generic.service", label: "B", x: 600, y: 0 },
        { id: "c", stencil: "generic.service", label: "C", x: 1100, y: 0 },
        { id: "outside", stencil: "generic.service", label: "Outside", x: 0, y: 240 },
      ],
    });
    const before = h.nodes();
    expect(await h.api.moveIntoBoundary(["a", "b", "c"], "box")).toBe(true);
    expect(h.nodes().find((n) => n.id === "a")).toBe(before.find((n) => n.id === "a"));
    expect(h.nodes().find((n) => n.id === "outside")).toBe(before.find((n) => n.id === "outside"));
    expect(h.deps.history.hint).toHaveBeenCalledExactlyOnceWith(undefined);
    const d = h.api.getDiagram();
    const boxes = d.nodes.map((n) => ({ ...n, width: 220, height: 72 }));
    for (const node of boxes) {
      expect(groupOf(d.groups!, node)).toBe(node.id === "outside" ? undefined : "box");
      for (const other of boxes) if (other !== node) expect(overlaps(node, other)).toBe(false);
    }
    const repaired = h.nodes();
    expect(await h.api.moveIntoBoundary(["a", "b", "c"], "box")).toBe(true);
    expect(h.nodes()).toBe(repaired);
    expect(h.deps.history.hint).toHaveBeenCalledTimes(1);
  });

  for (const path of ["Skip", "Continue"] as const)
    it(`dependencies-2: ${path} shows hidden Dependencies before adding a setting`, async () => {
      const previous = dependencyVisibility.get();
      cleanup.push(() => dependencyVisibility.set(previous));
      dependencyVisibility.set(false);
      if (path === "Continue") saveProgress(dependencies2, 1, false);
      const s = sandbox(dependencies2);
      s.runner.send({ type: path === "Continue" ? "resume" : "start" });
      if (path === "Skip") await skip(s, dependencies2);
      await waitUntil(s, () => expect(state(s)).toMatchObject({ index: 1, value: "active" }));
      expect(dependencyVisibility.get()).toBe(true);
    });

  it("arrange: Align counts selected services without counting their selected edge", async () => {
    const s = sandbox(arrange);
    s.runner.send({ type: "start" });
    const ids = s.diagram.nodes.slice(1).map((n) => n.id);
    const edge = s.editor.connect(ids[0], ids[1]);
    s.toMode({ type: "selection", ids: [...ids, edge] });
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    s.editor.align(ids);
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    expect(s.mode.selection).toEqual([...ids, edge]);
    expect(s.diagram.nodes[0].y).toBe(60);
  });

  itFor(dependencies2)("dependencies-2 shows hidden Dependencies before targeting Config", () => {
    const previous = dependencyVisibility.get();
    cleanup.push(() => dependencyVisibility.set(previous));
    dependencyVisibility.set(false);
    const s = sandbox(dependencies2);
    s.runner.send({ type: "start" });
    expect(dependencies2.steps[state(s).index].id).toBe("show-dependencies");
    dependencyVisibility.set(true);
    expect(dependencies2.steps[state(s).index].id).toBe("add-setting");
  });

  it("partitions retains read-idle until acknowledged", async () => {
    const s = sandbox(partitions);
    s.live!.advance(250);
    s.live!.publish();
    expect(s.live!.getState().snapshot.nodes[s.subject("consumers")].idleReplicas).toBeGreaterThan(0);
    s.runner.send({ type: "start" });
    expect(state(s)).toMatchObject({ index: 0, value: "active" });
    s.live!.advance(250);
    s.live!.publish();
    expect(state(s)).toMatchObject({ index: 0, value: "active" });
    await skip(s, partitions);
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
  });

  it("outbox preserves the reading instruction through Continue and can Skip it", async () => {
    const s = sandbox(outbox);
    await reach(s, outbox, 1);
    s.learn({ kind: "runSimulation", id: "happy-path" });
    s.live!.advance(250);
    s.live!.publish();
    expect(s.live!.getState().run?.waiting).toBe(true);
    expect(outbox.steps[state(s).index].id).toBe("read-happy-path");
    s.live!.resume();
    expect(outbox.steps[state(s).index].id).toBe("read-happy-path");
    await skip(s, outbox);
    expect(outbox.steps[state(s).index].id).toBe("watch-compensation");
    s.learn({ kind: "runSimulation", id: "declines" });
    for (let frame = 0; frame < 40; frame++) s.live!.advance(250);
    s.live!.publish();
    expect(s.live!.getState().run!.time).toBeGreaterThanOrEqual(2500);
    expect(outbox.steps[state(s).index].id).toBe("read-compensation");
    await skip(s, outbox);
    expect(state(s).value).toBe("finished");
  });

  it("keeps each annotation instruction current until its editor closes, then Skip from there closes it", async () => {
    const s = sandbox(annotate);
    s.runner.send({ type: "start" });
    s.editor.addAnnotation("text");
    expect(state(s)).toMatchObject({ index: 0, value: "completing" });
    s.toMode({ type: "field.left" });
    s.toMode({ type: "annotating", id: null });
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    s.editor.addAnnotation("note");
    expect(state(s)).toMatchObject({ index: 1, value: "completing" });
    await skip(s, annotate);
    expect(s.diagram.annotations?.map((a) => a.kind)).toEqual(["text", "note"]);
    expect(s.mode.annotating).toBeNull();
  });

  itFor(arrange)(
    "Show me on Align middles keeps the box selection, so Align and Skip both finish the step",
    async () => {
      for (const finish of ["align", "skip"] as const) {
        const s = sandbox(arrange);
        await reach(s, arrange, 1);
        const box = s.mode.selection;
        expect(box).toHaveLength(5);
        s.runner.send({ type: "showMe" });
        expect(s.mode.selection).toEqual(box);
        if (finish === "align") s.editor.align([...box]);
        else await skip(s, arrange);
        expect(state(s)).toMatchObject({ index: 2 });
        expect(new Set(s.diagram.nodes.map((n) => n.y)).size).toBe(1);
        cleanup.reverse().forEach((f) => f());
        cleanup.length = 0;
      }
    },
  );

  it("adding a topic keeps it selected and waits for explicit palette navigation without a duplicate", async () => {
    const s = sandbox(commandPalette);
    s.runner.send({ type: "start" });
    s.editor.addStencil("kafka.topic");
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    expect(s.mode.selection).toEqual([s.subject("topic")]);
    observationPorts.navigation.publish({
      documentId: "tutorial-sandbox",
      identity: s.editor.getDocumentVersion().identity,
      nodeId: s.subject("topic"),
    });
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    expect(s.diagram.nodes.filter((n) => n.stencil === "kafka.topic")).toHaveLength(1);
    expect(s.mode.selection).toEqual([s.subject("topic")]);
  });

  it("Present, reload, then Continue reconstructs Present before asking to Leave", async () => {
    const first = sandbox(sharePresent);
    first.runner.send({ type: "start" });
    first.runner.appChanged({ presenting: true, sharing: false });
    expect(savedProgress(sharePresent)).toMatchObject({ step: 1 });
    cleanup.reverse().forEach((f) => f());
    cleanup.length = 0;
    const s = sandbox(sharePresent);
    s.runner.send({ type: "resume" });
    await waitUntil(s, () => expect(state(s)).toMatchObject({ index: 1, value: "active" }));
    expect(s.app.presenting).toBe(true);
    expect(savedProgress(sharePresent)).toMatchObject({ step: 1 });
  });

  it.each(["menu", "Skip"] as const)("faults: Restore completes with an additional slowdown (%s)", async (finish) => {
    const s = sandbox(faults);
    expect(await reach(s, faults, 1)).toBe(true);
    const api = s.subject("api");
    s.press("sim.slow:5", api);
    s.press("sim.kill", api);
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    if (finish === "menu") s.press("sim.kill", api);
    else await skip(s, faults);
    expect(state(s).value).toBe("finished");
    expect(s.live!.getState().snapshot.nodes[api].status).toBe("up");
    expect(s.live!.getState().snapshot.faults).toContainEqual({ kind: "slow", node: api, factor: 5 });
  });

  it("Skip presses Live's trace once its lazy session has registered the action", async () => {
    const s = sandbox(liveControlsFixture, { lazyLive: true });
    s.runner.send({ type: "start" });
    const traceNext = vi.spyOn(LiveController.prototype, "traceNext");
    await skip(s, liveControlsFixture);
    expect(traceNext).toHaveBeenCalledOnce();
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
  });

  it("Skip turns Continuous traffic on in the queued saved run, never in the free play before it", async () => {
    const s = sandbox(liveControlsFixture, { lazyLive: true });
    await reach(s, liveControlsFixture, 1);
    // Which run each press lands in, as it's pressed.
    const pressedIn: [string | undefined, boolean][] = [];
    const setTraffic = LiveController.prototype.setTraffic;
    vi.spyOn(LiveController.prototype, "setTraffic").mockImplementation(function (this: LiveController, on) {
      pressedIn.push([this.getState().running?.id, on]);
      setTraffic.call(this, on);
    });
    // Leave Live, so Skip's launch is queued behind free play again.
    s.hostState.live.toggle();
    await skip(s, liveControlsFixture);
    // The session's own: free play with traffic, then the saved run without it; then Skip's, in that run.
    expect(pressedIn).toEqual([
      [undefined, true],
      ["flow", false],
      ["flow", true],
    ]);
    expect(s.live!.getState()).toMatchObject({ traffic: true, running: { id: "flow" } });
  });

  it("Skip after the learner's own free-play traffic still leaves the saved run with Continuous traffic on", async () => {
    const s = sandbox(liveControlsFixture);
    await reach(s, liveControlsFixture, 1);
    s.live!.setTraffic(true);
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    await skip(s, liveControlsFixture);
    expect(s.live!.getState()).toMatchObject({ traffic: true, running: { id: "flow" } });
  });

  it("an edge test id names the connection's id in the sandbox, as it is now", async () => {
    const s = sandbox(liveControlsFixture);
    await reach(s, liveControlsFixture, 2);
    expect(s.runner.getSnapshot().edges["api->config"]).toBe("saved-elsewhere");
    s.editor.applyDiagram({ ...s.diagram, edges: s.diagram.edges.filter((e) => e.id !== "saved-elsewhere") });
    expect(s.runner.getSnapshot().edges["api->config"]).toBeUndefined();
    const id = s.editor.connect(s.subject("api"), s.subject("config"));
    expect(s.runner.getSnapshot().edges["api->config"]).toBe(id);
    expect(s.runner.getSnapshot().edges["config->api"]).toBeUndefined();
  });

  it("patch demos keep the learner's own settings and write only what's missing, once", async () => {
    const s = sandbox(pathsFixture);
    s.runner.send({ type: "start" });
    const edge = () => s.diagram.edges[0];
    const own = [{ key: "Host", secret: true }, { key: "Port" }, { key: "User" }, { key: "Pool" }];
    s.editor.setEdgeProps(edge().id, { settings: own, timeoutMs: 900 });
    await skip(s, pathsFixture);
    await skip(s, pathsFixture);
    const version = s.version;
    await skip(s, pathsFixture);
    expect(state(s).value).toBe("finished");
    expect(s.version, "one edit for the missing retries, none for what's there").toBe(version + 1);
    expect(edge().props).toEqual({ timeoutMs: 900, settings: [...own, { key: "Token", secret: true }] });
    expect(s.diagram.nodes[0].props).toEqual({ retry: { attempts: 3 } });
  });

  it("Skip adds and names a node the editor commits only after its call returns", async () => {
    const s = sandbox(addNameFixture, { lateAdds: true });
    s.runner.send({ type: "start" });
    await skip(s, addNameFixture);
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    await skip(s, addNameFixture);
    expect(state(s).value).toBe("finished");
    expect(s.diagram.nodes.filter((n) => n.stencil === "generic.service").map((n) => n.label)).toEqual([
      "Orders",
      "Users",
    ]);
    expect(s.diagram.edges.map((e) => [e.from, e.to])).toEqual([
      ["gw", s.subject("orders")],
      ["gw", s.subject("users")],
    ]);
  });

  /** Live's time, in frames, published once: as the canvas's animation loop drives it. */
  const play = (s: Sandbox, ms: number) => {
    for (let t = 0; t < ms; t += 250) s.live!.advance(250);
    s.live!.publish();
  };

  it("retry-storm: reading the caller leads to failed attempts and the saved failed backlog expectation", async () => {
    const s = sandbox(retryStorm);
    s.runner.send({ type: "start" });
    expect(retryStorm.steps[state(s).index].id).toBe("watch-waiting");
    s.hover({ kind: "node", id: s.subject("caller") });
    expect(retryStorm.steps[state(s).index].id).toBe("watch-failed");
    play(s, 2000);
    expect(s.live!.getState().snapshot.nodes[s.subject("callee")].failed).toBeGreaterThan(0);
    expect(retryStorm.steps[state(s).index].id).toBe("expect-backlog");
    play(s, 58000);
    expect(state(s).value).toBe("finished");
    expect(s.live!.getState().run!.expectations).toContainEqual(
      expect.objectContaining({ id: "backlog", status: "fail" }),
    );
  });

  it("backoff-budget: jitter fails the backlog expectation before the budget comparison", async () => {
    const s = sandbox(backoffBudget);
    await reach(s, backoffBudget, 3);
    const edge = s.diagram.edges.find((e) => e.from === s.subject("caller") && e.to === s.subject("callee"))!;
    expect(edge.props).toMatchObject({ caller: { retry: { backoffMs: 100, budget: { percent: 20 } } } });
    const seed = s.live!.getState().running!.seed;
    play(s, 60000);
    expect(backoffBudget.steps[state(s).index].id).toBe("read-failed-expectation");
    await skip(s, backoffBudget);
    expect(backoffBudget.steps[state(s).index].id).toBe("run-budget");
    expect(s.live!.getState().run!.expectations).toContainEqual(
      expect.objectContaining({ id: "backlog", status: "fail" }),
    );
    expect(seed).toBe(7);
  });

  it("backoff-budget: the same seeded budget run recovers", async () => {
    const s = sandbox(backoffBudget);
    const budget = backoffBudget.steps.findIndex((step) => step.id === "run-budget");
    await reach(s, backoffBudget, budget);
    const seed = s.live!.getState().running!.seed;
    expect(seed).toBe(7);
    await skip(s, backoffBudget);
    expect(s.live!.getState().running!.seed).toBe(seed);
    expect(backoffBudget.steps[state(s).index].id).toBe("compare");
    play(s, 60000);
    expect(state(s).value).toBe("finished");
    for (const id of ["backlog", "goodput"])
      expect(s.live!.getState().run!.expectations).toContainEqual(expect.objectContaining({ id, status: "pass" }));
  });

  it.each([0, 37, undefined])(
    "backoff-budget: Skip repairs percent and preserves a customized floor (%s)",
    async (minPerSec) => {
      const s = sandbox(backoffBudget);
      await reach(s, backoffBudget, 1);
      const edge = s.diagram.edges.find((e) => e.from === s.subject("caller") && e.to === s.subject("callee"))!;
      s.editor.setEdgeProps(edge.id, {
        caller: {
          retry: {
            backoffMs: 100,
            maxAttempts: 7,
            budget: { percent: 60, ...(minPerSec === undefined ? {} : { minPerSec }) },
          },
        },
      });
      await skip(s, backoffBudget);
      expect(s.diagram.edges.find((e) => e.id === edge.id)!.props).toMatchObject({
        caller: { retry: { backoffMs: 100, maxAttempts: 7, budget: { percent: 20, minPerSec: minPerSec ?? 10 } } },
      });
      expect(state(s).index).toBe(2);
    },
  );

  it.each([{}, { failurePercent: 25, minimumCalls: 8, openMs: 9000 }])(
    "circuit-breaker: accepts enabled configuration %j without overwriting it",
    (breaker) => {
      const s = sandbox(circuitBreaker);
      s.runner.send({ type: "start" });
      expect(state(s).index).toBe(0);
      const edge = s.diagram.edges.find((e) => e.from === s.subject("caller") && e.to === s.subject("callee"))!;
      s.editor.setEdgeProps(edge.id, { caller: { breaker } });
      expect(state(s)).toMatchObject({ index: 1, value: "active" });
      expect(s.diagram.edges.find((e) => e.id === edge.id)!.props).toMatchObject({ caller: { breaker } });
    },
  );

  it("dead-letters: Skip investigates an existing dead letter after the narration has paused", async () => {
    const s = sandbox(tutorials.find((t) => t.id === "dead-letters")!);
    const lesson = tutorials.find((t) => t.id === "dead-letters")!;
    const step = lesson.steps.findIndex((step) => step.id === "investigate");
    await reach(s, lesson, step);
    play(s, 20000);
    expect(s.live!.getState().run).toMatchObject({ time: 10000, waiting: true });
    expect(s.live!.getState().trace).toBeNull();
    await skip(s, lesson);
    expect(s.live!.getState().trace?.current?.steps).toContainEqual(
      expect.objectContaining({ kind: "deadletter", node: s.subject("commands") }),
    );
  });

  it("circuit-breaker: initial Closed never completes recovery; real playback opens, tests and closes", async () => {
    const s = sandbox(circuitBreaker);
    await reach(s, circuitBreaker, 2);
    expect(state(s).latched[4]).toBe(false);
    const seen = new Set<string>();
    for (let frame = 0; frame < 240 && state(s).value !== "finished"; frame++) {
      play(s, 250);
      const edge = s.diagram.edges.find((e) => e.from === s.subject("caller") && e.to === s.subject("callee"))!;
      const reading = s.live!.getState().snapshot.edges[edge.id]?.breaker?.state;
      if (reading) seen.add(reading);
      s.hover({ kind: "edge", id: edge.id });
      if (s.live!.getState().run?.waiting) s.live!.resume();
    }
    expect(seen).toEqual(new Set(["closed", "open", "half-open"]));
    expect(state(s).value).toBe("finished");
    expect(state(s).latched.slice(2)).toEqual(circuitBreaker.steps.slice(2).map(() => true));
  });

  it("shared-api-quotas: reaching the comparison actually selects the smaller batch", async () => {
    const s = sandbox(sharedApiQuotas);
    await reach(s, sharedApiQuotas, 4);
    expect(sharedApiQuotas.steps[state(s).index].id).toBe("served");
    expect(s.live!.getState().running!.id).toBe("within-budget");
  });

  it.each(["goes on", "starts again"])("backlog-lag: what the lesson says is true when the run %s", async (how) => {
    const s = sandbox(backlogLag);
    await reach(s, backlogLag, 2);
    play(s, 10_000);
    const { processed, backlog } = s.live!.realSnapshot().nodes[s.subject("queue")];
    expect(backlog).toBeGreaterThanOrEqual(50);
    // A shared run takes no additions.
    const off = how === "starts again" ? s.live!.onOp(() => {}) : undefined;
    const update = vi.spyOn(s.live!, "updateDiagram");
    addConsumer(s.editor as unknown as EditorApi, s.subject("queue"));
    off?.();
    expect(backlogLag.steps[state(s).index].id).toBe("consumer-progress");
    const said = [backlogLag.steps[2].done, backlogLag.steps[3].goal, backlogLag.steps[3].done, backlogLag.finish.text]
      .map((words) => (words as () => string)())
      .join(" ");
    const added = update.mock.results.map((r) => r.value as string);
    const after = s.live!.realSnapshot();
    if (how === "goes on") {
      // "Live goes on when a queue gets its first consumer, and keeps its counters."
      expect(added).toContain("joined");
      expect(added).not.toContain("reloaded");
      expect(after.nodes[s.subject("queue")]).toMatchObject({ processed });
      expect(after.time).toBeGreaterThanOrEqual(10_000);
    } else {
      // "When it has to start again instead, it says so." (useLiveDiagramChanges, for "reloaded")
      expect(added).toContain("reloaded");
      expect(after).toMatchObject({ time: 0 });
    }
    expect(said).not.toMatch(/Adding .*restarts|counters start again|new run/);
    expect(after.nodes[s.subject("worker")].processed).toBe(0);
    s.hover({ kind: "node", id: s.subject("worker") });
    expect(state(s).value).toBe("active");
    play(s, 20_000);
    expect(state(s).value).toBe("finished");
    expect(s.live!.getState().snapshot.nodes[s.subject("worker")].processed).toBeGreaterThanOrEqual(50);
    expect(s.live!.getState().snapshot.nodes[s.subject("queue")].backlog).toBeLessThanOrEqual(10);
  });

  it("backlog-lag: Add a consumer advances with an unrelated service", async () => {
    const s = sandbox(backlogLag);
    expect(await reach(s, backlogLag, 2)).toBe(true);
    const unrelated = s.editor.addStencil("generic.service");
    const consumer = addConsumer(s.editor as unknown as EditorApi, s.subject("queue"));
    expect(consumer).not.toBeNull();
    expect(consumer).not.toBe(unrelated);
    expect(state(s)).toMatchObject({ index: 3, value: "active" });
    expect(s.subject("worker")).toBe(consumer);
    play(s, 10000);
    s.hover({ kind: "node", id: unrelated });
    expect(state(s)).toMatchObject({ index: 3, value: "active" });
    s.hover({ kind: "node", id: consumer! });
    expect(state(s).value).toBe("finished");
    expect(s.live!.getState().snapshot.nodes[consumer!].processed).toBeGreaterThanOrEqual(50);
  });

  it("rate-limit's edited inline quota refuses excess requests before the API", async () => {
    const s = sandbox(rateLimit);
    await reach(s, rateLimit, 2);
    s.hover({ kind: "node", id: s.subject("limiter") });
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    s.hover(null);
    play(s, 10000);
    expect(s.live!.getState().snapshot.nodes[s.subject("limiter")].rejected).toBeGreaterThanOrEqual(10);
    expect(s.live!.getState().snapshot.nodes[s.subject("api")].processed).toBeGreaterThan(0);
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    expect(state(s).latched[2]).toBe(false);
    s.hover({ kind: "node", id: s.subject("api") });
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    s.hover({ kind: "node", id: s.subject("limiter") });
    expect(state(s).value).toBe("finished");
  });

  it("webhooks: Skip continues the paused note and watching completes expect-parked", async () => {
    const s = sandbox(webhooks);
    expect(await reach(s, webhooks, 1)).toBe(true);
    play(s, 6500);
    expect(s.live!.getState().run).toMatchObject({ time: 6500, waiting: true });
    await skip(s, webhooks);
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    expect(s.live!.getState().run).toMatchObject({ waiting: false });
    play(s, 3000);
    expect(s.live!.getState().run!.expectations).toContainEqual(
      expect.objectContaining({ id: "parked", status: "pass" }),
    );
    expect(state(s).value).toBe("finished");
  });

  it("webhooks: resume at expect-parked continues the note before watching completes", async () => {
    saveProgress(webhooks, 2, false);
    const s = sandbox(webhooks);
    s.runner.send({ type: "resume" });
    for (let frame = 0; frame < 400 && state(s).value === "reconstructing"; frame++) {
      if (s.live?.getState().playing) play(s, 250);
      await Promise.resolve();
    }
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    expect(s.live!.getState().run).toMatchObject({ waiting: false });
    expect(s.live!.getState().run!.time).toBeGreaterThanOrEqual(6500);
    play(s, 3000);
    expect(s.live!.getState().run!.expectations).toContainEqual(
      expect.objectContaining({ id: "parked", status: "pass" }),
    );
    expect(state(s).value).toBe("finished");
  });

  const sinceKey = JSON.stringify({ node: "first", metric: "processed" });

  it("metric expressions read the real run: sums and comparisons hold by themselves, sinceStep from its start", async () => {
    const s = sandbox(metricsFixture);
    expect(await reach(s, metricsFixture, 2)).toBe(true);
    expect(s.live!.getState().snapshot.nodes[s.subject("first")].replicas).toBe(2);
    s.live!.setTraffic(true);
    s.live!.setPlaying(true);
    // Enough traffic that `since` would hold at once if it counted from the run's start.
    play(s, 6000);
    expect(state(s)).toMatchObject({ index: 3, value: "active" });
    const [base, generation] = state(s).baseline[sinceKey];
    expect(generation).toBe(s.live!.getState().generation);
    expect(base).toBe(s.live!.getState().snapshot.nodes[s.subject("first")].processed);
    expect(base).toBeGreaterThanOrEqual(5);
    let processed = base;
    // Bounded: traffic that stops flowing fails here, rather than hanging the worker.
    for (let frame = 0; frame < 400 && state(s).index === 3; frame++) {
      expect(processed - base, "sinceStep counted traffic from before its step").toBeLessThan(5);
      play(s, 250);
      processed = s.live!.getState().snapshot.nodes[s.subject("first")].processed;
    }
    expect(state(s).index, "the step advanced on its own traffic").not.toBe(3);
    expect(processed - base).toBeGreaterThanOrEqual(5);
    // Fewer waiting in the queue than it has delivered: `lower` holds as soon as it's current.
    expect(state(s).value).toBe("finished");
  });

  it("a sinceStep baseline is read at Continue's handover, kept through observations, and emptied by Skip", async () => {
    saveProgress(metricsFixture, 3, false);
    const s = sandbox(metricsFixture);
    const seen: string[] = [];
    s.runner.subscribe(() => {
      const st = state(s);
      if (Object.keys(st.baseline).length) seen.push(`${st.value}:${st.index}`);
    });
    s.runner.send({ type: "resume" });
    await waitUntil(s, () => expect(state(s)).toMatchObject({ index: 3, value: "active" }));
    expect(
      seen.every((at) => at === "active:3"),
      "a baseline only ever belongs to the current step",
    ).toBe(true);
    const captured = state(s).baseline[sinceKey];
    expect(captured).toEqual([0, s.live!.getState().generation, expect.any(Number)]);
    s.live!.setTraffic(true);
    s.live!.setPlaying(true);
    play(s, 250);
    expect(state(s).baseline[sinceKey]).toBe(captured);
    await skip(s, metricsFixture);
    expect(state(s).baseline).toEqual({});
  });

  it("a sinceStep delta counts a restarted run from zero, while the step stays current", async () => {
    const s = sandbox(metricsFixture);
    await reach(s, metricsFixture, 2);
    s.live!.setTraffic(true);
    s.live!.setPlaying(true);
    play(s, 6000);
    expect(state(s)).toMatchObject({ index: 3, value: "active" });
    const [base, generation] = state(s).baseline[sinceKey];
    const entries = s.runner.journal().filter((c) => c.to.index === 3 && c.from.index !== 3).length;
    // Live's Restart: the same diagram, a new run whose counters start again, all of it after the step began.
    s.live!.restart();
    expect(s.live!.getState().generation).toBeGreaterThan(generation);
    const first = () => s.live!.getState().snapshot.nodes[s.subject("first")].processed;
    for (let frame = 0; frame < 200 && state(s).index === 3; frame++) play(s, 250);
    expect(state(s).index === 3, "the restarted run's own traffic completes it").toBe(false);
    expect(s.runner.journal().filter((c) => c.to.index === 3 && c.from.index !== 3).length).toBe(entries);
    expect(first()).toBeGreaterThanOrEqual(5);
    expect(first(), "not judged against the old run's baseline").toBeLessThan(base + 5);
  });

  it("an edit that unsettles an earlier Live step re-enters a sinceStep step with a fresh baseline", async () => {
    const s = sandbox(metricsFixture);
    await reach(s, metricsFixture, 2);
    s.live!.setTraffic(true);
    s.live!.setPlaying(true);
    play(s, 6000);
    const [base] = state(s).baseline[sinceKey];
    // A topology edit: until the rebuilt run shows it, the replicas Live shows aren't this diagram's.
    s.editor.connect(s.subject("app"), s.subject("first"));
    expect(state(s)).toMatchObject({ index: 3, value: "active" });
    expect(state(s).baseline[sinceKey][0]).toBeLessThan(base);
    expect(state(s).baseline[sinceKey][1]).toBe(s.live!.getState().generation);
  });
  it("Continue replays a sinceStep step that has a demo: what it counted is history, the rest must hold", async () => {
    const tutorial: Tutorial = {
      ...metricsFixture,
      steps: [
        { ...metricsFixture.steps[0], sticky: true },
        {
          ...metricsFixture.steps[3],
          id: "slowed",
          check: {
            kind: "all",
            checks: [
              { kind: "fault", subject: "first", fault: "slow" },
              { kind: "compare", left: { sinceStep: { node: "first", metric: "processed" } }, op: ">=", right: 5 },
            ],
          },
          demo: [{ kind: "fault", subject: "first", fault: "slow" }],
        },
        {
          ...metricsFixture.steps[3],
          id: "restored",
          check: { kind: "fault", subject: "first", absent: true },
          sticky: undefined,
          demo: [{ kind: "fault", subject: "first", fault: "slow", restore: true }],
        },
      ],
    };
    saveProgress(tutorial, 2, false);
    const s = sandbox(tutorial);
    s.runner.send({ type: "resume" });
    await waitUntil(s, () => expect(state(s)).toMatchObject({ index: 2, value: "active" }));
    // Replayed: the Fault is on again, and nothing waited for ten more messages.
    expect(s.live!.getState().snapshot.faults).toContainEqual(expect.objectContaining({ kind: "slow" }));
  });

  it("a sinceStep step counts a remounted Live session from zero, though its runs number from 1 again", async () => {
    const tutorial: Tutorial = {
      ...metricsFixture,
      steps: [
        {
          ...metricsFixture.steps[0],
          id: "warm",
          check: { kind: "compare", left: { node: "first", metric: "processed" }, op: ">=", right: 20 },
          sticky: true,
          demo: [{ kind: "live" }],
        },
        {
          ...metricsFixture.steps[3],
          check: { kind: "compare", left: { sinceStep: { node: "first", metric: "processed" } }, op: ">=", right: 40 },
        },
      ],
    };
    const s = sandbox(tutorial);
    s.runner.send({ type: "start" });
    s.hostState.live.goLive();
    for (let frame = 0; frame < 200 && state(s).index === 0; frame++) play(s, 250);
    expect(state(s)).toMatchObject({ index: 1, value: "active" });
    const [base, generation, session] = state(s).baseline[sinceKey];
    expect(base).toBeGreaterThanOrEqual(20);
    // Leave Live and come back: another session, whose first run is generation `generation` again.
    s.hostState.live.toggle();
    s.hostState.live.toggle();
    expect(s.live!.getState().generation).toBe(generation);
    expect(state(s).baseline[sinceKey]).toEqual([base, generation, session]);
    const first = () => s.live!.getState().snapshot.nodes[s.subject("first")].processed;
    for (let frame = 0; frame < 400 && state(s).value !== "finished"; frame++) play(s, 250);
    expect(state(s).value, "the new session's own traffic completes it").toBe("finished");
    expect(first(), "counted from zero, not from the old session's baseline").toBeLessThan(base + 40);
  });

  it("Skip continues each note on the way to the one its step is about", async () => {
    const s = sandbox(savedSimulationsFixture);
    await reach(s, savedSimulationsFixture, 1);
    expect(s.live!.getState().run).toMatchObject({ waiting: true });
    await skip(s, savedSimulationsFixture);
    expect(state(s).index).toBeGreaterThan(1);
    expect(s.live!.getState().run!.time).toBeGreaterThanOrEqual(1500);
    expect(s.live!.getState().run!.waiting).toBe(false);
  });

  it("Continue replays a continued note: the run is past it when the learner lands", async () => {
    saveProgress(savedSimulationsFixture, 2, false);
    const s = sandbox(savedSimulationsFixture);
    s.runner.send({ type: "resume" });
    for (let frame = 0; frame < 400 && state(s).value === "reconstructing"; frame++) {
      if (s.live?.getState().playing) play(s, 250);
      await Promise.resolve();
    }
    expect(state(s)).toMatchObject({ index: 2, value: "active" });
    expect(s.live!.getState().run).toMatchObject({ waiting: false });
    expect(s.live!.getState().run!.time).toBeGreaterThanOrEqual(1500);
  });

  it("an expectation either way completes its step once Live decides it, here failed", async () => {
    const s = sandbox(savedSimulationsFixture);
    await reach(s, savedSimulationsFixture, 2);
    for (let frame = 0; frame < 100 && state(s).index === 2; frame++) play(s, 250);
    expect(s.live!.getState().run!.expectations[0].status).toBe("fail");
    expect(state(s).index).toBe(3);
  });

  it("saveSimulation keeps the learner's own simulation and adds only the Drill step it lacks", async () => {
    const expectation: Expectation = {
      id: "served",
      label: "Served",
      metric: { node: "api", field: "processed" },
      op: ">=",
      value: 5,
      when: "end",
    };
    const missing: Expectation = { ...expectation, id: "more", value: 10 };
    const tutorial: Tutorial = {
      ...savedSimulationsFixture,
      steps: savedSimulationsFixture.steps.map((step) => ({
        ...step,
        demo: step.demo.map((demo) =>
          demo.kind === "saveSimulation" ? { ...demo, expectations: [expectation, missing] } : demo,
        ),
      })),
    };
    const s = sandbox(tutorial);
    await reach(s, tutorial, 4);
    const own = {
      id: "simulation",
      title: "Mine",
      seed: 9,
      traffic: [],
      timeline: [{ atMs: 0, action: { do: "note" as const, text: "Mine" } }],
      expectations: [{ ...expectation, label: "My threshold", value: 99 }],
    };
    s.editor.updateMeta({ simulations: [...(s.diagram.simulations ?? []), own] });
    const version = s.version;
    await skip(s, tutorial);
    expect(s.version, "one edit").toBe(version + 1);
    const saved = s.diagram.simulations!.filter((sim) => sim.id === "simulation");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ title: "Mine", seed: 9 });
    expect(saved[0].timeline).toEqual([
      own.timeline[0],
      expect.objectContaining({
        atMs: 1000,
        action: expect.objectContaining({ do: "fault", drill: "slow-dependency" }),
      }),
    ]);
    expect(saved[0].expectations).toEqual([own.expectations[0], missing]);
    const demo = tutorial.steps[4].demo[0];
    if (demo.kind !== "saveSimulation") throw new Error("Expected a save demo");
    expect(withSavedSimulation(s.diagram, demo), "repeating the save is a no-op").toBeNull();
  });

  it("slow motion's journey played to the end completes its step by itself", async () => {
    const s = sandbox(slowMotionFixture);
    expect(await reach(s, slowMotionFixture, 2)).toBe(true);
    s.slow.play(600);
    expect(state(s).index).toBe(2);
    s.slow.play(600);
    expect(state(s).value).toBe("finished");
  });

  it("slow-motion Skip can pause and step while engine mutations are guarded", async () => {
    const tutorial = tutorials.find((lesson) => lesson.id === "trace-slowmo")!;
    const s = sandbox(tutorial);
    expect(await reach(s, tutorial, 2)).toBe(true);
    expect(s.hostState.session.disabledHint).toBeDefined();
    await skip(s, tutorial);
    expect(state(s)).toMatchObject({ value: "active", index: 3 });
    expect(s.slow.getState().playing).toBe(false);
    await skip(s, tutorial);
    expect(state(s)).toMatchObject({ value: "active", index: 4 });
    expect(s.slow.getState().t).toBeGreaterThan(0);
  });

  it("a hover card on the subject completes its step, and on another item it doesn't", async () => {
    const s = sandbox(livePanelsFixture);
    const hover = livePanelsFixture.steps.findIndex((st) => st.id === "hover");
    expect(await reach(s, livePanelsFixture, hover)).toBe(true);
    s.hover({ kind: "node", id: s.subject("db") });
    expect(state(s).index).toBe(hover);
    s.hover({ kind: "node", id: s.subject("api") });
    expect(state(s).index).toBe(hover + 1);
  });
});

it("authoring: the first unpaused draft cannot pre-complete the later Continue step", async () => {
  const tutorial = tutorials.find((t) => t.id === "author-a-simulation")!;
  const s = sandbox(tutorial);
  expect(await reach(s, tutorial, 1)).toBe(true);
  for (let frame = 0; frame < 60; frame++) s.live!.advance(100);
  s.live!.publish();
  const continuation = tutorial.steps.findIndex((step) => step.id === "continue");
  expect(s.live!.getState().run!.time).toBeGreaterThanOrEqual(500);
  expect(state(s).latched[continuation]).toBe(false);
  expect(state(s).observed[continuation]).toBe(false);
});

it.each(["target", "time"] as const)(
  "author-a-drill: Skip repairs a wrong %s in place and keeps unrelated entries",
  async (wrong) => {
    const s = sandbox(authorADrill);
    const save = authorADrill.steps.findIndex((step) => step.id === "save");
    expect(await reach(s, authorADrill, save)).toBe(true);
    const note = { atMs: 100, action: { do: "note" as const, text: "My observation" } };
    const unrelated = {
      atMs: 200,
      action: {
        do: "fault" as const,
        drill: "error-spike" as const,
        fault: { kind: "fail" as const, node: "service", rate: 0.1 as const },
      },
    };
    const own: Simulation = {
      id: "simulation",
      title: "My drill",
      seed: 9,
      traffic: [],
      durationMs: 600_000,
      timeline: [
        note,
        {
          atMs: wrong === "time" ? 1000 : 0,
          action: {
            do: "fault",
            drill: "slow-dependency",
            fault: { kind: "slow", node: wrong === "target" ? "service" : "db", factor: 5 },
          },
        },
        unrelated,
      ],
    };
    s.editor.updateMeta({ simulations: [...s.diagram.simulations!, own] });
    expect(state(s)).toMatchObject({ index: save, value: "active" });
    await skip(s, authorADrill);
    expect(state(s).index).toBe(save + 1);
    const repaired = s.diagram.simulations!.find((sim) => sim.id === own.id)!;
    expect(repaired).toMatchObject({ title: own.title, seed: own.seed });
    expect(repaired.timeline).toEqual([
      note,
      { atMs: 0, action: { do: "fault", drill: "slow-dependency", fault: { kind: "slow", node: "db", factor: 5 } } },
      unrelated,
    ]);
    const demo = authorADrill.steps[save].demo[0];
    if (demo.kind !== "saveSimulation") throw new Error("Expected save");
    expect(withSavedSimulation(s.diagram, demo)).toBeNull();
  },
);

it.each(["Right arrow", "Skip"])("trace-slowmo: %s completes a hop after playback finishes at Pause", async (route) => {
  const s = sandbox(traceSlowmo);
  const pause = traceSlowmo.steps.findIndex((step) => step.id === "pause");
  expect(await reach(s, traceSlowmo, pause)).toBe(true);
  s.slow.play(s.slow.getState().script!.duration);
  expect(state(s)).toMatchObject({ index: pause + 1, value: "active", baseline: { slowStep: [0, 0, 0] } });
  expect(s.slow.getState()).toMatchObject({ t: 0, playing: false });
  if (route === "Skip") await skip(s, traceSlowmo);
  else s.slow.step(1);
  expect(state(s).index).toBe(pause + 2);
});

it("skip fails promptly when a step never completes, both stalled and while Live keeps playing", async () => {
  const stalled: Tutorial = {
    ...addNameFixture,
    id: "stalled-skip-fixture",
    steps: [
      {
        ...addNameFixture.steps[0],
        id: "stuck",
        check: { kind: "label", subject: "topic", is: () => "Never written" },
        demo: [{ kind: "add", subject: "topic", stencil: "kafka.topic" }],
      },
    ],
  };
  const s1 = sandbox(stalled);
  s1.runner.send({ type: "start" });
  await expect(skip(s1, stalled)).rejects.toThrow("Skip on stuck");

  const playing: Tutorial = {
    ...metricsFixture,
    id: "playing-skip-fixture",
    steps: [
      {
        ...metricsFixture.steps[0],
        id: "stuck-live",
        check: { kind: "processed", subject: "first", atLeast: 1_000_000 },
        demo: [{ kind: "live" }],
      },
    ],
  };
  const s2 = sandbox(playing);
  s2.runner.send({ type: "start" });
  await expect(skip(s2, playing)).rejects.toThrow("Skip on stuck-live");
});
