import { applyOps } from "../../ai/ops";
import type { EditorApi } from "../../editor/types";
import { t } from "../../i18n";
import { notify } from "../../interop/ui/toast";
import type { HelpChange } from "../helpPlan";
import { helpTitle } from "../helpWords";

let seq = 0;

/** Try it: makes the change that was played, as one undo step, with a toast that says so and offers Undo. */
export function tryHelp(editor: EditorApi, change: HelpChange): boolean {
  const result = applyOps(
    editor.getDiagram(),
    change.edits.map(({ id, props }) => ({ op: "update", target: id, props })),
  );
  if (!result.ok) {
    console.warn("The change couldn't be made:", result.errors[0]?.error);
    notify(t("checksCard.fixNotApplied"), { kind: "error" });
    return false;
  }
  // Somebody else's view-only room takes nothing: it says so itself.
  if (!editor.applyDiagram(result.diagram, { merge: `check:help:${++seq}` }).hasChanges) return false;
  notify(t("whatHelps.tried", { change: helpTitle(change) }), {
    kind: "success",
    action: { label: t("shortcuts.undo"), run: () => editor.undo(), testId: "check-help-undo", undoes: true },
  });
  return true;
}
