import { cleanCommentText, cleanName, COMMENT_LIMITS } from "../model/comments";
import type { CommentMessage, CommentThread } from "../model/types";

// Writing comments, as pure steps: the diagram's threads in, the new ones out. Every step is safe to make in two copies
// of a file at once (docs/research/review-comments.md, "Two copies"): ids are random, nothing is renumbered, a deleted
// message leaves its id behind, and a reply is never older than what it answers.

type Threads = CommentThread[] | undefined;
/** What a new thread hangs on. Neither a target nor a place: the diagram as a whole. */
export type ThreadPlace = Pick<CommentThread, "target" | "targetName" | "x" | "y">;

/** 80 random bits: two people's comments never share an id. */
export const commentId = () =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => "0123456789abcdefghijklmnopqrstuv"[b & 31]).join("");

/** Now, or just after `last` when this device's clock is behind the one that wrote it. */
const after = (last: string | undefined, now: number) =>
  new Date(last ? Math.max(now, Date.parse(last) + 1) : now).toISOString();

const written = (text: string, by: string, time: string): CommentMessage => {
  const name = cleanName(by, COMMENT_LIMITS.name);
  return { id: commentId(), ...(name ? { by: name } : {}), time, text: cleanCommentText(text, COMMENT_LIMITS.text) };
};

/** Whether the diagram has room for another message (in a new thread, with `thread`). */
export const hasRoom = (all: Threads, thread = false) =>
  (all ?? []).reduce((n, t) => n + t.messages.length, 0) < COMMENT_LIMITS.messages &&
  (!thread || (all?.length ?? 0) < COMMENT_LIMITS.threads);

export function startThread(all: Threads, place: ThreadPlace, text: string, by: string, now = Date.now()) {
  const message = written(text, by, after(undefined, now));
  const { x, y } = place;
  const thread: CommentThread = {
    id: commentId(),
    ...(place.target !== undefined
      ? { target: place.target, ...(place.targetName ? { targetName: place.targetName } : {}) }
      : x !== undefined && y !== undefined
        ? { x: Math.round(x), y: Math.round(y) }
        : {}),
    messages: [message],
  };
  return { comments: [...(all ?? []), thread], thread: thread.id, message: message.id };
}

const changeThread = (all: Threads, id: string, change: (t: CommentThread) => CommentThread) =>
  (all ?? []).map((t) => (t.id === id ? change(t) : t));
const changeMessage = (all: Threads, id: string, change: (m: CommentMessage) => CommentMessage) =>
  (all ?? []).map((t) =>
    t.messages.some((m) => m.id === id) ? { ...t, messages: t.messages.map((m) => (m.id === id ? change(m) : m)) } : t,
  );

/** An answer. One to a resolved thread leaves it resolved: Reopen is its own decision. */
export function reply(all: Threads, thread: string, text: string, by: string, now = Date.now()) {
  const last = all?.find((t) => t.id === thread)?.messages.at(-1)?.time;
  const message = written(text, by, after(last, now));
  return {
    comments: changeThread(all, thread, (t) => ({ ...t, messages: [...t.messages, message] })),
    message: message.id,
  };
}

export const editMessage = (all: Threads, id: string, text: string, now = Date.now()) =>
  changeMessage(all, id, (m) => ({
    ...m,
    text: cleanCommentText(text, COMMENT_LIMITS.text),
    edited: after(m.edited ?? m.time, now),
  }));

export const deleteMessage = (all: Threads, id: string, now = Date.now()) =>
  changeMessage(all, id, (m) => ({ id: m.id, time: m.time, deleted: after(m.edited ?? m.time, now) }));

export function setResolved(all: Threads, thread: string, resolved: boolean, by: string, now = Date.now()) {
  const name = cleanName(by, COMMENT_LIMITS.name);
  return changeThread(all, thread, (t) => ({
    ...t,
    status: { resolved, ...(name ? { by: name } : {}), time: after(t.status?.time, now) },
  }));
}
