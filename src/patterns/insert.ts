import { annotationTitle } from "../canvas/annotations";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { surfaceCatalogs } from "../i18n/surfaces";
import { notify } from "../interop/ui/toast";
import { revisionAtLeast } from "../model/revisions";
import { PATTERNS, type PatternId, type PatternShape } from "./catalog";
import { patternTitle } from "./metadata";
import { placePattern, type PatternTarget } from "./place";

export const isPattern = (id: string): id is PatternId => Object.hasOwn(PATTERNS, id);

/** What a click in the drawer or Enter in Ctrl+K joins: the one thing selected. A stencil does the same. */
export function selectedTarget(editor: EditorApi): PatternTarget {
  const { nodeIds, edgeIds, groupIds } = editor.getSelection();
  if (nodeIds.length + edgeIds.length + groupIds.length !== 1) return {};
  return edgeIds.length ? { into: edgeIds[0] } : nodeIds.length ? { after: nodeIds[0] } : {};
}

/**
 * Adds a pattern and says where it went, with Undo. `dropped`: put there by hand, so that not joining it is worth
 * saying. Returns the id of the part to go on from, or null when nothing was added (the reason has been said).
 */
export async function insertPattern(
  editor: EditorApi,
  id: string,
  to: PatternTarget = selectedTarget(editor),
  dropped = false,
): Promise<string | null> {
  if (!isPattern(id)) return null;
  await surfaceCatalogs(["stencils"]);
  const pattern = patternTitle(id);
  const shape: PatternShape = PATTERNS[id];
  if (!revisionAtLeast(editor.getDiagram().planning?.revision, shape.since)) {
    notify(t("pattern.modelNeeded", { pattern }), {
      action: {
        label: t("pattern.seeModel"),
        testId: "toast-pattern-model",
        run: () => {
          editor.select({});
          editor.openInspector();
        },
      },
    });
    return null;
  }
  const nameOf = (node: string) => {
    const note = editor.getAnnotation(node);
    return editor.getNode(node)?.label || (note && annotationTitle(note)) || node;
  };
  let placed: ReturnType<typeof placePattern> | undefined;
  if (!editor.addPiece((canvas) => (placed = placePattern(id, canvas, to))) || !placed) return null;
  const { join, parts } = placed;
  const text = join?.end
    ? t("pattern.addedBetween", { from: nameOf(join.start.id), to: nameOf(join.end.id), pattern })
    : join
      ? t("pattern.addedAfter", { name: nameOf(join.start.id), pattern })
      : dropped && (to.after || to.into)
        ? t("pattern.beside", { pattern })
        : t("pattern.added", { pattern });
  notify(text, {
    action: { label: t("ai.undo"), run: () => editor.undo(), testId: "toast-pattern-undo", undoes: true },
  });
  const entry = Object.values(shape.links).find((l) => l.from === shape.starter)!.to;
  return parts.get(join ? entry : shape.starter)!;
}
