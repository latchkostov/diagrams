// Collapsed boundaries for agents (src/canvas/summary). Which ones are collapsed is how a person looks at the diagram,
// kept beside the document: an agent reads it with the diagram, and may change it, without an Undo step and without
// changing it for anyone else in the room.

import type { EditorApi } from "../editor/types";
import { collapsedIds } from "../model/collapsed";
import type { DiagramFile } from "../model/types";

/** The diagram as this person sees it: what an agent reads, and what its edits start from. */
export function asSeen(editor: Pick<EditorApi, "getDiagram" | "summary">): DiagramFile {
  const d = editor.getDiagram();
  return editor.summary?.saved(d) ?? d;
}

/**
 * Collapses and expands what an edit asked for, once it's applied. The edit has opened every boundary it changed
 * something in (src/canvas/summary/lock.ts), so what it did can be seen; one it asked to collapse closes again.
 */
export function showAsked(editor: Pick<EditorApi, "getDiagram" | "summary">, asked?: Record<string, boolean>): void {
  if (!asked) return;
  const ids = new Set(collapsedIds(asSeen(editor)));
  for (const [id, collapsed] of Object.entries(asked)) ids[collapsed ? "add" : "delete"](id);
  editor.summary?.run("show", ...ids);
}

/** What to point at: what changed and, where that's now inside a card, the card. */
export const changedOnScreen = (changed: readonly string[], asked?: Record<string, boolean>): string[] => [
  ...new Set([...changed, ...Object.keys(asked ?? {}).filter((id) => asked![id])]),
];
