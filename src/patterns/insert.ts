import { flushSync } from "react-dom";
import { annotationTitle } from "../canvas/annotations";
import { tools } from "../canvas/chrome/tools";
import { boundsOf } from "../canvas/placement";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { surfaceCatalogs } from "../i18n/surfaces";
import { notify } from "../interop/ui/toast";
import { paletteHost } from "../palette/host";
import { revisionAtLeast } from "../model/revisions";
import { PATTERNS, type PatternId, type PatternShape } from "./catalog";
import { patternTitle } from "./metadata";
import { placePattern, type PatternTarget } from "./place";

const CARD_SIZE = { width: 260, height: 72 };

export const isPattern = (id: string): id is PatternId => Object.hasOwn(PATTERNS, id);

/** What a click in the drawer or Enter in Ctrl+K joins: the one thing selected. A stencil does the same. */
export function selectedTarget(editor: EditorApi): PatternTarget {
  const { nodeIds, edgeIds, groupIds } = editor.getSelection();
  if (nodeIds.length + edgeIds.length + groupIds.length !== 1) return {};
  return edgeIds.length ? { into: edgeIds[0] } : nodeIds.length ? { after: nodeIds[0] } : {};
}

/**
 * The drawer steps aside, and a pattern larger than the view is shown whole with what it was joined to (`yours`).
 * Whoever is on the keyboard goes on from `entry`; a click or a drop leaves focus alone, as for a stencil.
 */
function show(editor: EditorApi, entry: string, yours: string[], dropped: boolean) {
  const at = document.activeElement;
  const clicked = dropped || (!!at?.closest('[data-testid="palette"]') && !at.matches(":focus-visible"));
  tools.open("closed");
  if (!clicked) paletteHost.get().canvas?.focusPlaced?.(entry);
  // Once it's drawn and the inspector has opened for it; what fits has been brought into view already.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const view = document.querySelector<HTMLElement>('[data-testid="canvas-wrap"]');
      const nodeIds = [...editor.getSelection().nodeIds, ...yours];
      const all = boundsOf(nodeIds.flatMap((id) => editor.getNode(id) ?? []).map((n) => ({ ...n, ...CARD_SIZE })));
      const zoom = Number(view?.style.getPropertyValue("--rf-zoom")) || 1;
      if (view && all && (all.width * zoom > view.clientWidth - 80 || all.height * zoom > view.clientHeight - 80))
        editor.zoomToSelection(yours);
    }),
  );
}

/**
 * Adds a pattern and says where it went, with Undo. `dropped`: put there by hand, so that not joining it is worth
 * saying.
 */
export async function insertPattern(
  editor: EditorApi,
  id: string,
  to: PatternTarget = selectedTarget(editor),
  dropped = false,
): Promise<void> {
  if (!isPattern(id)) return;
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
    return;
  }
  const nameOf = (node: string) => {
    const note = editor.getAnnotation(node);
    return editor.getNode(node)?.label || (note && annotationTitle(note)) || node;
  };
  let placed: ReturnType<typeof placePattern> | undefined;
  // Rendered before its message, so that Undo there is bound to this step.
  if (!flushSync(() => editor.addPiece((canvas) => (placed = placePattern(id, canvas, to)))) || !placed) return;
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
  const yours = join ? [join.start.id, ...(join.end ? [join.end.id] : [])] : [];
  show(editor, parts.get(join ? entry : shape.starter)!, yours, dropped);
}
