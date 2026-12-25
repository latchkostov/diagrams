// What adding a pattern will do, said beforehand: at the end of its line in Ctrl+K, and under it in the stencil drawer.
// It asks the rule that joins them (./join.ts), so the words can't promise anything else.

import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { revisionAtLeast } from "../model/revisions";
import { PATTERNS, type PatternId } from "./catalog";
import { joinOf, type Join } from "./join";

/** The one thing selected, if there's exactly one: what a click in the drawer or Enter in Ctrl+K joins. */
export function selectedTarget(editor: Pick<EditorApi, "getSelection">): { after?: string; into?: string } {
  const { nodeIds, edgeIds, groupIds } = editor.getSelection();
  if (nodeIds.length + edgeIds.length + groupIds.length !== 1) return {};
  return edgeIds.length ? { into: edgeIds[0] } : nodeIds.length ? { after: nodeIds[0] } : {};
}

type Reads = Pick<EditorApi, "getNode" | "getEdge" | "getSelection" | "getDiagram">;

/** How `id` joins what is there, by the same rule as when it's added. */
export function joinThere(
  editor: Reads,
  id: PatternId,
  { after, into }: { after?: string; into?: string },
): Join | undefined {
  const edge = into === undefined ? undefined : editor.getEdge(into);
  const start = editor.getNode((edge ? edge.from : after) ?? "");
  const end = edge && editor.getNode(edge.to);
  return start && joinOf(id, { start, end, edge });
}

export const playsHere = (editor: Reads, id: PatternId) =>
  revisionAtLeast(editor.getDiagram().planning?.revision, PATTERNS[id].since);

/** For Ctrl+K: "after Billing". Nothing selected says nothing. */
export function patternHint(editor: Reads, id: PatternId): string | undefined {
  if (!playsHere(editor, id)) return t("pattern.hint.model");
  const to = selectedTarget(editor);
  if (!to.after && !to.into) return undefined;
  const way = joinThere(editor, id, to)?.way;
  const node = to.after && editor.getNode(to.after);
  const name = node ? node.label || node.id : "";
  return way === "after"
    ? t("chrome.afterValue", { name })
    : way === "to"
      ? t("pattern.hint.to", { name })
      : way
        ? {
            into: t("pattern.hint.into"),
            onto: t("pattern.hint.onto"),
            settings: t("pattern.hint.settings"),
            there: t("pattern.hint.there"),
          }[way]
        : t("pattern.hint.alone");
}

/** For the drawer: what a click does, where its foot ("A click adds after Billing") doesn't say it already. */
export function patternNote(editor: Reads, id: PatternId): string | undefined {
  const to = selectedTarget(editor);
  if (!to.after && !to.into) return undefined;
  if (!playsHere(editor, id)) return t("pattern.note.model");
  const way = joinThere(editor, id, to)?.way;
  if (way === "after") return undefined;
  if (!way) return t("pattern.note.alone");
  const node = to.after && editor.getNode(to.after);
  return {
    to: t("pattern.note.to", { name: node ? node.label || node.id : "" }),
    into: t("pattern.note.into"),
    onto: t("pattern.note.onto"),
    settings: t("pattern.note.settings"),
    there: t("pattern.note.there"),
  }[way];
}
