import type { CameraController } from "../canvas/camera";
import type { InteractionController } from "../canvas/interaction";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import type { DiagramFile, Simulation } from "../model/types";
import { capacitySaveCandidate } from "./inputEdits";
import { capacitySaveError } from "./capacityPersistence";
import type { LiveSessionState } from "./session/useLiveSessionState";
import { addSource } from "./trafficOffers";

// What the live view's buttons change in the diagram, or start in it. It downloads when they're on offer (session/edits.ts).

export { addConsumer, addDeadLetterQueue, sayConsumerAdded } from "./addConsumer";
export { applyCapacityFix } from "./capacityFix";
export { createStormSimulation } from "./stormSimulation";
export { sendTraffic } from "./trafficOffers";

/**
 * "Traffic into X" when nothing sends traffic yet: an upstream source one gap before the node, connected to it (one
 * undoable edit), then the cursor in its rate field.
 */
export function addEntry(
  {
    editor,
    flash,
    camera,
    interaction,
  }: {
    editor: EditorApi;
    flash: LiveSessionState["flash"];
    camera: CameraController;
    interaction: Pick<InteractionController, "dispatch">;
  },
  targetId: string,
): void {
  editor.asOne(() => {
    const target = editor.getNode(targetId);
    const id = target && addSource(editor, targetId);
    // Refused: the editor said why. Nothing to point at.
    if (!id) return;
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
