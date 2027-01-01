import { useStoreApi } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import type { useLocale } from "../../i18n";
import type { NodeStatus } from "../../sim/types";
import { inChallenge } from "../../challenges/route";
import { freePlaySimulation } from "../playbackInputs";
import type { CapacityFix } from "../capacityModel";
import { useCapacityAnalysis } from "../lazyCapacityAnalysis";
import { capacityOverlay, useCapacityOverlay } from "../capacityOverlay";
import type { AskEdit } from "./edits";

import type { CameraController } from "../../canvas/camera";
import type { InteractionController } from "../../canvas/interaction";
import type { SessionProps } from "../LiveSession";
import type { LiveSessionState } from "./useLiveSessionState";

export function useCapacityError() {
  const [capacityError, setCapacityError] = useState<string | null>(null);
  const clearCapacityError = useCallback(() => setCapacityError(null), []);

  return { capacityError, setCapacityError, clearCapacityError };
}

export function useCapacityInputs({
  session,
  params,
  locale,
  editor,
  askEdit,
}: Pick<SessionProps, "params" | "editor"> & {
  session: LiveSessionState;
  locale: ReturnType<typeof useLocale>;
  askEdit: AskEdit;
}) {
  const { controller, state, capacityOpen, setPanel } = session;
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
      askEdit(
        {
          id: `fix:${fix.changes.map((c) => `${c.nodeId} ${c.key}`).join()}`,
          components: fix.changes.map((c) => c.nodeId),
          // It was worked out from these. The document's own values too: the run hears of an edit to them later.
          state: () => {
            const { nodes, simulations } = session.getDiagram();
            const { inputs, simulation } = controller.getState();
            const setup = simulations?.find((s) => s.id === simulation?.id)?.setup?.props;
            return [
              inputs,
              fix.changes.map(({ nodeId, key }) => [
                controller.effectiveProps(nodeId)[key],
                nodes.find((n) => n.id === nodeId)?.props?.[key],
                setup?.[nodeId]?.[key],
              ]),
            ];
          },
        },
        (m) => m.applyCapacityFix(session, editor, fix),
      );
    },
    // Session-owned refs and setters are stable; preserve the original dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [askEdit, controller, editor, session.flash, session.getDiagram],
  );

  return { showCapacity, planDiagram, workload, capacity, openCapacity, closeCapacity, applyFix };
}

export function useCapacityEntry({
  editor,
  store,
  session,
  camera,
  interaction,
  askEdit,
}: Pick<SessionProps, "editor"> & {
  store: ReturnType<typeof useStoreApi<FlowNode, DiagramFlowEdge>>;
  session: LiveSessionState;
  camera: CameraController;
  interaction: Pick<InteractionController, "dispatch">;
  askEdit: AskEdit;
}) {
  const { flash } = session;
  /**
   * "Traffic into X" when nothing sends traffic yet: an upstream source one gap before the node,
   * connected to it (one undoable edit), then the cursor in its rate field.
   */
  const addEntry = useCallback(
    (targetId: string) =>
      askEdit({ id: `entry:${targetId}`, components: [targetId] }, (m) => {
        if (editor) m.addEntry({ editor, store, flash, camera, interaction }, targetId);
      }),
    [askEdit, editor, store, flash, camera, interaction],
  );

  return { addEntry };
}

export type CapacityInputs = ReturnType<typeof useCapacityInputs>;
