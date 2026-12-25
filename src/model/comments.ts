import type { CommentMessage, CommentThread, DiagramFile } from "./types";

// The file format's `comments` field (docs/research/review-comments.md): review threads that travel with the diagram.
// Validation and the few rules other parts of the app need. Bounded, like every untrusted input. Writing comments lives
// in src/comments/ (a lazy chunk).

export const COMMENT_LIMITS = {
  threads: 500,
  messages: 2_000,
  text: 2_000,
  name: 60,
  /** Longer than any id the app makes. */
  target: 500,
  /** The longest name kept of what a thread was on. */
  targetName: 120,
  /** How far from the origin a place on the canvas may be. */
  place: 1_000_000,
} as const;

/**
 * What a live room may hold. More is refused, as too many nodes are: nothing is left out by an order somebody could
 * choose. Well above a file's limits, because people may add at the same moment.
 */
export const ROOM_COMMENT_LIMITS = { threads: 2_000, messages: 8_000 } as const;

/** Ids are random letters and digits; one from elsewhere may also hold "-" and "_". Never ":": rooms use it in keys. */
export const COMMENT_ID = /^(?!__proto__$)[\w-]{1,64}$/;

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Plain text without control characters (line breaks and tabs stay), half characters, or marks that turn the direction
 * of what follows around, at most `max` long. Joiners stay: emoji and Persian words need them. Nothing visible is "".
 */
export const cleanCommentText = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  const text = v
    .slice(0, max * 4)
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex -- These are what's removed.
    .replace(/[\0-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim()
    .slice(0, max)
    .replace(/\p{Cs}/gu, "")
    .trimEnd();
  return /[^\s\p{Cf}\p{DI}\u2800]/u.test(text) ? text : "";
};
/** What a thing is called: the same, on one line. */
export const cleanLabel = (v: unknown, max: number) =>
  typeof v === "string" ? cleanCommentText(v.slice(0, max * 4).replace(/\s+/g, " "), max) : "";
/** A person's name: also without any invisible character, so two names that look the same are the same. */
export const cleanName = (v: unknown, max: number) =>
  typeof v === "string" ? cleanLabel(v.slice(0, max * 8).replace(/[\p{Cf}\p{DI}\u2800]/gu, ""), max) : "";

const MAX_TIME = 253402300799999;
/** `at` as the format writes a time: never before 1970 or past the year 9999, which couldn't be read back. */
export const commentTime = (at: number) => new Date(Math.max(0, Math.min(at, MAX_TIME))).toISOString();
/** A time as the format writes it, or undefined for one no date is. */
function isoTime(v: unknown): string | undefined {
  const at = typeof v === "string" && v.length < 40 ? Date.parse(v) : NaN;
  return at >= 0 && at <= MAX_TIME ? commentTime(at) : undefined;
}

/** The order of messages in a thread. */
export const byTimeThenId = (a: { time: string; id: string }, b: { time: string; id: string }) =>
  a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
/** The order of threads in a file: by their first message. */
export const threadOrder = (a: CommentThread, b: CommentThread) =>
  byTimeThenId({ ...a.messages[0], id: a.id }, { ...b.messages[0], id: b.id });

/** The first of `c-1`, `c-2`… that's free: a stand-in for a missing or repeated id, the same for every reader. */
function claimId(id: unknown, taken: Set<string>): string {
  let out = typeof id === "string" && COMMENT_ID.test(id) && !taken.has(id) ? id : "";
  for (let i = taken.size + 1; !out; i++) if (!taken.has(`c-${i}`)) out = `c-${i}`;
  taken.add(out);
  return out;
}

/** A newer version's fields (`rest`) with ours, without the ones left undefined or named like an object's insides. */
const NEVER = new Set(["__proto__", "constructor", "prototype"]);
const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && !NEVER.has(k))) as T;

function message(m: unknown, taken: Set<string>, before: string | undefined): CommentMessage | undefined {
  if (!isObj(m)) return undefined;
  const { id: _id, by, time: _time, text, edited, deleted, ...rest } = m;
  const said = cleanCommentText(text, COMMENT_LIMITS.text);
  const gone = isoTime(deleted);
  if (!said && !gone) return undefined;
  const id = claimId(m.id, taken);
  const time = isoTime(m.time) ?? commentTime(before ? Date.parse(before) + 1 : 0);
  // Nothing of a deleted message is kept but that it was there: two copies can be merged without bringing it back.
  if (gone) return { id, time, deleted: gone };
  return defined({
    ...rest,
    id,
    by: cleanName(by, COMMENT_LIMITS.name) || undefined,
    time,
    text: said,
    edited: isoTime(edited),
  });
}

function statusOf(raw: unknown): CommentThread["status"] {
  if (!isObj(raw) || typeof raw.resolved !== "boolean") return undefined;
  const { resolved, by, time: _time, ...rest } = raw;
  const time = isoTime(raw.time);
  if (!time) return undefined;
  return defined({ ...rest, resolved, by: cleanName(by, COMMENT_LIMITS.name) || undefined, time });
}

/** A thread nobody can read anything in: only what merging two copies needs, its ids and times. */
export const withoutPlace = (t: CommentThread): CommentThread =>
  saidIn(t).length ? t : { id: t.id, messages: t.messages };

/** The oldest of them within the limits. By time, never by an id or a position somebody could choose. */
function oldest(threads: CommentThread[], limits: { threads: number; messages: number }): CommentThread[] {
  const kept = threads.slice(0, limits.threads);
  const all = kept.flatMap((t) => t.messages.map((m) => ({ time: m.time, id: `${t.id}:${m.id}` })));
  if (all.length <= limits.messages) return kept;
  const stay = new Set(
    all
      .sort(byTimeThenId)
      .slice(0, limits.messages)
      .map((m) => m.id),
  );
  return kept.flatMap((t) => {
    const messages = t.messages.filter((m) => stay.has(`${t.id}:${m.id}`));
    return messages.length ? [withoutPlace({ ...t, messages })] : [];
  });
}

/** Lists that came out of `sanitizeComments`: a room's title being typed doesn't read every comment again. */
const clean = new WeakSet<object>();

/**
 * Valid threads, or undefined when nothing is left. Past the limits the oldest stay, with a warning, and a hostile file
 * is only read so far. A thread whose target is gone is kept: the list shows it, and Undo finds it. Threads and
 * messages come out by time, then id, whatever order they were in.
 */
export function sanitizeComments(
  raw: unknown,
  warnings: string[],
  limits: { threads: number; messages: number } = COMMENT_LIMITS,
): CommentThread[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    warnings.push("The comments field wasn't a list and was ignored.");
    return undefined;
  }
  if (clean.has(raw)) return raw as CommentThread[];
  let skipped = 0;
  // How much is kept to choose the oldest from. What's malformed uses none of it up, however much there is.
  let left = limits.messages * 5;
  let truncated = false;
  const threadIds = new Set<string>();
  const threads: CommentThread[] = [];
  for (const t of raw as unknown[]) {
    if (!isObj(t) || !Array.isArray(t.messages)) {
      skipped++;
      continue;
    }
    if (!left || threads.length >= limits.threads * 5) {
      truncated = true;
      break;
    }
    const ids = new Set<string>();
    const messages: CommentMessage[] = [];
    for (const m of t.messages as unknown[]) {
      if (messages.length >= left) {
        truncated = true;
        break;
      }
      const ok = message(m, ids, messages.at(-1)?.time);
      if (ok) messages.push(ok);
      else skipped++;
    }
    left -= messages.length;
    if (!messages.length) continue;
    const { id: _id, target, targetName, x, y, status, messages: _messages, ...rest } = t;
    const on = typeof target === "string" && target && target.length <= COMMENT_LIMITS.target ? target : undefined;
    const place = !on && [x, y].every((v) => typeof v === "number" && Math.abs(v) <= COMMENT_LIMITS.place);
    threads.push(
      withoutPlace(
        defined({
          ...rest,
          id: claimId(t.id, threadIds),
          target: on,
          targetName: (on && cleanLabel(targetName, COMMENT_LIMITS.targetName)) || undefined,
          x: place ? (x as number) : undefined,
          y: place ? (y as number) : undefined,
          status: statusOf(status),
          messages: messages.sort(byTimeThenId),
        }),
      ),
    );
  }
  const total = threads.reduce((n, t) => n + t.messages.length, 0);
  if (threads.length > limits.threads || total > limits.messages) truncated = true;
  if (skipped) warnings.push(`${skipped} malformed comment${skipped === 1 ? " was" : "s were"} ignored.`);
  if (truncated)
    warnings.push(`Only the oldest ${limits.threads} comment threads and ${limits.messages} comments were read.`);
  if (!threads.length) return undefined;
  const out = oldest(threads.sort(threadOrder), limits);
  clean.add(out);
  return out;
}

/** The diagram as a file: a room may hold a few more comments than one can. */
export function withinCommentLimits(d: DiagramFile): DiagramFile {
  const { length = 0 } = d.comments ?? [];
  const messages = d.comments?.reduce((n, t) => n + t.messages.length, 0) ?? 0;
  if (length <= COMMENT_LIMITS.threads && messages <= COMMENT_LIMITS.messages) return d;
  return { ...d, comments: oldest([...d.comments!].sort(threadOrder), COMMENT_LIMITS) };
}

/** The messages still to be read. A thread without any is only a record for merging, and shown nowhere. */
export const saidIn = (t: CommentThread) => t.messages.filter((m) => !m.deleted);
/** The threads people see. */
export const shownThreads = (comments: readonly CommentThread[] | undefined): CommentThread[] =>
  (comments ?? []).filter((t) => t.messages.some((m) => !m.deleted));
/** How many messages people can read. */
export const commentCount = (comments: readonly CommentThread[] | undefined) =>
  (comments ?? []).reduce((n, t) => n + saidIn(t).length, 0);

/** The ids comments hang on. No new element may take one that's free: it would inherit a deleted thing's comments. */
export const commentTargets = (comments: readonly CommentThread[] | undefined): string[] =>
  (comments ?? []).flatMap((t) => t.target ?? []);

/** `comments` with the threads on `from` moved to `to`: the same thing under a new id. */
export const retargetComments = (comments: CommentThread[] | undefined, from: string, to: string) =>
  comments?.some((t) => t.target === from)
    ? comments.map((t) => (t.target === from ? { ...t, target: to } : t))
    : comments;

/** The diagram as it leaves by a way out that carries no comments. */
export function withoutComments(d: DiagramFile): DiagramFile {
  if (!d.comments) return d;
  const { comments: _comments, ...rest } = d;
  return rest;
}

/** `next` with the comments of `now`: a program that rewrites a diagram never adds, changes or loses any. */
export const keepingComments = (next: DiagramFile, now: DiagramFile): DiagramFile =>
  next.comments === now.comments
    ? next
    : { ...withoutComments(next), ...(now.comments ? { comments: now.comments } : {}) };
