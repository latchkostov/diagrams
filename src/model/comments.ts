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
} as const;

/** Ids are random letters and digits; one from elsewhere may also hold "-" and "_". Never ":": rooms use it in keys. */
export const COMMENT_ID = /^[\w-]{1,64}$/;

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** Plain text without control characters (line breaks and tabs stay) or half characters, at most `max` long. */
export const cleanCommentText = (v: unknown, max: number): string =>
  typeof v !== "string"
    ? ""
    : v
        .slice(0, max * 4)
        .replace(/\r\n?/g, "\n")
        // eslint-disable-next-line no-control-regex -- These are what's removed.
        .replace(/[\0-\x08\x0b-\x1f\x7f-\x9f]/g, "")
        .trim()
        .slice(0, max)
        .replace(/\p{Cs}/gu, "")
        .trimEnd();
/** A name: the same, on one line. */
export const cleanName = (v: unknown, max: number) =>
  typeof v === "string" ? cleanCommentText(v.slice(0, max * 4).replace(/\s+/g, " "), max) : "";

/** A time as the format writes it, or undefined for one no date is. */
function isoTime(v: unknown): string | undefined {
  const at = typeof v === "string" && v.length < 40 ? Date.parse(v) : NaN;
  return at >= 0 && at < 253402300800000 ? new Date(at).toISOString() : undefined;
}

const byTimeThenId = (a: { time: string; id: string }, b: { time: string; id: string }) =>
  a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** The first of `c-1`, `c-2`… that's free: a stand-in for a missing or repeated id, the same for every reader. */
function claimId(id: unknown, taken: Set<string>): string {
  let out = typeof id === "string" && COMMENT_ID.test(id) && !taken.has(id) ? id : "";
  for (let i = taken.size + 1; !out; i++) if (!taken.has(`c-${i}`)) out = `c-${i}`;
  taken.add(out);
  return out;
}

/** `rest` without the keys whose value is undefined, so a field left out stays out of the file. */
const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function message(m: unknown, taken: Set<string>, before: string | undefined): CommentMessage | undefined {
  if (!isObj(m)) return undefined;
  const { id: _id, by, time: _time, text, edited, deleted, ...rest } = m;
  const said = cleanCommentText(text, COMMENT_LIMITS.text);
  const gone = isoTime(deleted);
  if (!said && !gone) return undefined;
  const id = claimId(m.id, taken);
  const time = isoTime(m.time) ?? new Date(before ? Date.parse(before) + 1 : 0).toISOString();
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

/**
 * Valid threads, or undefined when nothing is left. Only the first 500 threads and 2,000 messages are read (more is a
 * warning), so a hostile file costs no more than a full one. A thread whose target is gone is kept: the list shows it,
 * and Undo finds it. Threads and messages come out by time, then id, whatever order they were in.
 */
export function sanitizeComments(raw: unknown, warnings: string[]): CommentThread[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    warnings.push("The comments field wasn't a list and was ignored.");
    return undefined;
  }
  let skipped = 0;
  let left: number = COMMENT_LIMITS.messages;
  let truncated = raw.length > COMMENT_LIMITS.threads;
  const threadIds = new Set<string>();
  const messageIds = new Set<string>();
  const threads: CommentThread[] = [];
  for (const t of raw.slice(0, COMMENT_LIMITS.threads) as unknown[]) {
    if (!isObj(t) || !Array.isArray(t.messages)) {
      skipped++;
      continue;
    }
    if (t.messages.length > left) truncated = true;
    const messages: CommentMessage[] = [];
    for (const m of t.messages.slice(0, left) as unknown[]) {
      const ok = message(m, messageIds, messages.at(-1)?.time);
      if (ok) messages.push(ok);
      else skipped++;
    }
    left -= Math.min(left, t.messages.length);
    if (!messages.length) continue;
    const { id: _id, target, targetName, x, y, status, messages: _messages, ...rest } = t;
    const on = typeof target === "string" && target && target.length <= COMMENT_LIMITS.target ? target : undefined;
    const place = !on && [x, y].every((v) => typeof v === "number" && Math.abs(v) <= 1_000_000);
    const at = isObj(status) && typeof status.resolved === "boolean" ? isoTime(status.time) : undefined;
    threads.push(
      defined({
        ...rest,
        id: claimId(t.id, threadIds),
        target: on,
        targetName: (on && cleanName(targetName, COMMENT_LIMITS.targetName)) || undefined,
        x: place ? (x as number) : undefined,
        y: place ? (y as number) : undefined,
        status: at
          ? defined({
              resolved: (status as Raw).resolved as boolean,
              by: cleanName((status as Raw).by, COMMENT_LIMITS.name) || undefined,
              time: at,
            })
          : undefined,
        messages: messages.sort(byTimeThenId),
      }),
    );
  }
  if (skipped) warnings.push(`${skipped} malformed comment${skipped === 1 ? " was" : "s were"} ignored.`);
  if (truncated)
    warnings.push(
      `Only the first ${COMMENT_LIMITS.threads} comment threads and ${COMMENT_LIMITS.messages} comments were read.`,
    );
  if (!threads.length) return undefined;
  return threads.sort((a, b) => byTimeThenId({ ...a.messages[0], id: a.id }, { ...b.messages[0], id: b.id }));
}

/** The messages still to be read. A thread without any is only a record for merging, and shown nowhere. */
export const saidIn = (t: CommentThread) => t.messages.filter((m) => !m.deleted);
/** The threads people see. */
export const shownThreads = (comments: readonly CommentThread[] | undefined): CommentThread[] =>
  (comments ?? []).filter((t) => t.messages.some((m) => !m.deleted));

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
