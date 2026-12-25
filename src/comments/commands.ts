import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import type { CommentThread } from "../model/types";
import { mine } from "./local";
import { deleteMessage, editMessage, hasRoom, reply, setResolved, startThread, type ThreadPlace } from "./threads";

// Each change to the comments: one undo step of its own, made on the document as it is at that moment, so an answer
// that arrived while someone was typing stays.

let step = 0;
const now = (editor: EditorApi) => editor.getDiagram().comments;
const save = (editor: EditorApi, comments: CommentThread[] | undefined) =>
  editor.updateMeta({ comments }, { merge: `comments:${++step}` });

/** Whether message `id` is in the document: a room can refuse an edit (it's full, or view-only). */
function sent(editor: EditorApi, id: string) {
  const ok = !!now(editor)?.some((th) => th.messages.some((m) => m.id === id));
  if (ok) mine.add(id);
  return ok;
}
function full(editor: EditorApi, thread = false) {
  if (hasRoom(now(editor), thread)) return false;
  notify(t("comments.full"), { kind: "error" });
  return true;
}
const withUndo = (editor: EditorApi, text: string) =>
  notify(text, {
    action: { label: t("comments.undo"), run: () => editor.undo(), testId: "comments-undo", undoes: true },
  });

/** Starts a thread; its id, or undefined when it couldn't be saved (what was typed is kept). */
export function addThread(editor: EditorApi, place: ThreadPlace, text: string, by: string): string | undefined {
  if (full(editor, true)) return undefined;
  const next = startThread(now(editor), place, text, by);
  save(editor, next.comments);
  return sent(editor, next.message) ? next.thread : undefined;
}
export function addReply(editor: EditorApi, thread: string, text: string, by: string): boolean {
  if (full(editor)) return false;
  const next = reply(now(editor), thread, text, by);
  save(editor, next.comments);
  return sent(editor, next.message);
}
export const changeText = (editor: EditorApi, id: string, text: string) =>
  save(editor, editMessage(now(editor), id, text));
export function removeMessage(editor: EditorApi, id: string) {
  save(editor, deleteMessage(now(editor), id));
  withUndo(editor, t("comments.deleted"));
}
export function resolve(editor: EditorApi, thread: string, by: string) {
  save(editor, setResolved(now(editor), thread, true, by));
  withUndo(editor, t("comments.resolved"));
}
export const reopen = (editor: EditorApi, thread: string, by: string) =>
  save(editor, setResolved(now(editor), thread, false, by));
export function removeAll(editor: EditorApi) {
  save(editor, undefined);
  withUndo(editor, t("comments.removedAll"));
}
