import type * as Y from "yjs";
import { COMMENT_ID, ROOM_COMMENT_LIMITS, sanitizeComments } from "../model/comments";
import type { CommentThread } from "../model/types";

// Review comments as shared state: one value per thread (what it's on), per status and per message, so two people
// answering at once both stay, and resolving never touches a message. They're keys of `meta` that begin with "@c":
//   @c:<thread>              the thread without its status and messages
//   @cs:<thread>             its status
//   @cm:<thread>:<message>   a message without its id
// A tab from before comments ignores keys that begin with "@". A new root would make it refuse the update and drop
// whoever sent it (./guard.ts). Such a tab, as host, puts the whole field in as `comments`: then that's the base, the
// keys change it, and null takes something out of it.
//
// A thread nobody can read anything in any more keeps its place here (an element's id, or two numbers) and nothing
// else: somebody may be answering at this very moment, and the answer belongs there. The diagram never shows it, so no
// file has it. What two people's steps leave behind together (one resolves, the other deletes) is `leftovers`.
//
// They're written outside Undo (./doc.ts): Undo keeps what it could bring back in the shared document, so a deleted
// message would stay in it, in the recovery copy, and in what the next person to join gets.

const THREAD = "@c:";
const STATUS = "@cs:";
const MESSAGE = "@cm:";
const BASE = "comments";

export const isCommentKey = (key: string) => key.startsWith("@c") || key === BASE;

/** Where a thread is, without what that's called. */
const placeOf = (t: object | undefined) =>
  Object.fromEntries(Object.entries(t ?? {}).filter(([k, v]) => ["target", "x", "y"].includes(k) && v !== undefined));

/** Threads as the values a room shares, by key. `before`: the same ones before this step, for where they were. */
export function commentEntries(
  threads: readonly CommentThread[] | undefined,
  before?: readonly CommentThread[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const was = new Map(before?.map((t) => [t.id, t]));
  for (const { id, status, messages, ...on } of threads ?? []) {
    out[THREAD + id] = messages.every((m) => m.deleted) && was.has(id) ? { ...placeOf(was.get(id)), ...on } : on;
    if (status) out[STATUS + id] = status;
    for (const { id: message, ...m } of messages) out[`${MESSAGE}${id}:${message}`] = m;
  }
  return out;
}

type Read = (v: unknown) => unknown;

/** Sets and takes out comment values. A base is written again without what they replaced, so no old words stay in it. */
export function writeComments(meta: Y.Map<unknown>, set: Record<string, unknown>, unset: string[], read: Read): void {
  const based = meta.has(BASE);
  for (const [k, v] of Object.entries(set)) meta.set(k, read(v));
  for (const k of unset)
    if (based) meta.set(k, null);
    else meta.delete(k);
  if (!based) return;
  const { threads } = projectComments(meta, read);
  if (threads) meta.set(BASE, read(threads));
  else meta.delete(BASE);
}

/** What to write so that nothing stays of comments that were deleted; the same on every device. */
export interface Leftovers {
  set: Record<string, unknown>;
  unset: string[];
}

/**
 * The `comments` field for the shared state, for the validator to judge. By key, never in the order values arrived:
 * the same state is the same field on every device. Beyond a room's limits it's refused whole (`tooMany`), and beyond
 * any use not even read. A message whose thread is gone is about the whole diagram: somebody wrote it, and what's in
 * the document can be seen and deleted.
 */
export function projectComments(
  meta: Y.Map<unknown>,
  read: Read,
): { threads?: CommentThread[]; tooMany?: true; leftovers?: Leftovers } {
  const max = ROOM_COMMENT_LIMITS;
  const keys: string[] = [];
  for (const key of meta.keys())
    if (key.startsWith("@c") && keys.push(key) > max.threads * 2 + max.messages) return { tooMany: true };
  const based = meta.has(BASE) ? sanitizeComments(read(meta.get(BASE)), [], max) : undefined;
  const values = new Map<string, unknown>(Object.entries(commentEntries(based)));
  for (const key of keys) values.set(key, read(meta.get(key)));
  const on = new Map<string, object>();
  const statuses = new Map<string, object>();
  const messages = new Map<string, object[]>();
  let count = 0;
  for (const key of [...values.keys()].sort()) {
    const v = values.get(key);
    const [kind, id, message, ...more] = key.split(":");
    if (typeof v !== "object" || v === null || Array.isArray(v) || more.length) continue;
    // "@c" alone has no id: a test of `undefined` would find its name.
    if (!id || !COMMENT_ID.test(id)) continue;
    if (kind === "@cm") {
      if (message === undefined || !COMMENT_ID.test(message)) continue;
      count++;
      const list = messages.get(id);
      if (list) list.push({ ...v, id: message });
      else messages.set(id, [{ ...v, id: message }]);
    } else if (message === undefined && kind === "@c") on.set(id, v);
    else if (message === undefined && kind === "@cs") statuses.set(id, v);
  }
  if (messages.size > max.threads || count > max.messages) return { tooMany: true };
  const raw = [...messages].map(([id, list]) => ({ ...on.get(id), id, status: statuses.get(id), messages: list }));
  const threads = raw.length ? sanitizeComments(raw, [], max) : undefined;

  // Threads with something in them: also what a newer version wrote and this one can't read.
  const used = new Set(threads?.filter((t) => t.messages.some((m) => !m.deleted)).map((t) => t.id));
  for (const [id, list] of messages) if (list.some((m) => !("deleted" in m))) used.add(id);
  const left: Leftovers = { set: {}, unset: [] };
  for (const [id, v] of on) {
    if (used.has(id) || !meta.get(THREAD + id)) continue;
    if (!messages.has(id)) left.unset.push(THREAD + id);
    else if (Object.keys(v).length > Object.keys(placeOf(v)).length) left.set[THREAD + id] = placeOf(v);
  }
  for (const id of statuses.keys()) if (!used.has(id) && meta.get(STATUS + id)) left.unset.push(STATUS + id);
  // The field as an older version shares it, where the last to write it hadn't heard of a deletion yet.
  const said = new Set(threads?.flatMap((t) => t.messages.map((m) => `${t.id}:${m.id}:${m.text}`)));
  const stale = based?.some((t) =>
    t.messages.some((m) => m.text !== undefined && !said.has(`${t.id}:${m.id}:${m.text}`)),
  );
  return stale || left.unset.length || Object.keys(left.set).length ? { threads, leftovers: left } : { threads };
}
