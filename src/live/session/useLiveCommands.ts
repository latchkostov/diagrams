import { t } from "../../i18n";
import { useStoreApi } from "@xyflow/react";
import { useCallback, useReducer, useRef } from "react";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import { notify } from "../../interop/ui/toast";
import type { Simulation } from "../../model/types";
import { capacitySaveError } from "../capacityPersistence";
import { initialRecordState, isCapturing, recordReducer } from "../record/recordState";
import type { AskEdit } from "./edits";
import type { Chosen } from "./liveSync";
import type { LiveSessionState } from "./useLiveSessionState";
import type { TraceSpotlight } from "./useTraceSpotlight";

import type { Dispatch, SetStateAction } from "react";
import type { SessionProps } from "../LiveSession";
export function useLiveCommands({
  session,
  editor,
  onSaveDiagram,
  spotlight,
  setCapacityError,
  askEdit,
}: Pick<SessionProps, "editor" | "onSaveDiagram"> & {
  session: LiveSessionState;
  spotlight: TraceSpotlight;
  setCapacityError: Dispatch<SetStateAction<string | null>>;
  askEdit: AskEdit;
}) {
  const { slowRef } = spotlight;
  const { getDiagram, simsRef, draftRef, setDraft, controller, sync, setTrace, setPanel, setEvents, flash } = session;
  /** Runs a simulation (null: free play) once it can: until then, and if it's refused, the session stays as it is. */
  const choose = useCallback(
    (sim: Chosen, then: (sim: Simulation | null) => void) => {
      if (slowRef.current?.session.active) return;
      sync.choose(sim, (chosen) => {
        if (slowRef.current?.session.active || controller.selectSimulation(chosen) === "rejected") return;
        setTrace(null);
        setCapacityError(null);
        then(chosen);
      });
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, sync],
  );

  /** The last draft asked for: `listed` if the document has one of its id, `saved` if that's the one to run. */
  const asked = useRef<{ id: string; listed: boolean; saved: boolean }>(undefined);
  const runDraft = useCallback(
    (sim: Simulation) => {
      const find = () => simsRef.current.find((s) => s.id === sim.id);
      const listed = find();
      const saved = JSON.stringify(listed) === JSON.stringify(sim);
      const ask = (asked.current = { id: sim.id, listed: !!listed, saved });
      choose(
        // The saved one, as it is by then; or this copy of it, unless it's deleted meanwhile.
        () => (ask.saved || (ask.listed && !find()) ? find() : sim),
        (chosen) => {
          const draft = chosen === find() ? null : chosen;
          setDraft(draft);
          draftRef.current = draft;
          controller.setTraffic(false);
          controller.setPlaying(true);
        },
      );
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller],
  );

  const selectSimulation = useCallback(
    (id: string | null, draft?: Simulation) => {
      if (draft) return runDraft(draft);
      const find = () => (draftRef.current?.id === id ? draftRef.current : simsRef.current.find((s) => s.id === id));
      choose(id !== null && find() ? find : () => null, (sim) => {
        if (sim) controller.setTraffic(false);
        controller.setPlaying(true);
      });
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, runDraft],
  );

  /**
   * A saved simulation (or the draft) opened for editing becomes the one that runs, so the live
   * bar's picker and the canvas show what's being edited instead of free play. Play / pause stays.
   */
  const showSimulation = useCallback(
    (sim: Simulation) => {
      const find = () =>
        simsRef.current.find((s) => s.id === sim.id) ??
        (draftRef.current?.id === sim.id ? draftRef.current : undefined);
      // The one that runs already: nothing to do, but another that waited is no longer wanted.
      const runs = controller.getState().simulation?.id === sim.id;
      if (runs || find())
        choose(
          () => (runs ? undefined : find()),
          () => controller.setTraffic(false),
        );
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller],
  );

  const saveSimulation = useCallback(
    (sim: Simulation) => {
      if (!editor) return;
      const list = [...(editor.getDiagram().simulations ?? [])];
      const i = list.findIndex((s) => s.id === sim.id);
      if (i >= 0) list[i] = sim;
      else list.push(sim);
      const error = capacitySaveError({ ...editor.getDiagram(), simulations: list });
      if (error) {
        setCapacityError(error);
        notify(error, { kind: "error" });
        return false;
      }
      setCapacityError(null);
      editor.updateMeta({ simulations: list });
      // A run that waited can start before this is on screen: it finds it here.
      simsRef.current = list;
      if (asked.current?.id === sim.id) asked.current.listed = asked.current.saved = true;
      onSaveDiagram?.({ ...editor.getDiagram(), simulations: list });
      if (draftRef.current?.id === sim.id) {
        setDraft(null);
        draftRef.current = null;
      }
      flash(t("liveSession.savedSimulation", { name: sim.title }));
      return true;
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, flash, onSaveDiagram],
  );

  const deleteSimulation = useCallback(
    (id: string) => {
      if (!editor) return;
      editor.updateMeta({ simulations: (editor.getDiagram().simulations ?? []).filter((s) => s.id !== id) });
      if (draftRef.current?.id === id) setDraft(null);
      if (controller.getState().simulation?.id === id) controller.selectSimulation(null);
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, controller],
  );

  const startStorm = useCallback(
    (nodeId: string) => {
      askEdit({ id: "storm", components: [nodeId] }, (m) => {
        const sim = m.createStormSimulation(getDiagram(), nodeId);
        setPanel({ open: true, kind: "sims", sim });
        runDraft(sim);
      });
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [askEdit, getDiagram, runDraft],
  );

  // Session-owned refs and setters are stable; preserve the original dependencies.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const showEvents = useCallback((nodeId: string | null, open = true) => setEvents({ open, nodeId }), []);

  return { selectSimulation, showSimulation, runDraft, saveSimulation, deleteSimulation, startStorm, showEvents };
}

export function useLiveRecordingState() {
  // ---------------------------------------------------------------- record video

  const [rec, dispatchRec] = useReducer(recordReducer, initialRecordState);
  const capturing = isCapturing(rec.phase);

  return { rec, dispatchRec, capturing };
}

export function useLiveRecording({
  session,
  dispatchRec,
  store,
}: {
  session: LiveSessionState;
  dispatchRec: ReturnType<typeof useLiveRecordingState>["dispatchRec"];
  store: ReturnType<typeof useStoreApi<FlowNode, DiagramFlowEdge>>;
}) {
  const { setPanel, setEvents, getDiagram } = session;
  /** Opens "Record video" (the panels and the event log close: they'd be in the video). */
  const openRecord = useCallback(() => {
    setPanel((p) => (p.open ? { ...p, open: false } : p));
    setEvents((e) => (e.open ? { ...e, open: false } : e));
    dispatchRec({ type: "open" });
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The video is framed to the canvas area: the diagram, its title card and the live overlays. */
  const recordTarget = useCallback(() => {
    const root = store.getState().domNode;
    return root?.closest(".app") ?? root?.closest(".canvas-view") ?? root ?? null;
  }, [store]);
  const recordTitle = useCallback(() => getDiagram().title, [getDiagram]);

  return { openRecord, recordTarget, recordTitle };
}

export type LiveCommands = ReturnType<typeof useLiveCommands>;
export type LiveRecording = ReturnType<typeof useLiveRecording>;
