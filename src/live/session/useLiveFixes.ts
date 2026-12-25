import { boundaryOutage, nodeOutage } from "../../model/faultRuntime";
import { t, useLocale } from "../../i18n";
import { effectiveCallerPolicy } from "../../editor/callerPolicy";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { loadFailed, loadOnce } from "../../lib/lazyLoad";
import { capacitySaveCandidate, capacitySaveError } from "../capacityPersistence";
import type { Trouble, TroubleAction } from "../observedTrouble";
import { troubleLeads } from "../troubleLeads";
import { useObservedTrouble } from "../useObservedTrouble";

import type { Dispatch, SetStateAction } from "react";
import type { CameraController } from "../../canvas/camera";
import type { SessionProps } from "../LiveSession";
import type { CapacityInputs } from "./useCapacityInputs";
import type { LiveCommands } from "./useLiveCommands";
import type { LiveSessionState } from "./useLiveSessionState";
import type { TraceSpotlight } from "./useTraceSpotlight";
import { useInteraction } from "../../canvas/interaction";
import type { ApplyThreadFix } from "../threadFixes";
export { useLiveDiagramChanges } from "./useLiveDiagramChanges";

/** What adds a consumer or a dead-letter queue downloads when someone first asks for one. */
const adding = loadOnce(() => import("../addConsumer"));
type Adding = (m: typeof import("../addConsumer")) => void;
/** What the download is for: the last press only, so pressing twice adds one. */
let wanted: Adding | undefined;
function withAdding(add: Adding): void {
  const loading = wanted;
  wanted = add;
  if (loading) return;
  const take = () => {
    const last = wanted;
    wanted = undefined;
    return last;
  };
  adding().then(
    (m) => take()?.(m),
    () => {
      const last = take();
      if (last) loadFailed(() => withAdding(last), undefined, true);
    },
  );
}

export function useLiveFixes({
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
}: Pick<SessionProps, "editor" | "presenting" | "onSaveDiagram"> & {
  session: LiveSessionState;
  commands: LiveCommands;
  spotlight: TraceSpotlight;
  capacity: CapacityInputs;
  camera: CameraController;
  capturing: boolean;
  setCapacityError: Dispatch<SetStateAction<string | null>>;
}) {
  const locale = useLocale();
  const { controller, sync, capacityOpen, flash } = session;
  const { slowRef } = spotlight;
  const { showEvents, saveSimulation } = commands;
  const { showCapacity, capacity, openCapacity } = capacityInputs;
  const interaction = useInteraction();
  /** A node added one gap downstream may land past the view's edge: bring it in, clear of an open panel (as addEntry). */
  const revealAdded = useCallback(
    () => camera.dispatch({ type: "live.added", panel: capacityOpen }),
    [camera, capacityOpen],
  );

  /** Off once Live is left: a download that ends after that, or its Retry, adds nothing. */
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  /** "Nobody reads X" › Add a consumer: a service reading it, one undoable edit (the run restarts with it). */
  const addReader = useCallback(
    (brokerId: string) => {
      withAdding((m) => {
        if (slowRef.current?.session.active || !editor || !here.current) return;
        // Rendered now, as in the click before the download: the toast's Undo names the newest rendered step.
        if (!flushSync(() => m.addConsumer(editor, brokerId))) return;
        m.sayConsumerAdded(editor, brokerId);
        revealAdded();
      });
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, revealAdded],
  );

  // ---------------------------------------------------------------- what playback shows going wrong

  // The run's trouble the plan can't see (a node down, messages lost, a lag that keeps rising), for the callout.
  const {
    trouble: observed,
    explain,
    dismiss: dismissTrouble,
    shown: troubleShown,
    failed: troubleDownloadFailed,
    retry: retryTroubleDownload,
  } = useObservedTrouble(controller);
  const [dismissedFault, setDismissedFault] = useState<string | null>(null);
  const trouble = explain?.(observed, capacity, controller.currentDiagram, session.state);
  const runTroubleAction = useCallback(
    (action: TroubleAction, label: string, applyFix?: ApplyThreadFix) => {
      if (slowRef.current?.session.active && action.kind !== "events" && action.kind !== "inputs") return;
      if (action.kind === "restore-boundary")
        controller.setFault({ kind: "boundary", boundary: action.boundary, down: false });
      else if (action.kind === "clear-fault") {
        const { node } = action;
        if (action.version) controller.setFault({ kind: "deploy", node, strategy: "undo" });
        else {
          controller.setFault({ kind: "slow", node, factor: 1 });
          controller.setFault({ kind: "fail", node, rate: 0 });
        }
      } else if (action.kind === "revive") {
        const faults = controller.snapshot().faults;
        if (boundaryOutage(controller.currentDiagram, action.node, faults)) return;
        if (nodeOutage(faults, action.node)) controller.setFault({ kind: "node", node: action.node, down: false });
        else controller.setNodeStatus(action.node, "up");
      } else if (action.kind === "add-consumer") addReader(action.node);
      else if (action.kind === "add-dlq") {
        withAdding((m) => {
          if (editor && here.current && flushSync(() => m.addDeadLetterQueue(editor, action.node))) {
            flash(t("liveSession.addedDeadLetter"));
            revealAdded();
          }
        });
      } else if (
        action.kind === "free-thread" ||
        action.kind === "add-timeout" ||
        action.kind === "scale-threads" ||
        action.kind === "cache" ||
        action.kind === "resilience"
      ) {
        // The callout's chunk brought the code its button runs (src/live/threadFixes.ts).
        if (editor && applyFix) applyFix({ editor, controller, interaction }, action, label);
      } else if (action.kind === "events") showEvents(action.node);
      else openCapacity();
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, addReader, editor, flash, showEvents, openCapacity, revealAdded, interaction],
  );
  // Only while editing in live view (never presenting, recording, embedded or in the Lab, heat map or not). With the
  // heat map on, a callout is already there: trouble leads it, unless the plan diagnoses the same lag (troubleLeads).
  const troubleOnScreen =
    trouble &&
    editor &&
    !presenting &&
    !capturing &&
    !capacityOpen &&
    (observed || trouble.key !== dismissedFault) &&
    // A narrated outage (a zone or a dependency) lets its note speak first.
    !(
      session.state.run?.note &&
      (trouble.action.kind === "restore-boundary" ||
        (trouble.kind === "down" && nodeOutage(session.state.snapshot.faults, trouble.node)))
    ) &&
    (!showCapacity || trouble.action.kind === "clear-fault" || troubleLeads(trouble, capacity))
      ? trouble
      : undefined;
  const troubleAnnouncement = useRef<HTMLSpanElement>(null);
  // A failed detection download is said here too: its notice mounts already worded, which a status may not announce.
  const announcement = troubleDownloadFailed ? t("resilience.troubleUnavailable") : (troubleOnScreen?.announce ?? "");
  const cause = troubleDownloadFailed ? "download" : (troubleOnScreen?.key ?? "");
  const said = useRef({ cause: "", locale });
  const announceTrouble = useEffectEvent((words: string) => {
    const translated = said.current.cause === cause && said.current.locale !== locale;
    said.current = { cause, locale };
    // The same trouble in another language is no news: the region keeps what it said.
    if (!translated && troubleAnnouncement.current) troubleAnnouncement.current.textContent = words;
  });
  // Even a run that starts with trouble mounts an empty region before its announcement changes.
  useEffect(() => announceTrouble(announcement), [announcement]);
  // Editing the diagram (a consumer, a dead-letter queue) needs the editor; reviving and reading don't.
  const troubleActionHere = (t: Trouble) =>
    !presenting &&
    ((t.action.kind !== "free-thread" && t.action.kind !== "add-timeout" && t.action.kind !== "resilience") ||
      !!(editor && effectiveCallerPolicy(editor, t.action.edge)?.editable)) &&
    (editor ||
      (t.action.kind !== "add-consumer" &&
        t.action.kind !== "add-dlq" &&
        t.action.kind !== "free-thread" &&
        t.action.kind !== "scale-threads" &&
        t.action.kind !== "cache" &&
        t.action.kind !== "resilience" &&
        t.action.kind !== "add-timeout"));

  /** "Save to simulation" (or "Save to diagram" in free play): one undoable edit, then the inputs reset. */
  const saveNow = useCallback(() => {
    if (slowRef.current?.session.active) return;
    if (!editor) return;
    const st = controller.getState();
    const candidate = capacitySaveCandidate(editor.getDiagram(), st.simulation, st.inputs);
    const error = capacitySaveError(candidate.diagram);
    setCapacityError(error);
    if (error) return;
    controller.flush();
    if (candidate.saved) {
      if (saveSimulation(candidate.saved)) controller.commitInputs(candidate.saved, candidate.diagram);
      return;
    }
    const merge = "capacity:save:" + Date.now();
    for (const [id, props] of Object.entries(candidate.patches)) editor.setNodeProps(id, props, { merge });
    onSaveDiagram?.(candidate.diagram);
    controller.commitInputs(null, candidate.diagram);
    flash(t("liveSession.savedRates"));
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, editor, saveSimulation, flash, onSaveDiagram]);
  const saveInputs = useCallback(() => sync.save(saveNow), [sync, saveNow]);

  return {
    addReader,
    runTroubleAction,
    troubleOnScreen,
    troubleDownloadFailed,
    retryTroubleDownload,
    troubleAnnouncement,
    troubleActionHere,
    troubleShown,
    dismissTrouble: () => {
      if (observed) dismissTrouble();
      else if (trouble) setDismissedFault(trouble.key);
    },
    saveInputs,
  };
}
