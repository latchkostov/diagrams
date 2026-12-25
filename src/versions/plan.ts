// Which versions to keep: pure rules over what is there and what's offered (docs/research/version-history.md).

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Without an edit for this long, the next one starts a new session. */
export const BREAK = 10 * MINUTE;
/** While somebody works, a version this often. */
export const WORK = 15 * MINUTE;

export type Cause = "opened" | "break" | "work" | "ai" | "deletion" | "restore" | "tab" | "cleared" | "saved";
export const CAUSES: readonly Cause[] = [
  "opened",
  "break",
  "work",
  "ai",
  "deletion",
  "restore",
  "tab",
  "cleared",
  "saved",
];

export interface VersionRow {
  /** Counts up, so it is the order of keeping whatever the clock says. */
  id: number;
  slug: string;
  /** When the diagram was like this (ms). */
  at: number;
  cause: Cause;
  /** Saved or named by the person: never thinned out. */
  named?: boolean;
  name?: string;
  bytes: number;
  /** Of the diagram, whatever it opens collapsed. */
  hash: string;
  /** The entry's format. A newer app's is listed, and can't be read here. */
  v: number;
}
export type Candidate = Omit<VersionRow, "id">;

export interface Limits {
  bytes: number;
  namedBytes: number;
  rows: number;
  /** Automatic versions of one diagram. */
  perDiagram: number;
}
export const LIMITS: Limits = { bytes: 40_000_000, namedBytes: 30_000_000, rows: 5_000, perDiagram: 200 };

/** The stretch of time that keeps one automatic version; undefined: all of them stay. */
function bucket(at: number, now: number): string | undefined {
  // In the person's own days, so a day's last version is how the day ended. A date ahead of the clock counts as today.
  const day = Math.floor((at - new Date(at).getTimezoneOffset() * MINUTE) / DAY);
  const age = now - at;
  if (age < 2 * DAY) return undefined;
  if (age < 60 * DAY) return `d${day}`;
  if (age < 365 * DAY) return `w${Math.floor(day / 7)}`;
  return `m${Math.floor(day / 30)}`;
}

/** The automatic versions of one diagram that time has made superfluous, `rows` newest first. */
function outdated(rows: readonly VersionRow[], now: number, limits: Limits): VersionRow[] {
  const seen = new Set<string>();
  let kept = 0;
  return rows.filter((row) => {
    if (row.named) return false;
    const b = bucket(row.at, now);
    if (kept && ((b && seen.has(b)) || kept >= limits.perDiagram)) return true;
    if (b) seen.add(b);
    kept++;
    return false;
  });
}

export type Plan = { keep: true; remove: number[] } | { keep: false; why: "same" | "soon" | "full" };

const sum = (rows: readonly Candidate[]) => rows.reduce((n, r) => n + r.bytes, 0);
const newestFirst = (a: VersionRow, b: VersionRow) => b.id - a.id;

/**
 * What keeping `offer` takes: which versions go so that the limits hold. `all` is every diagram's. `soon` lets a
 * version that comes with nothing but time (`work`) be left out when the last one is recent.
 */
export function plan(
  all: readonly VersionRow[],
  offer: Candidate & { soon?: boolean },
  now: number,
  limits: Limits = LIMITS,
): Plan {
  const own = all.filter((r) => r.slug === offer.slug).sort(newestFirst);
  const newest = own[0] as VersionRow | undefined;
  if (newest && !offer.named) {
    if (newest.hash === offer.hash) return { keep: false, why: "same" };
    // Either way round: a clock set back mustn't stop the history until it has caught up.
    const since = Math.abs(offer.at - newest.at);
    if ((offer.soon && since < WORK) || (offer.cause === "tab" && newest.cause === "tab" && since < MINUTE))
      return { keep: false, why: "soon" };
  }
  if (offer.named && sum(all.filter((r) => r.named)) + offer.bytes > limits.namedBytes)
    return { keep: false, why: "full" };

  const id = Infinity;
  const gone = new Set<number>();
  for (const row of outdated([{ ...offer, id }, ...own], now, limits)) gone.add(row.id);
  // Then the budget everyone shares: the oldest automatic ones, each diagram's newest last.
  const left = [...all.filter((r) => !gone.has(r.id))].sort(newestFirst);
  const heads = new Set<string>([offer.slug]);
  const spare: VersionRow[] = [];
  const last: VersionRow[] = [];
  for (const row of left) {
    const head = !heads.has(row.slug);
    heads.add(row.slug);
    if (!row.named) (head ? last : spare).push(row);
  }
  let bytes = sum(left) + offer.bytes;
  let rows = left.length + 1;
  for (const row of [...spare.reverse(), ...last.reverse()]) {
    if (bytes <= limits.bytes && rows <= limits.rows) break;
    gone.add(row.id);
    bytes -= row.bytes;
    rows--;
  }
  if (bytes > limits.bytes || rows > limits.rows) return { keep: false, why: "full" };
  gone.delete(id);
  return { keep: true, remove: [...gone] };
}

/** The browser is out of room: the older half of the automatic versions, whichever diagram they're from. */
export const olderHalf = (all: readonly VersionRow[]): number[] => {
  const spare = all.filter((r) => !r.named).sort(newestFirst);
  return spare.slice(Math.floor(spare.length / 2)).map((r) => r.id);
};
