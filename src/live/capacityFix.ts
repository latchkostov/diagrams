import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import type { CapacityFix } from "./capacityModel";
import { inputsWithoutFix, withFix } from "./playbackInputs";
import type { LiveSessionState } from "./session/useLiveSessionState";

// The one live edit an exported file has too, where it changes the run alone (src/export/viewer/liveEdits.ts).

/** Apply a bottleneck fix as one undoable edit: to the saved simulation, or the diagram in free play. */
export function applyCapacityFix(
  { controller, draftRef, setDraft, flash }: Pick<LiveSessionState, "controller" | "draftRef" | "setDraft" | "flash">,
  editor: EditorApi | undefined,
  fix: CapacityFix,
): void {
  const st = controller.getState();
  const base = st.simulation;
  const inputs = inputsWithoutFix(st.inputs, fix);
  // As the editor has it now: another fix may have changed it just before.
  const simulations = editor?.getDiagram().simulations ?? [];
  const saved = base && simulations.find((x) => x.id === base.id);
  if (editor && base && saved && draftRef.current?.id !== base.id) {
    const next = withFix(saved, fix);
    editor.updateMeta({ simulations: simulations.map((x) => (x.id === next.id ? next : x)) });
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
