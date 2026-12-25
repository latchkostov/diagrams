import { flushSync } from "react-dom";
import { annotationTitle } from "../canvas/annotations";
import { tools } from "../canvas/chrome/tools";
import { boundsOf } from "../canvas/placement";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { surfaceCatalogs } from "../i18n/surfaces";
import { notify } from "../interop/ui/toast";
import { paletteHost } from "../palette/host";
import { PATTERNS, type PatternId } from "./catalog";
import { joinThere, playsHere, selectedTarget } from "./hint";
import { firstPart, type JoinWay } from "./join";
import { patternTitle } from "./metadata";
import { placePattern, type PatternTarget } from "./place";

const CARD_SIZE = { width: 260, height: 72 };

export const isPattern = (id: string): id is PatternId => Object.hasOwn(PATTERNS, id);

/**
 * The drawer steps aside, and a pattern larger than the view is shown whole with what it was joined to (`yours`).
 * Whoever is on the keyboard goes on from `entry`; a click or a drop leaves focus alone, as for a stencil. Without one
 * nothing was drawn: the view stays as it is, and Properties shows what the connection got.
 */
function show(editor: EditorApi, entry: string | undefined, yours: string[], dropped: boolean) {
  const at = document.activeElement;
  const clicked = dropped || (!!at?.closest('[data-testid="palette"]') && !at.matches(":focus-visible"));
  tools.open("closed");
  if (!entry) {
    // On a phone Properties would cover the message and its Undo.
    if (window.matchMedia("(min-width: 640px)").matches) editor.openInspector("breaker-on");
    return;
  }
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

/** What adding it did with yours. */
function done(way: JoinWay, from: string, to: string, pattern: string): string {
  if (way === "to") return t("pattern.addedTo", { name: from, pattern });
  if (way === "after") return t("pattern.addedAfter", { name: from, pattern });
  if (way === "onto") return t("pattern.addedOnto", { from, to, pattern });
  if (way === "into") return t("pattern.addedBetween", { from, to, pattern });
  return t("pattern.stopsCalling", { from, to, pattern });
}

/** Adds a pattern and says where it went, with Undo. Put there by hand, not being joined is worth saying too. */
export async function insertPattern(
  editor: EditorApi,
  id: string,
  to: PatternTarget = selectedTarget(editor),
): Promise<void> {
  if (!isPattern(id)) return;
  const dropped = !!to.at;
  await surfaceCatalogs(["stencils"]);
  const pattern = patternTitle(id);
  if (!playsHere(editor, id)) {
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
  const edge = to.into === undefined ? undefined : editor.getEdge(to.into);
  if (edge && joinThere(editor, id, to)?.way === "there") {
    notify(t("pattern.thereAlready", { from: nameOf(edge.from), to: nameOf(edge.to), pattern }));
    return;
  }
  let placed: ReturnType<typeof placePattern> | undefined;
  // Rendered before its message, so that Undo there is bound to this step.
  if (!flushSync(() => editor.addPiece((canvas) => (placed = placePattern(id, canvas, to)))) || !placed) return;
  const { join, parts } = placed;
  const text = join
    ? done(join.how.way, nameOf(join.start.id), join.end ? nameOf(join.end.id) : "", pattern)
    : edge || (dropped && to.after)
      ? t("pattern.beside", { pattern })
      : t("pattern.added", { pattern });
  notify(text, {
    action: { label: t("ai.undo"), run: () => editor.undo(), testId: "toast-pattern-undo", undoes: true },
  });
  const entry = firstPart(id, join?.how);
  const yours = join ? [join.start.id, ...(join.end ? [join.end.id] : [])] : [];
  show(editor, entry && parts.get(entry), yours, dropped);
}
