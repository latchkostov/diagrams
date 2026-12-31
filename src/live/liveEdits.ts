import type { useStoreApi } from "@xyflow/react";
import type { CameraController } from "../canvas/camera";
import type { InteractionController } from "../canvas/interaction";
import { placeNextTo } from "../canvas/placement";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import type { DiagramFile, Simulation } from "../model/types";
import { stencilRole } from "../stencils/roles";
import type { CapacityFix } from "./capacityModel";
import { capacitySaveCandidate, capacitySaveError } from "./capacityPersistence";
import { inputsWithoutFix, withFix } from "./playbackInputs";
import type { LiveSessionState } from "./session/useLiveSessionState";

// What the live view's buttons change in the diagram, or start in it. It downloads when they're on offer (session/edits.ts).

export { addConsumer, addDeadLetterQueue, sayConsumerAdded } from "./addConsumer";
export { createStormSimulation } from "./stormSimulation";

/** "Traffic into X": the first of these that starts traffic in the simulation (a source). */
const ENTRY_STENCILS = ["client.user", "client.browser", "generic.webhook"];

/** Apply a bottleneck fix as one undoable edit: to the saved simulation, or the diagram in free play. */
export function applyCapacityFix(
  {
    controller,
    simsRef,
    draftRef,
    setDraft,
    flash,
  }: Pick<LiveSessionState, "controller" | "simsRef" | "draftRef" | "setDraft" | "flash">,
  editor: EditorApi | undefined,
  fix: CapacityFix,
): void {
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
        return own.length ? { ...n, props: { ...n.props, ...Object.fromEntries(own.map((c) => [c.key, c.to])) } } : n;
      }),
    });
  } else {
    const props = structuredClone(inputs.props);
    for (const c of fix.changes) props[c.nodeId] = { ...props[c.nodeId], [c.key]: c.to };
    controller.setInputs({ ...inputs, props });
  }
  if (editor) flash(t("liveSession.appliedLiveFix", { name: fix.label }));
}

/**
 * "Traffic into X" when nothing sends traffic yet: an upstream source one gap before the node, connected to it (one
 * undoable edit), then the cursor in its rate field.
 */
export function addEntry(
  {
    editor,
    store,
    flash,
    camera,
    interaction,
  }: {
    editor: EditorApi;
    store: ReturnType<typeof useStoreApi<FlowNode, DiagramFlowEdge>>;
    flash: LiveSessionState["flash"];
    camera: CameraController;
    interaction: Pick<InteractionController, "dispatch">;
  },
  targetId: string,
): void {
  editor.asOne(() => {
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
  });
}

/** "Save to simulation" (or "Save to diagram" in free play): one undoable edit, then the inputs reset. */
export function saveInputs({
  controller,
  flash,
  editor,
  saveSimulation,
  onSaveDiagram,
  setCapacityError,
}: Pick<LiveSessionState, "controller" | "flash"> & {
  editor: EditorApi;
  saveSimulation(sim: Simulation): boolean | undefined;
  onSaveDiagram?(diagram: DiagramFile): void;
  setCapacityError(error: string | null): void;
}): void {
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
}
