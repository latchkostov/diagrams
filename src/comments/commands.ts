import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import { shownThreads } from "../model/comments";
import type { CommentThread } from "../model/types";
import { mine } from "./local";
import {
  deleteMessage,
  editMessage,
  hasRoom,
  putBack,
  reply,
  setResolved,
  startThread,
  whatIsSaid,
  type ThreadPlace,
} from "./threads";

// Each change to the comments: one undo step of its own, made on the document as it is at that moment, so an answer
// that arrived while someone was typing stays. All say whether the document took it. A room can refuse (it's full, or
// view-only), and only shows that once the edit has reached it: until then what was typed is kept, and nothing is said.

/** Where they're written: the editor, and whether it's in a room. There Undo leaves comments alone (../collab/comments.ts). */
export interface Desk {
  editor: EditorApi;
  room: boolean;
}

type Threads = CommentThread[] | undefined;
const now = (on: Desk) => on.editor.getDiagram().comments;
/** Saves, and looks at the document whether it's `there` now. */
function save(on: Desk, comments: Threads, there: (all: CommentThread[]) => boolean): boolean {
  on.editor.updateMeta({ comments: comments?.length ? comments : undefined }, { alone: true });
  return there(now(on) ?? []);
}
const find = (all: Threads, thread: string, id: string) =>
  all?.find((th) => th.id === thread)?.messages.find((m) => m.id === id);

function sent(on: Desk, comments: CommentThread[], thread: string, id: string) {
  const ok = save(on, comments, (all) => !!find(all, thread, id));
  if (ok) mine.add(id);
  return ok;
}
function full(on: Desk, thread = false) {
  if (hasRoom(now(on), thread)) return false;
  notify(t("comments.full"), { kind: "error" });
  return true;
}
/** `back` undoes it in a room, as an edit like any other: this tab still knows what was there. */
const withUndo = (on: Desk, text: string, back: () => unknown) =>
  notify(text, {
    action: {
      label: t("comments.undo"),
      testId: "comments-undo",
      ...(on.room ? { run: () => void back() } : { run: () => on.editor.undo(), undoes: true }),
    },
  });
const writeBack = (on: Desk, gone: readonly CommentThread[]) => save(on, putBack(now(on), gone), () => true);

/** Starts a thread; its id, or undefined when it couldn't be saved (what was typed is kept). */
export function addThread(on: Desk, place: ThreadPlace, text: string, by: string): string | undefined {
  if (!whatIsSaid(text) || full(on, true)) return undefined;
  const next = startThread(now(on), place, text, by);
  return sent(on, next.comments, next.thread, next.message) ? next.thread : undefined;
}
export function addReply(on: Desk, thread: string, text: string, by: string): boolean {
  if (!whatIsSaid(text) || full(on)) return false;
  const next = reply(now(on), thread, text, by);
  return sent(on, next.comments, thread, next.message);
}
export function changeText(on: Desk, thread: string, id: string, text: string): boolean {
  if (!whatIsSaid(text)) return false;
  const next = editMessage(now(on), thread, id, text);
  const { edited } = find(next, thread, id) ?? {};
  return save(on, next, (all) => !!edited && find(all, thread, id)?.edited === edited);
}
export function removeMessage(on: Desk, thread: string, id: string) {
  const before = now(on);
  const was = before?.find((th) => th.id === thread);
  const said = find(before, thread, id);
  if (!was || !said) return;
  if (!save(on, deleteMessage(before, thread, id), (all) => !find(all, thread, id)?.text)) return;
  withUndo(on, t("comments.deleted"), () => writeBack(on, [{ ...was, messages: [said] }]));
}
export const reopen = (on: Desk, thread: string, by: string) =>
  save(on, setResolved(now(on), thread, false, by), () => true);
export function resolve(on: Desk, thread: string, by: string) {
  const done = save(
    on,
    setResolved(now(on), thread, true, by),
    (all) => !!all.find((th) => th.id === thread)?.status?.resolved,
  );
  if (done) withUndo(on, t("comments.resolved"), () => reopen(on, thread, by));
  return done;
}
export function removeAll(on: Desk) {
  const before = now(on) ?? [];
  const were = new Set(before.map((th) => th.id));
  if (!save(on, undefined, (all) => !shownThreads(all).some((th) => were.has(th.id)))) return;
  withUndo(on, t("comments.removedAll"), () => writeBack(on, before));
}
