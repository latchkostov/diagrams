import {
  byTimeThenId,
  cleanCommentText,
  cleanLabel,
  cleanName,
  COMMENT_LIMITS,
  commentTime,
  saidIn,
  threadOrder,
  withoutPlace,
} from "../model/comments";
import type { CommentMessage, CommentThread } from "../model/types";

// Writing comments, as pure steps: the diagram's threads in, the new ones out, exactly as a file holds them. Every step
// is safe to make in two copies of a file at once (docs/research/review-comments.md, "Two copies"): ids are random,
// nothing is renumbered, a deleted message leaves its id behind, and a reply is never older than what it answers.

type Threads = CommentThread[] | undefined;
/** What a new thread hangs on. Neither a target nor a place: the diagram as a whole. */
export type ThreadPlace = Pick<CommentThread, "target" | "targetName" | "x" | "y">;

/** 80 random bits: two people's comments never share an id. */
export const commentId = () =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => "0123456789abcdefghijklmnopqrstuv"[b & 31]).join("");

/** Now, or just after `last` when this device's clock is behind the one that wrote it. */
const after = (last: string | undefined, now: number) => commentTime(last ? Math.max(now, Date.parse(last) + 1) : now);

/** What a comment says of what was typed: "" when there's nothing in it anyone could see, and so nothing to send. */
export const whatIsSaid = (typed: string) => cleanCommentText(typed, COMMENT_LIMITS.text);

const written = (text: string, by: string, time: string): CommentMessage => {
  const name = cleanName(by, COMMENT_LIMITS.name);
  return { id: commentId(), ...(name ? { by: name } : {}), time, text: whatIsSaid(text) };
};

/** Whether the diagram has room for another message (in a new thread, with `thread`). */
export const hasRoom = (all: Threads, thread = false) =>
  (all ?? []).reduce((n, t) => n + t.messages.length, 0) < COMMENT_LIMITS.messages &&
  (!thread || (all?.length ?? 0) < COMMENT_LIMITS.threads);

export function startThread(all: Threads, place: ThreadPlace, text: string, by: string, now = Date.now()) {
  const message = written(text, by, after(undefined, now));
  const { target, x, y } = place;
  const targetName = cleanLabel(place.targetName, COMMENT_LIMITS.targetName);
  const far = COMMENT_LIMITS.place;
  const onCanvas = (v: number) => Math.max(-far, Math.min(Math.round(v), far));
  const thread: CommentThread = {
    id: commentId(),
    ...(target !== undefined
      ? { target, ...(targetName ? { targetName } : {}) }
      : x !== undefined && y !== undefined
        ? { x: onCanvas(x), y: onCanvas(y) }
        : {}),
    messages: [message],
  };
  return { comments: [...(all ?? []), thread].sort(threadOrder), thread: thread.id, message: message.id };
}

const changeThread = (all: Threads, id: string, change: (t: CommentThread) => CommentThread) =>
  (all ?? []).map((t) => (t.id === id ? change(t) : t));
const changeMessage = (all: Threads, thread: string, id: string, change: (m: CommentMessage) => CommentMessage) =>
  changeThread(all, thread, (t) => ({ ...t, messages: t.messages.map((m) => (m.id === id ? change(m) : m)) }));

/** An answer. One to a resolved thread leaves it resolved: Reopen is its own decision. */
export function reply(all: Threads, thread: string, text: string, by: string, now = Date.now()) {
  const last = all?.find((t) => t.id === thread)?.messages.at(-1)?.time;
  const message = written(text, by, after(last, now));
  return {
    comments: changeThread(all, thread, (t) => ({ ...t, messages: [...t.messages, message].sort(byTimeThenId) })),
    message: message.id,
  };
}

export const editMessage = (all: Threads, thread: string, id: string, text: string, now = Date.now()) =>
  changeMessage(all, thread, id, (m) => ({
    ...m,
    text: whatIsSaid(text),
    edited: after(m.edited ?? m.time, now),
  }));

/** The last one deleted takes what the thread was on, its name and who resolved it along. */
export const deleteMessage = (all: Threads, thread: string, id: string, now = Date.now()) =>
  changeThread(
    changeMessage(all, thread, id, (m) => ({ id: m.id, time: m.time, deleted: after(m.edited ?? m.time, now) })),
    thread,
    withoutPlace,
  );

export function setResolved(all: Threads, thread: string, resolved: boolean, by: string, now = Date.now()) {
  const name = cleanName(by, COMMENT_LIMITS.name);
  return changeThread(all, thread, (t) => ({
    ...t,
    status: { resolved, ...(name ? { by: name } : {}), time: after(t.status?.time, now) },
  }));
}

/**
 * `gone` (threads, or parts of some) in the diagram again as they were, beside whatever was written since. What's still
 * readable there stays as it is now.
 */
export function putBack(all: Threads, gone: readonly CommentThread[]): CommentThread[] {
  const out = new Map((all ?? []).map((t) => [t.id, t]));
  for (const t of gone) {
    const now = out.get(t.id);
    const messages = new Map(t.messages.map((m) => [m.id, m]));
    for (const m of now?.messages ?? []) if (!m.deleted || !messages.has(m.id)) messages.set(m.id, m);
    // One with nothing to read had lost its place too; so had an answer that arrived as its thread was removed.
    const placed = now && saidIn(now).length > 0 && (now.target !== undefined || now.x !== undefined);
    out.set(t.id, { ...(placed ? now : t), messages: [...messages.values()].sort(byTimeThenId) });
  }
  return [...out.values()].sort(threadOrder);
}
