import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import { collapsedIds, withCollapsed } from "../model/collapsed";
import type { DiagramFile } from "../model/types";
import { diagramDiff } from "../model/diagramDiff";
import { paletteHost } from "../palette/host";
import { changedBy } from "./recorder";

let sequence = 0;

/**
 * What a version of a diagram doesn't hold stays as it is now: review comments (a conversation about it) and which
 * boundaries are collapsed (a way of looking at it).
 */
export function asRestored(now: DiagramFile, version: DiagramFile): DiagramFile {
  const { comments: _then, ...rest } = version as DiagramFile & { comments?: unknown };
  const comments = (now as { comments?: unknown }).comments;
  const kept = comments === undefined ? rest : ({ ...rest, comments } as DiagramFile);
  return withCollapsed(kept, collapsedIds(now));
}

/**
 * Puts a version on the open canvas as one undoable edit. What it replaces is kept as a version of its own (the save
 * that follows does that). Refused in a room where this person may only view, or that has no room for it.
 */
export function restoreVersion(version: DiagramFile): "restored" | "same" | "refused" {
  const canvas = paletteHost.get().canvas;
  if (!canvas) return "refused";
  const before = canvas.editor.getDiagram();
  const diff = canvas.editor.applyDiagram(asRestored(before, version), { merge: `restore:${++sequence}` });
  if (!diff.hasChanges) return "same";
  const after = canvas.editor.getDiagram();
  if (!diagramDiff(before, after).hasChanges) return "refused";
  changedBy("restore", canvas.documentId, before, after);
  return "restored";
}

/** Once the dialog has closed, so that Undo is on the page, where the change is. */
export function sayRestored(version: string): void {
  requestAnimationFrame(() =>
    notify(t("versions.restored", { version }), {
      kind: "success",
      action: {
        get label() {
          return t("versions.undo");
        },
        run: () => paletteHost.get().canvas?.editor.undo(),
        undoes: true,
        testId: "versions-restore-undo",
      },
    }),
  );
}
