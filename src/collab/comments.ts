import type * as Y from "yjs";
import { COMMENT_ID, ROOM_COMMENT_LIMITS, sanitizeComments } from "../model/comments";
import type { CommentMessage, CommentThread } from "../model/types";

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
// A conversation that hasn't arrived whole looks the same: its status is here, and a message in it isn't yet. So who
// resolves or deletes also says which other messages they could read (`SEEN`), and nothing counts as left over before
// each of those has been here. Only the room's document has that.
//
// They're written outside Undo (./doc.ts): Undo keeps what it could bring back in the shared document, so a deleted
// message would stay in it, in the recovery copy, and in what the next person to join gets.

const THREAD = "@c:";
const STATUS = "@cs:";
const MESSAGE = "@cm:";
const BASE = "comments";
const SEEN = "@seen";
/** At most this many of the latest messages: enough to notice one that's missing. */
const MAX_SEEN = 50;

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

/** `set` (values of a step) where each status and each deletion says what else its author could read there. */
export function withSeen(set: Record<string, unknown>, after: readonly CommentThread[] | undefined) {
  const readable = new Map(after?.map((t) => [t.id, t.messages.filter((m) => !m.deleted).map((m) => m.id)]));
  return Object.fromEntries(
    Object.entries(set).map(([key, v]) => {
      const seen = readable.get(key.split(":")[1])?.slice(-MAX_SEEN);
      const says = key.startsWith(STATUS) || (key.startsWith(MESSAGE) && !!(v as CommentMessage).deleted);
      return [key, says && seen?.length ? { ...(v as object), [SEEN]: seen } : v];
    }),
  );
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
  const base = meta.has(BASE) ? read(meta.get(BASE)) : undefined;
  const based = sanitizeComments(base, [], max);
  const values = new Map<string, unknown>(Object.entries(commentEntries(based)));
  for (const key of keys) values.set(key, read(meta.get(key)));
  const on = new Map<string, object>();
  const statuses = new Map<string, object>();
  const messages = new Map<string, object[]>();
  const seen = new Map<string, Set<string>>();
  let count = 0;
  for (const key of [...values.keys()].sort()) {
    const value = values.get(key);
    const [kind, id, message, ...more] = key.split(":");
    if (typeof value !== "object" || value === null || Array.isArray(value) || more.length) continue;
    // "@c" alone has no id: a test of `undefined` would find its name.
    if (!id || !COMMENT_ID.test(id)) continue;
    const { [SEEN]: others, ...v } = value as Record<string, unknown>;
    // Only as `withSeen` writes it, since anybody in the room could have written this.
    if (Array.isArray(others) && (kind === "@cs" || (kind === "@cm" && v.deleted))) {
      const all = seen.get(id) ?? new Set();
      for (const m of others.slice(0, MAX_SEEN)) if (typeof m === "string" && COMMENT_ID.test(m)) all.add(m);
      seen.set(id, all);
    }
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
  const deleted = new Set(threads?.flatMap((t) => t.messages.flatMap((m) => (m.deleted ? `${t.id}:${m.id}` : []))));
  const isUsed = (id: string) => !!messages.get(id)?.some((m) => !deleted.has(`${id}:${(m as { id: string }).id}`));
  // Whether a message is or ever was here. Yjs keeps the key of a value that was taken out.
  const wasHere = (id: string, m: string) =>
    values.has(`${MESSAGE}${id}:${m}`) || meta._map.has(`${MESSAGE}${id}:${m}`);
  let had: Set<string> | undefined;
  const hadAny = (id: string) =>
    (had ??= new Set([...meta._map.keys()].flatMap((k) => (k.startsWith(MESSAGE) ? k.split(":")[1] : [])))).has(id);
  const isLeft = (id: string) => {
    const others = seen.get(id);
    return !isUsed(id) && (others?.size ? [...others].every((m) => wasHere(id, m)) : messages.has(id) || hadAny(id));
  };
  const left: Leftovers = { set: {}, unset: [] };
  for (const [id, v] of on) {
    const place = placeOf(v);
    if (Object.keys(v).length > Object.keys(place).length && meta.get(THREAD + id) && isLeft(id))
      left.set[THREAD + id] = place;
  }
  for (const id of statuses.keys()) if (meta.get(STATUS + id) && isLeft(id)) left.unset.push(STATUS + id);
  // The field as an older version shares it, where the last to write it hadn't heard of a deletion yet, or doesn't know
  // what goes with a thread's last message.
  const said = new Set(threads?.flatMap((t) => t.messages.map((m) => `${t.id}:${m.id}:${m.text}`)));
  const stale =
    based?.some((t) => t.messages.some((m) => m.text !== undefined && !said.has(`${t.id}:${m.id}:${m.text}`))) ||
    (based &&
      (base as Partial<CommentThread>[]).some(
        (t) => t?.id && (t.targetName !== undefined || t.status !== undefined) && messages.has(t.id) && isLeft(t.id),
      ));
  return stale || left.unset.length || Object.keys(left.set).length ? { threads, leftovers: left } : { threads };
}
