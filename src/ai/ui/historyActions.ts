import type { EditorApi } from "../../editor/types";
import { keepingComments, withoutComments } from "../../model/comments";
import { diffDiagrams, summarize } from "./apply";
import { threads } from "./threadStore";
import { turnId, type ThreadTurn } from "./thread";
import { observationPorts } from "../../lib/observations";
import { currentObservationSource } from "../../palette/observationSource";
import { changedBy } from "../../versions/recorder";

/** The same history operations serve the panel and local tutorial reconstruction. */
export function undoAiTurn(editor: EditorApi, documentId: string, turn: ThreadTurn): boolean {
  if (!turn.historyKey || editor.undoTarget() !== turn.historyKey) return false;
  editor.undo();
  observeAiUndo(documentId, turn);
  return true;
}

/** Records Undo evidence after the turn's inverse has actually been reached. */
export function observeAiUndo(documentId: string, turn: ThreadTurn): void {
  threads.update(documentId, (all) => all.map((t) => (t.id === turn.id ? { ...t, undone: true } : t)));
  const source = currentObservationSource();
  if (source?.documentId === documentId)
    observationPorts.ai.publish({ ...source, kind: "undo", changed: turn.changed });
}

export function revertAiTurn(editor: EditorApi, documentId: string, turn: ThreadTurn): boolean {
  if (!turn.after) return false;
  const before = editor.getDiagram();
  const historyKey = `ai:${turnId()}`;
  editor.applyDiagram(keepingComments(turn.after, before), { merge: historyKey });
  const after = editor.getDiagram();
  changedBy("restore", documentId, before, after);
  const diff = diffDiagrams(before, after);
  const label = turn.revertLabel ?? (turn.request || turn.reply || turn.summary || "");
  threads.append(documentId, {
    kind: "revert",
    request: "",
    revertLabel: label.length > 60 ? `${label.slice(0, 60)}…` : label,
    summary: summarize(diff),
    changed: diff.changed,
    after: withoutComments(after),
    historyKey,
  });
  return true;
}
