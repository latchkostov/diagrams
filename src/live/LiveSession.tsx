import { narrationSubject } from "./narrationSubject";
import { hasCacheRules } from "../model/caching";
import { defineLazySurface } from "../lib/lazySurface";
import { createPortal } from "react-dom";
import { activateDock } from "../canvas/inspector/dockActions";
import { workbenchDock } from "../canvas/inspector/dockState";
import { boundaryRestoreHint } from "../model/faultWords";
import { ViewportPortal, useStoreApi } from "@xyflow/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useCameraController } from "../canvas/camera";
import { InteractionContext, useInteractionOrLocal } from "../canvas/interaction";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import { actionRegistry } from "../editor/actions";
import { useSettings } from "../harness/settings";
import { t, useLocale } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { planningHost } from "../planning/host";
import { BottleneckCallout } from "./lazyBottleneckCallout";
// A failed download's notice and Retry are part of this chunk: recovering never waits for another download.
import { CalloutUnavailable, TroubleDownloadError } from "./TroubleDownloadError";
const TroubleCallout = defineLazySurface({
  id: "live.trouble",
  load: () => import("./TroubleCallout").then((m) => m.TroubleCallout),
  placeholder: {
    render: (_, status) => <CalloutUnavailable status={status} />,
  },
  focus: {},
  export: "skip",
  retryToast: true,
});
import { CapacityPanel } from "./lazyCapacityPanel";
import { CapacityAnalysis } from "./lazyCapacityAnalysis";
import { RouteLegend } from "./RouteLegend";
import { ControlBar } from "./ControlBar";
const EventLog = defineLazySurface({
  id: "live.events",
  load: () => import("./EventLog").then((m) => m.EventLog),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
import { InjectLoading } from "./InjectLoading";
const InjectDialog = defineLazySurface({
  id: "live.inject",
  load: () =>
    withCatalogs(
      ["inspector"],
      import("./InjectDialog").then((m) => m.InjectDialog),
    ),
  placeholder: {
    render: (props, status) => <InjectLoading {...props} status={status} />,
  },
  focus: {},
  export: "skip",
  retryToast: true,
});
import { NodeBadges } from "./NodeBadges";
import { HandReport } from "./deploy/lazy";
const NoteCallout = defineLazySurface({
  id: "live.note",
  load: () => import("./NoteCallout").then((m) => m.NoteCallout),
  placeholder: {},
  focus: {},
  export: "await",
  retryToast: true,
});
import { SimPanelFrame } from "./SimPanelFrame";
import { SimPanel } from "./lazySimPanel";
const TraceCard = defineLazySurface({
  id: "live.trace",
  load: () =>
    withCatalogs(
      ["livePanels"],
      import("./TraceCard").then((m) => m.TraceCard),
    ),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
import { LiveContext, type LiveUi } from "./context";
import { LiveIcon } from "./icons";
import { liveMutationGuard } from "./liveActions";
import { useWatchBridge } from "./watchBridge";
import { useCapacityEntry, useCapacityError, useCapacityInputs } from "./session/useCapacityInputs";
import { preloadEdits } from "./session/edits";
import { useAskEdit } from "./session/useAskEdit";
import { useFrameLoop } from "./session/useFrameLoop";
import { useLiveCommands, useLiveRecording, useLiveRecordingState } from "./session/useLiveCommands";
import { useLiveContextMenu } from "./session/useLiveContextMenu";
import { useLiveDiagramChanges, useLiveFixes } from "./session/useLiveFixes";
import { useLiveKeyboard } from "./session/useLiveKeyboard";
import { useLivePanelLayout, useLiveSessionBridge, useLiveSessionState } from "./session/useLiveSessionState";
import { useTrafficHint } from "./session/useTrafficHint";
import { useSlowTraceCard, useTraceActions, useTraceSlowMotion, useTraceSpotlight } from "./session/useTraceSpotlight";
import { SlowCaption } from "./slowmo/SlowBar";
import { RecorderLoading, SequenceLoading } from "./SequenceLoading";
// The modal frame owns focus, Escape and Retry while the sequence writer loads.
const SequenceDialog = defineLazySurface({
  id: "live.sequence",
  load: () =>
    withCatalogs(
      ["livePanels"],
      import("./SequenceDialog").then((m) => m.SequenceDialog),
    ),
  placeholder: { render: (props, status) => <SequenceLoading {...props} status={status} /> },
  focus: {},
  export: "skip",
  retryToast: false,
});
// Record video's code (its dialogs, capture and WebM fix-up) loads just after the session is up, not with it. Asked for
// before it's in, or after its download failed, it shows the modal frame above, with Retry.
const Recorder = defineLazySurface({
  id: "live.recorder",
  load: () =>
    withCatalogs(
      ["livePanels"],
      import("./record/Recorder").then((m) => m.Recorder),
    ),
  placeholder: {
    render: ({ dispatch }, status) => <RecorderLoading onClose={() => dispatch({ type: "close" })} status={status} />,
  },
  focus: {},
  export: "skip",
  retryToast: false,
});

import type { LiveSessionHandle, LiveViewProps } from "./LiveView";
import type { Simulation } from "../model/types";
// Last: an exported file has the policies in its one script, which compresses best with them beside the engine.
import { loadScaling, needsScaling } from "../sim/scalingBridge";

// The live session: the simulation, its renderers and panels, slow motion and recording. It loads when live
// view first turns on (or earlier, once the canvas is idle; see LiveView), never with the first view.

/**
 * The live view: a "Live" toggle on the canvas, and while it's on, the simulation session
 * (particles, badges, controls, notes, authoring). Rendered as a child of <ReactFlow>.
 */
export interface SessionProps extends LiveViewProps {
  params: NonNullable<LiveViewProps["initial"]>;
  onExit: () => void;
  /** Reports this session to a page that drives it from outside (null when it ends). */
  onSession?: (session: LiveSessionHandle | null) => void;
}

const CacheSession = defineLazySurface<SessionProps>({
  id: "live.cache",
  load: () => import("./CacheSession").then((m) => m.CacheSession),
  placeholder: {},
  focus: {},
  export: "await",
  retryToast: true,
});

/** The scaling policies come before the session's controller, as the cache's runtime does (which brings them too). */
const ScalingSession = defineLazySurface<SessionProps>({
  id: "live.scaling",
  load: () => loadScaling().then(() => RunningLiveSession),
  placeholder: {},
  focus: {},
  export: "await",
  retryToast: true,
});

export function LiveSession(props: SessionProps) {
  const diagram = props.editor?.getDiagram() ?? props.diagram;
  // Asked once: scaling or caching turned on in a running session waits in LiveSync, without restarting the session.
  const [cached] = useState(() => !!diagram && hasCacheRules(diagram));
  const [scaling] = useState(() => !!diagram && needsScaling(diagram, props.simulations));
  if (cached) return <CacheSession {...props} />;
  return scaling ? <ScalingSession {...props} /> : <RunningLiveSession {...props} />;
}

export function RunningLiveSession({
  announce,
  caption,
  transport,
  editor,
  presenting,
  prices,
  planning,
  simulations: simsProp,
  diagram,
  params,
  onExit,
  alwaysOn,
  onSaveDiagram,
  onPanelChange,
  onSession,
  privateDiagram,
  documentId,
}: SessionProps) {
  // Every move of the view goes through the canvas camera (src/canvas/camera): Live only says what changed.
  const camera = useCameraController();
  if (!camera) throw new Error("LiveSession needs a camera (CameraContext)");
  // Live's keys, popovers, panels and focus returns go through the canvas's interaction controller (src/canvas/
  // interaction); a Lab stage without a canvas gets one of its own.
  const { controller: interaction, local } = useInteractionOrLocal();
  const locale = useLocale();
  useLayoutEffect(() => {
    const shell = transport?.parentElement;
    if (!transport || !shell) return;
    const observer = new ResizeObserver(([entry]) => {
      shell.style.setProperty("--transport-measured-h", `${entry.borderBoxSize[0].blockSize}px`);
    });
    observer.observe(transport);
    return () => {
      observer.disconnect();
      shell.style.removeProperty("--transport-measured-h");
    };
  }, [transport]);
  const store = useStoreApi<FlowNode, DiagramFlowEdge>();
  const { theme } = useSettings();
  const session = useLiveSessionState({ editor, diagram, params, simulations: simsProp });
  const {
    getDiagram,
    simulations,
    draft,
    controller,
    state,
    panel,
    setPanel,
    capacityOpen,
    suspendedPanelRef,
    takePanelDraft,
    events,
    trace,
    setTrace,
    inject,
    setInject,
  } = session;

  useLiveDiagramChanges({ session, editor, privateDiagram, prices, planning });

  const spotlight = useTraceSpotlight({ session, camera });
  const { slowRef, spotlightRef, reducedMotion, drawn } = spotlight;

  useLivePanelLayout(session);

  const { setCanvas, setOverlay, rendererKind, loop } = useFrameLoop({
    controller,
    store,
    theme,
    presenting,
    reducedMotion,
    slowRef,
    spotlightRef,
  });

  const tracing = useTraceActions({ session, spotlight, presenting });
  const { sequence, setSequence, startTrace, cardRoom, shownNotice, sendOne } = tracing;

  const { capacityError, setCapacityError, clearCapacityError } = useCapacityError();

  const { rec, dispatchRec, capturing } = useLiveRecordingState();
  const askEdit = useAskEdit({ session, spotlight, presenting, capturing });
  const commands = useLiveCommands({ session, editor, onSaveDiagram, spotlight, setCapacityError, askEdit });
  const { selectSimulation, showSimulation, runDraft, saveSimulation, deleteSimulation, showEvents } = commands;
  // Save follows the document's save callback; the copy offered outside the panel keeps one identity.
  const latestSave = useRef(saveSimulation);
  useLayoutEffect(() => {
    latestSave.current = saveSimulation;
  }, [saveSimulation]);
  const saveFromOutside = useCallback((sim: Simulation) => latestSave.current(sim), []);
  // The open panel's own edit command (SimPanel registers it), and the copy set aside while it's closed.
  const panelEdit = useRef<((id: string, edit: (sim: Simulation) => Simulation) => void) | null>(null);
  const takePanelEdit = useCallback((command: typeof panelEdit.current) => {
    panelEdit.current = command;
  }, []);
  const editPanelCopy = useCallback(
    (id: string, edit: (sim: Simulation) => Simulation) => {
      panelEdit.current?.(id, edit);
      const kept = suspendedPanelRef.current;
      if (kept?.sim?.id === id) suspendedPanelRef.current = { sim: edit(kept.sim) };
    },
    [suspendedPanelRef],
  );

  // Once in, it stays mounted: it holds the take, whose phases come and go.
  const recorderReady = useSyncExternalStore(Recorder.subscribe, () => Recorder.getSnapshot().value === "loaded");
  useEffect(() => Recorder.preload(), []);

  const motion = useTraceSlowMotion({ session, spotlight, store, camera, presenting, capturing });
  const { slow, slowMotionTrace } = motion;
  useLiveSessionBridge({ session, onSession, commands, editor, alwaysOn, slow });
  const watched = useMemo(
    () =>
      editor && !alwaysOn
        ? {
            controller,
            getDiagram: session.getDiagram,
            store,
            camera,
            documentId,
            // Asked as it is now (the Private switch, a local-only example): unknown counts as private.
            isPrivate: () => editor.isPrivate?.() ?? true,
          }
        : null,
    [editor, alwaysOn, controller, session.getDiagram, store, camera, documentId],
  );
  useWatchBridge(watched);
  const slowCard = useSlowTraceCard(slow);
  const recording = useLiveRecording({ session, dispatchRec, store });
  const { openRecord, recordTarget, recordTitle } = recording;

  const capacityInputs = useCapacityInputs({ session, params, locale, editor, askEdit });
  const { showCapacity, planDiagram, capacity, openCapacity, closeCapacity, applyFix } = capacityInputs;

  const fixes = useLiveFixes({
    session,
    commands,
    spotlight,
    capacity: capacityInputs,
    editor,
    camera,
    presenting,
    capturing,
    setCapacityError,
    onSaveDiagram,
    askEdit,
  });
  const {
    addReader,
    runTroubleAction,
    troubleOnScreen,
    troubleDownloadFailed,
    retryTroubleDownload,
    troubleAnnouncement,
    troubleActionHere,
    troubleShown,
    dismissTrouble,
    saveInputs,
  } = fixes;

  const noteSubject = narrationSubject(troubleOnScreen, controller.currentDiagram);
  useEffect(() => {
    camera.dispatch({ type: "narration.subject", id: noteSubject && drawn ? drawn.at([noteSubject])[0] : noteSubject });
  }, [camera, noteSubject, drawn]);
  const { addEntry } = useCapacityEntry({ session, editor, camera, interaction, askEdit });
  const trafficHint = useTrafficHint({ session, editor, presenting, camera, askEdit, drawn });
  const notice = shownNotice ?? trafficHint;

  useLiveContextMenu({
    announce,
    session,
    commands,
    capacity: capacityInputs,
    spotlight,
    tracing,
    motion,
    recording,
    editor,
    store,
    onPanelChange,
  });

  useLiveKeyboard({ session, spotlight, presenting, alwaysOn, onExit, editor, interaction });

  const openNodeDetails = useCallback(
    (id: string) => {
      if (!editor) return;
      editor.select({ nodeIds: [id], edgeIds: [], groupIds: [] });
      activateDock("properties");
      workbenchDock.snap("half");
    },
    [editor],
  );

  const ui = useMemo<LiveUi>(
    () => ({
      openSequence: () => {
        const trace = controller.getState().trace?.current;
        if (trace) setSequence(trace);
      },
      openNodeDetails,
      applyCapacityFix: applyFix,
      prepareFix: preloadEdits,
      addReader,
      controller,
      presenting,
      canEdit: !!editor,
      diagram: getDiagram,
      simulations,
      draft,
      selectSimulation,
      saveSimulation: editor ? saveFromOutside : undefined,
      runDraft: editor ? runDraft : undefined,
      editPanelCopy: editor ? editPanelCopy : undefined,
      openPanel: (sim) => {
        // The live bar passes the active run; restore its working copy unless another run was chosen.
        const kept = suspendedPanelRef.current;
        const restore = kept && (!sim || kept.sim?.id === sim.id);
        suspendedPanelRef.current = null;
        setPanel({ open: true, kind: "sims", sim: restore ? kept.sim : (sim ?? null) });
      },
      panelOpen: panel.open,
      closePanel: () => setPanel({ open: false, kind: "sims", sim: null }),
      capacityOpen,
      openCapacity,
      events,
      showEvents,
      notice,
      exit: alwaysOn ? null : onExit,
      openRecord,
      startTrace,
      slowmo: slow.session,
      action: (id) => {
        if (!editor) return undefined;
        const row = actionRegistry
          .build({ editor, target: "canvas", mode: "live", surface: "palette", selection: editor.getSelection() })
          .find((row) => row.type === "item" && row.id === id);
        return row?.type === "item" ? row : undefined;
      },
    }),
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      applyFix,
      openNodeDetails,
      addReader,
      slow.session,
      controller,
      presenting,
      editor,
      getDiagram,
      simulations,
      draft,
      selectSimulation,
      saveFromOutside,
      runDraft,
      editPanelCopy,
      panel.open,
      capacityOpen,
      openCapacity,
      events,
      showEvents,
      notice,
      onExit,
      openRecord,
      alwaysOn,
      startTrace,
      setSequence,
    ],
  );

  useEffect(() => planningHost.publish(ui), [ui]);

  const view = (
    <LiveContext.Provider value={ui}>
      {!capturing && <RouteLegend routes={controller.currentDiagram.planning?.requestRoutes ?? []} />}
      {showCapacity && !capacityOpen && <CapacityAnalysis panel={false} onClose={closeCapacity} />}
      {loop}
      <ViewportPortal>
        <canvas
          key={`base-${rendererKind}`}
          data-renderer={rendererKind}
          ref={setCanvas}
          className="lv-canvas"
          data-testid="live-canvas"
          aria-hidden
        />
        <canvas
          key={`over-${rendererKind}`}
          ref={setOverlay}
          className="lv-canvas lv-canvas-over"
          data-testid="live-canvas-over"
          aria-hidden
        />
        <NodeBadges state={state} presenting={presenting} capacity={showCapacity ? capacity : null} />
      </ViewportPortal>
      <div
        className={`lv-hud${presenting ? " is-presenting" : ""}${panel.open ? " has-panel" : ""}`}
        data-testid="live-hud"
      >
        {trace && (
          <div className="lv-trace-chip" data-testid="live-trace">
            <LiveIcon name="target" size={13} /> {t("liveView.downstream")}
            <button
              onClick={() => setTrace(null)}
              data-testid="live-trace-clear"
              aria-label={t("liveSession.clearHighlight")}
            >
              <LiveIcon name="close" size={12} />
            </button>
          </div>
        )}
        {/* Mounted empty first, so the cause is heard when it's written; it changes only with the cause. */}
        <span ref={troubleAnnouncement} className="sr-only" role="status" data-testid="trouble-announce" />
        {troubleDownloadFailed && !capturing && !presenting && !panel.open ? (
          <TroubleDownloadError retry={retryTroubleDownload} announced />
        ) : troubleOnScreen ? (
          <TroubleCallout
            trouble={troubleOnScreen}
            onShown={troubleShown}
            floating
            onAction={troubleActionHere(troubleOnScreen) ? runTroubleAction : undefined}
            onDismiss={dismissTrouble}
            disabledHint={
              troubleOnScreen.action.kind === "events" || troubleOnScreen.action.kind === "inputs"
                ? undefined
                : (liveMutationGuard(() => slow.session.active).hint() ??
                  (troubleOnScreen.action.kind === "revive"
                    ? boundaryRestoreHint(controller.currentDiagram, troubleOnScreen.action.node, state.snapshot.faults)
                    : undefined))
            }
          />
        ) : (
          showCapacity &&
          capacity &&
          !capacityOpen && (
            <BottleneckCallout
              view={capacity}
              floating
              onApply={applyFix}
              disabledHint={liveMutationGuard(() => slow.session.active).hint()}
              onOpenPanel={presenting ? undefined : () => openCapacity()}
              onAddConsumer={editor && !presenting ? addReader : undefined}
            />
          )
        )}
        {slowCard && !capturing ? (
          <TraceCard
            sequenceOpen={!!sequence}
            trace={slowCard.trace}
            diagram={controller.currentDiagram}
            now={slowCard.trace.current?.endedAt ?? state.snapshot.time}
            onClose={slow.end}
            onSequence={() => slowCard.trace.current && setSequence(slowCard.trace.current)}
            room={cardRoom}
            slowmo={slowCard.card}
          />
        ) : (
          state.trace &&
          !capturing && (
            <TraceCard
              sequenceOpen={!!sequence}
              trace={state.trace}
              diagram={controller.currentDiagram}
              now={state.snapshot.time}
              onClose={() => {
                slow.end();
                controller.endTrace();
              }}
              onSequence={() => state.trace?.current && setSequence(state.trace.current)}
              onSendOne={sendOne}
              room={cardRoom}
              onSlowMotion={state.trace.current ? slowMotionTrace : undefined}
              waitingText={
                slow.state.status === "armed"
                  ? slow.state.armedAt
                    ? t("liveSession.waitingSlowMotionAt", {
                        name:
                          controller.currentDiagram.nodes.find((n) => n.id === slow.state.armedAt)?.label ??
                          slow.state.armedAt,
                      })
                    : t("liveSession.waitingSlowMotion")
                  : undefined
              }
            />
          )
        )}
        <SlowCaption slow={slow.session} />
        {/* Live's narration waits with live while slow motion plays. */}
        {slow.state.status !== "on" &&
          (state.run?.note || state.run?.done) &&
          (caption && !presenting ? (
            createPortal(<NoteCallout state={state} docked capturing={capturing} subject={noteSubject} />, caption)
          ) : (
            <NoteCallout state={state} capturing={capturing} />
          ))}
        {!state.run &&
          !capturing &&
          slow.state.status !== "on" &&
          Object.values(state.snapshot.nodes).some((n) => n.rollout?.endedAt !== undefined) && (
            <HandReport state={state} caption={presenting ? null : caption} />
          )}
        {events.open && !capturing && <EventLog state={state} />}
        {/* While recording, the indicator (Stop, Esc) stands in for the bar. */}
        {!capturing &&
          (transport ? createPortal(<ControlBar state={state} />, transport) : <ControlBar state={state} />)}
      </div>
      {capacityOpen && (
        <CapacityPanel
          key={state.simulation ? `sim:${state.simulation.id}` : "free"}
          controller={controller}
          disabledHint={liveMutationGuard(() => slow.session.active).hint()}
          diagram={planDiagram}
          base={state.simulation}
          inputs={state.inputs}
          running={state.running}
          scale={state.scale}
          error={capacityError}
          onChange={clearCapacityError}
          view={capacity}
          workload={capacityInputs.workload}
          onClose={closeCapacity}
          editor={presenting ? undefined : editor}
          onApplyFix={applyFix}
          onAddConsumer={editor && !presenting ? addReader : undefined}
          onSave={editor ? saveInputs : undefined}
          onAddEntry={editor && !presenting ? addEntry : undefined}
        />
      )}
      {panel.open && panel.kind === "sims" && editor && (
        <SimPanelFrame>
          <SimPanel
            key={panel.sim?.id ?? "picker"}
            initial={panel.sim}
            onDraftChange={takePanelDraft}
            onEditCommand={takePanelEdit}
            state={state}
            onClose={ui.closePanel}
            onRun={runDraft}
            onSave={saveSimulation}
            onDelete={deleteSimulation}
            onOpen={showSimulation}
          />
        </SimPanelFrame>
      )}
      {inject && <InjectDialog request={inject} onClose={() => setInject(null)} />}
      {sequence && (
        <SequenceDialog
          trace={sequence}
          diagram={controller.currentDiagram}
          theme={theme}
          onClose={() => setSequence(null)}
        />
      )}
      {(recorderReady || rec.phase !== "idle") && (
        <Recorder
          rec={rec}
          dispatch={dispatchRec}
          controller={controller}
          state={state}
          target={recordTarget}
          title={recordTitle}
          presenting={presenting}
          canPresent={!!editor && !alwaysOn}
          slowmo={slow.session}
        />
      )}
    </LiveContext.Provider>
  );
  return local ? <InteractionContext.Provider value={interaction}>{view}</InteractionContext.Provider> : view;
}

/** The scaling policies in the background: for a diagram that scales, and in an editor, where any diagram may next. */
// eslint-disable-next-line react-refresh/only-export-components -- the session's own preparation, never rendered
export const preloadRuns = async ({ editor, diagram, simulations }: LiveViewProps) => {
  if (editor || (diagram && needsScaling(diagram, simulations))) await loadScaling();
};

// eslint-disable-next-line react-refresh/only-export-components -- optional strings share the component download lifecycle
export async function liveWhenReady() {
  await import("../i18n/surfaces").then((m) => m.surfaceCatalogs(["simulation", "liveView"]));
  return LiveSession;
}
