import type { EditorApi } from "../../editor/types";
import { t } from "../../i18n";
import { notify } from "../../interop/ui/toast";
import { diagramDiff } from "../../model/diagramDiff";
import { withChange, type HelpChange } from "../helpPlan";
import { helpTitle } from "../helpWords";

let seq = 0;

/**
 * Try it: makes the change that was played, and only that, as one undo step, with a toast that says so and offers Undo.
 * False when nothing was changed.
 */
export function tryHelp(editor: EditorApi, change: HelpChange): boolean {
  const before = editor.getDiagram();
  try {
    if (!editor.applyDiagram(withChange(before, change), { merge: `check:help:${++seq}` }).hasChanges) return false;
  } catch (error) {
    console.warn("The change couldn't be made:", error);
    notify(t("checksCard.fixNotApplied"), { kind: "error" });
    return false;
  }
  // A room can take it back at once: it's full, or this person may only view it. Then there's nothing to undo either.
  if (!diagramDiff(before, editor.getDiagram()).hasChanges) {
    notify(t("whatHelps.refused"), { kind: "error" });
    return false;
  }
  notify(t("whatHelps.tried", { change: helpTitle(change) }), {
    kind: "success",
    action: { label: t("shortcuts.undo"), run: () => editor.undo(), testId: "check-help-undo", undoes: true },
  });
  return true;
}
