import type * as Y from "yjs";
import { COMMENT_ID, sanitizeComments } from "../model/comments";
import type { CommentThread } from "../model/types";

// Review comments as shared state: one value per thread (what it's on), per status and per message, so two people
// answering at once both stay, and resolving never touches a message. They're keys of `meta` that begin with "@c":
//   @c:<thread>              the thread without its status and messages
//   @cs:<thread>             its status
//   @cm:<thread>:<message>   a message without its id
// A tab from before comments ignores keys that begin with "@". A new root would make it refuse the update and drop
// whoever sent it (./guard.ts). Such a tab, as host, puts the whole field in as `comments`: then that's the base, the
// keys change it, and null takes something out of it.

const THREAD = "@c:";
const STATUS = "@cs:";
const MESSAGE = "@cm:";
const BASE = "comments";

/** Threads as the values a room shares, by key. */
export function commentEntries(threads: readonly CommentThread[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { id, status, messages, ...on } of threads ?? []) {
    out[THREAD + id] = on;
    if (status) out[STATUS + id] = status;
    for (const { id: message, ...m } of messages) out[`${MESSAGE}${id}:${message}`] = m;
  }
  return out;
}

/** Takes a top-level key out of `meta`. */
export function unsetMeta(meta: Y.Map<unknown>, key: string): void {
  if (key.startsWith("@c") && meta.has(BASE)) meta.set(key, null);
  else meta.delete(key);
}

/**
 * The `comments` field for the shared state, for the validator to judge. By key, never in the order values arrived:
 * the same state is the same field on every device. A message whose thread is gone stays unseen.
 */
export function projectComments(meta: Y.Map<unknown>, read: (v: unknown) => unknown): unknown {
  const values = new Map<string, unknown>(
    meta.has(BASE) ? Object.entries(commentEntries(sanitizeComments(read(meta.get(BASE)), []))) : [],
  );
  for (const [key, v] of meta.entries()) if (key.startsWith("@c")) values.set(key, read(v));
  const threads = new Map<string, { messages: unknown[] }>();
  const isRecord = (v: unknown): v is object => typeof v === "object" && v !== null && !Array.isArray(v);
  for (const key of [...values.keys()].sort()) {
    const [kind, id, message] = key.split(":");
    const v = values.get(key);
    if (!isRecord(v) || !COMMENT_ID.test(id)) continue;
    // "@c:" sorts before "@cm:" and "@cs:", so a thread is here before what's in it.
    if (kind === "@c") threads.set(id, { ...v, id, messages: [] } as { messages: unknown[] });
    else if (kind === "@cs") Object.assign(threads.get(id) ?? {}, { status: v });
    else if (message) threads.get(id)?.messages.push({ ...v, id: message });
  }
  return threads.size ? [...threads.values()] : undefined;
}
