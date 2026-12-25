import { useStoreApi } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { placeNextTo } from "../../canvas/placement";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import { t, useLocale } from "../../i18n";
import type { NodeStatus } from "../../sim/types";
import { inChallenge } from "../../challenges/route";
import { stencilRole } from "../../stencils/roles";
import { freePlaySimulation, inputsWithoutFix, withFix } from "../playbackInputs";
import type { CapacityFix } from "../capacityModel";
import { useCapacityAnalysis } from "../lazyCapacityAnalysis";
import { capacityOverlay, useCapacityOverlay } from "../capacityOverlay";

import type { CameraController } from "../../canvas/camera";
import type { InteractionController } from "../../canvas/interaction";
import type { SessionProps } from "../LiveSession";
import type { LiveSessionState } from "./useLiveSessionState";
import type { TraceSpotlight } from "./useTraceSpotlight";
/** "Traffic into X": the first of these that starts traffic in the simulation (a source). */
const ENTRY_STENCILS = ["client.user", "client.browser", "generic.webhook"];

export function useCapacityError() {
  const [capacityError, setCapacityError] = useState<string | null>(null);
  const clearCapacityError = useCallback(() => setCapacityError(null), []);

  return { capacityError, setCapacityError, clearCapacityError };
}

export function useCapacityInputs({
  session,
  params,
  locale,
  spotlight,
  editor,
}: Pick<SessionProps, "params" | "editor"> & {
  session: LiveSessionState;
  locale: ReturnType<typeof useLocale>;
  spotlight: TraceSpotlight;
}) {
  const { controller, state, capacityOpen, setPanel, simsRef, draftRef, setDraft, flash } = session;
  const { slowRef } = spotlight;
  // ---------------------------------------------------------------- inputs & capacity

  const [forcedOverlay] = useState(params.capacity);
  const overlayPref = useCapacityOverlay();
  const showCapacity = forcedOverlay ?? overlayPref;
  const planDiagram = controller.currentDiagram;
  const freePlan = useMemo(() => freePlaySimulation(planDiagram, state.inputs), [planDiagram, state.inputs]);
  const plan = state.running ?? freePlan;
  // The run's outages (timeline chaos, Kill, Pause) as a stable key: the callout says "down", not "Healthy".
  const outageKey = JSON.stringify(
    Object.entries(state.snapshot.nodes)
      .filter(([, n]) => n.status !== "up")
      .map(([id, n]) => [id, n.status])
      .sort(),
  );
  const runStatus = useMemo(() => {
    const status: Record<string, NodeStatus> = Object.fromEntries(planDiagram.nodes.map((n) => [n.id, "up"]));
    for (const [id, st] of JSON.parse(outageKey) as [string, NodeStatus][]) status[id] = st;
    return status;
  }, [outageKey, planDiagram]);
  const fleetKey = JSON.stringify(
    Object.entries(state.snapshot.nodes).flatMap(([id, n]) => (n.fleet ? [[id, n.fleet.ready]] : [])),
  );
  const readyReplicas = useMemo(() => Object.fromEntries(JSON.parse(fleetKey) as [string, number][]), [fleetKey]);
  // Recomputed only when the plan or an outage changes (sliders, saves, edits, chaos), never per frame.
  const workload = useMemo(
    () => [planDiagram, plan, runStatus, readyReplicas] as const,
    [planDiagram, plan, runStatus, readyReplicas],
  );
  const analysis = useCapacityAnalysis(showCapacity || capacityOpen, workload, locale);
  const capacity = useMemo(
    () => (analysis && inChallenge() ? { ...analysis, fix: null, addConsumer: undefined } : analysis),
    [analysis],
  );

  // The panel shows the heat map for this session only; leaving live view restores the preference.
  useEffect(() => () => capacityOverlay.endSession(), []);
  const openCapacity = useCallback((open = true) => {
    if (open) capacityOverlay.showForSession();
    setPanel((p) => (open ? { open: true, kind: "capacity", sim: null } : { ...p, open: false }));
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const closeCapacity = useCallback(() => openCapacity(false), [openCapacity]);

  /** Apply a bottleneck fix as one undoable edit: to the saved simulation, or the diagram in free play. */
  const applyFix = useCallback(
    (fix: CapacityFix) => {
      if (slowRef.current?.session.active) return;
      const st = controller.getState();
      const base = st.simulation;
      const inputs = inputsWithoutFix(st.inputs, fix);
      const saved = base && simsRef.current.find((x) => x.id === base.id);
      if (editor && base && saved && draftRef.current?.id !== base.id) {
        const next = withFix(saved, fix);
        editor.updateMeta({
          simulations: (editor.getDiagram().simulations ?? []).map((x) => (x.id === next.id ? next : x)),
        });
        controller.setInputs(inputs);
        controller.editBase(next);
      } else if (base) {
        // An unsaved draft (or the Lab): the fix joins it, to be saved with it.
        const next = withFix(base, fix);
        if (draftRef.current?.id === base.id) {
          setDraft(next);
          draftRef.current = next;
        }
        controller.setInputs(inputs);
        controller.setBase(next);
      } else if (editor) {
        const merge = "capacity:fix:" + Date.now();
        for (const c of fix.changes) editor.setNodeProps(c.nodeId, { [c.key]: c.to }, { merge });
        const d = controller.currentDiagram;
        controller.setInputs(inputs);
        controller.updateDiagram({
          ...d,
          nodes: d.nodes.map((n) => {
            const own = fix.changes.filter((c) => c.nodeId === n.id);
            return own.length
              ? { ...n, props: { ...n.props, ...Object.fromEntries(own.map((c) => [c.key, c.to])) } }
              : n;
          }),
        });
      } else {
        const props = structuredClone(inputs.props);
        for (const c of fix.changes) props[c.nodeId] = { ...props[c.nodeId], [c.key]: c.to };
        controller.setInputs({ ...inputs, props });
      }
      if (editor) flash(t("liveSession.appliedLiveFix", { name: fix.label }));
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, editor, flash],
  );

  return { showCapacity, planDiagram, workload, capacity, openCapacity, closeCapacity, applyFix };
}

export function useCapacityEntry({
  editor,
  store,
  session,
  camera,
  interaction,
}: Pick<SessionProps, "editor"> & {
  store: ReturnType<typeof useStoreApi<FlowNode, DiagramFlowEdge>>;
  session: LiveSessionState;
  camera: CameraController;
  interaction: Pick<InteractionController, "dispatch">;
}) {
  const { flash } = session;
  /**
   * "Traffic into X" when nothing sends traffic yet: an upstream source one gap before the node,
   * connected to it (one undoable edit), then the cursor in its rate field.
   */
  const addEntry = useCallback(
    (targetId: string) =>
      editor?.asOne(() => {
        const target = editor.getNode(targetId);
        if (!target) return;
        // The palette's collision-aware placement, upstream: never on top of a node already there.
        const boxes = [...store.getState().nodeLookup.values()]
          .filter((n) => n.type === "diagram" && !n.hidden)
          .map((n) => ({
            id: n.id,
            x: n.internals.positionAbsolute.x,
            y: n.internals.positionAbsolute.y,
            width: n.measured.width ?? 220,
            height: n.measured.height ?? 72,
          }));
        const from = boxes.find((b) => b.id === targetId) ?? { x: target.x, y: target.y, width: 220, height: 72 };
        const direction = editor.getDiagram().direction === "TB" ? "TB" : "LR";
        const at = placeNextTo(from, { width: from.width, height: from.height }, boxes, direction, "upstream");
        // Same tick: the history debounce records the node, its label and its edge as one undo step.
        const stencil = ENTRY_STENCILS.find((x) => stencilRole(x) === "source") ?? ENTRY_STENCILS[0];
        const id = editor.addNode(stencil, at);
        // Refused: the editor said why. Nothing to name, connect or point at.
        if (!id) return;
        editor.updateNode(id, { label: t("liveSession.incomingTraffic"), sublabel: undefined });
        editor.connect(id, targetId);
        flash(t("liveSession.addedEntry", { name: target.label || target.id }));
        // Bring the new node into view beside the panel, once it's measured.
        camera.dispatch({ type: "live.added", panel: true });
        // The panel lists it once the session picks up the edit; then the rate field takes the cursor (row L4).
        interaction.dispatch({ type: "panel.field", panel: "capacity-panel", field: `capacity-rate-${id}` });
      }),
    [editor, store, flash, camera, interaction],
  );

  return { addEntry };
}

export type CapacityInputs = ReturnType<typeof useCapacityInputs>;
