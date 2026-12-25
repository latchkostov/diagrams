import { fromFlow, toFlow } from "../canvas/convert";
import { withCatalogs } from "../i18n/surfaces";
import {
  DIAGRAMS_CHANGED,
  ENTRY_PREFIX,
  getDiagramIdentity,
  NEARLY_FULL,
  STORAGE_BUDGET,
  storageUsage,
  TUTORIAL_SLUG,
} from "../lib/diagramIO";
import { safeStorage } from "../lib/storage";
import { sameStructure } from "../model/diagramDiff";
import type { DiagramFile } from "../model/types";
import { isOff } from "./db";
import { forgetting, saves, type Save } from "./hook";
import { BREAK, CAUSES, WORK, type Cause } from "./plan";
import {
  bare,
  keep,
  mustForget,
  mayKeep,
  putVersionsBack,
  slugsWithVersions,
  takeVersions,
  type Kept,
  type Offer,
  type Taken,
} from "./store";

// When a version is kept (docs/research/version-history.md): at a save, of what it's about to overwrite. This module loads
// with the first save (./hook.ts). Deciding reads one small record; everything else waits until the browser is idle.

// ---------------------------------------------------------------- deciding

interface Diagram {
  /** When this tab last offered a version of it, or first saved it. */
  offered: number;
  /** The last change was AI's: its run goes on until a person edits or takes a break. */
  ai: boolean;
  /** Another tab has saved it since this one did. */
  elsewhere: boolean;
}
const diagrams = new Map<string, Diagram>();

interface Change {
  cause: "ai" | "restore";
  before: DiagramFile;
}
/** By document: what AI or a restore changed since its last save. The document's next save takes it, or drops it. */
const changes = new Map<string, Change[]>();

/**
 * The edit just made is AI's, or a restore: the save of this document that follows keeps `before`. Call it right after
 * the edit. Nothing waits for a save that won't come: an edit that changed nothing, or that a room refused.
 */
export function changedBy(
  cause: Change["cause"],
  documentId: string | undefined,
  before: DiagramFile,
  after: DiagramFile,
): void {
  if (!documentId || documentId === getDiagramIdentity(TUTORIAL_SLUG)) return;
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const waiting = changes.get(documentId) ?? [];
  // Several AI edits before one save: the state before the first.
  if (cause === "ai" && waiting.at(-1)?.cause === "ai") return;
  changes.set(documentId, [...waiting, { cause, before }]);
}

// The reason for a version that a save passed on: it changed only what no version has, so it replaced nothing. In
// storage, for the diagram's next save may be after a reload, or in another tab.
const OWED = "diagrams.version-owed.v1:";
type Owed = Pick<Offer, "cause" | "soon" | "at">;
function takeOwed(slug: string): Owed | undefined {
  const text = safeStorage.getItem(OWED + slug);
  if (text === null) return undefined;
  safeStorage.removeItem(OWED + slug);
  try {
    const { cause, soon, at } = JSON.parse(text) as Partial<Owed>;
    if (cause && CAUSES.includes(cause) && Number.isFinite(at)) return { cause, soon: !!soon, at: at! };
  } catch {
    // Damaged: as if nothing were due.
  }
  return undefined;
}

/**
 * Whether two states of a diagram are one version: only its review comments, or what's collapsed, differ. As the canvas
 * writes them: the first save of an opened file fills in what the file leaves out.
 */
function sameVersion(a: Offer["content"] | null, b: DiagramFile | null): boolean {
  const [before, after] = [a && bare(a), b && bare(b)];
  if (!before || !after || before.nodes.length !== after.nodes.length) return false;
  try {
    return sameStructure(asSaved(before), asSaved(after));
  } catch {
    return false;
  }
}
const asSaved = (d: DiagramFile) => {
  const { meta, nodes, edges } = toFlow(d);
  return fromFlow(meta, nodes, edges);
};

interface Entry {
  createdAt?: number;
  updatedAt?: number;
  nodes?: number;
}
const parsed = (text: string | null | undefined): Entry => {
  try {
    return (JSON.parse(text ?? "") as Entry | null) ?? {};
  } catch {
    return {};
  }
};

function watch({ slug, documentId, next, stored, cleared, was }: Save): void {
  const read = (part: 0 | 1 | 2) => (was ? was[part] : stored(part));
  const now = Date.now();
  const entry = parsed(read(2));
  const known = diagrams.get(slug);
  // Asked only when something waits: finding the document's identity parses it.
  const id = changes.size ? (documentId ?? getDiagramIdentity(slug)) : "";
  const mine = changes.get(id);
  changes.delete(id);
  // Either way round: the clock may have been set back.
  const pause = Math.abs(now - (entry.updatedAt ?? now)) >= BREAK;
  const nodes = entry.nodes ?? 0;
  // From when it was last edited.
  const at = entry.updatedAt ?? now;
  const overwritten = () => read(0) ?? read(1);
  const keepOne = (o: Omit<Offer, "slug" | "content">, content: Offer["content"] | null) =>
    content && offer({ slug, content, ...o });

  const owed = takeOwed(slug);
  if (mine && !cleared) {
    if (known?.elsewhere) keepOne({ cause: "tab", at }, overwritten());
    // A run of AI changes that already has its version needs no other.
    let ai = !!known?.ai && !pause && !known.elsewhere && (!owed || owed.cause === "work");
    for (const { cause, before } of mine) {
      if (cause === "restore" || !ai) keepOne({ cause, at: now }, before);
      ai = cause === "ai";
    }
    diagrams.set(slug, { offered: now, ai, elsewhere: false });
    return;
  }
  let cause: Cause | undefined;
  let soon = false;
  if (cleared) cause = "cleared";
  else if (known?.elsewhere) cause = "tab";
  else if (nodes - (next?.nodes.length ?? nodes) >= Math.max(5, nodes / 2)) cause = "deletion";
  else if (!known && read(0) === null) cause = "opened";
  else if (pause) cause = "break";
  else if (!known || Math.abs(now - known.offered) >= WORK) {
    cause = "work";
    // The first save here says nothing about when the last version was kept, unless another tab saved the diagram
    // after this page was opened: then this save overwrites it.
    soon = !known && !(entry.updatedAt! > performance.timeOrigin && entry.updatedAt !== entry.createdAt);
  }
  let why: Owed | undefined = cause && { cause, soon, at };
  // What was due already is about the same state, from when it was last edited rather than talked about.
  if (owed && !cleared) {
    if (!cause || cause === "work" || (cause !== "deletion" && owed.cause !== "work")) why = owed;
    else why = { cause, soon, at: owed.at };
  }
  if (!cleared && (why || known?.ai) && sameVersion(overwritten(), next)) {
    if (why && mayKeep(slug)) safeStorage.setItem(OWED + slug, JSON.stringify(why));
    return;
  }
  diagrams.set(slug, {
    offered: why || !known ? now : known.offered,
    ai: false,
    elsewhere: false,
  });
  if (why) keepOne(why, overwritten());
}

// ---------------------------------------------------------------- handing it to storage

const waiting: Offer[] = [];
/** Reads and writes one after the other: a deletion never overtakes the version it has to delete. */
let work: Promise<unknown> = Promise.resolve();
const next = <T>(run: () => Promise<T>): Promise<T> => {
  const mine = work.then(run);
  work = mine.catch(() => {});
  return mine;
};

function offer(o: Offer): void {
  waiting.push(o);
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => void keepWaiting(), { timeout: 2000 });
  else setTimeout(() => void keepWaiting(), 200);
}

let said = false;
function sayFull(kept: Kept): void {
  if (kept !== "no-room" || said) return;
  said = true;
  void withCatalogs(["compare"], import("./notices"))
    .then((m) => m.sayNoRoom())
    .catch(() => {});
}

function keepWaiting(): Promise<void> {
  return next(async () => {
    for (let o = waiting[0]; o; o = waiting[0]) {
      sayFull(await keep(o));
      waiting.shift();
      if (!waiting.some((w) => w.slug === o.slug)) safeStorage.removeItem(ASIDE + o.slug);
    }
  });
}

/** Everything offered so far is in storage: before a list is read. */
export const settled = async (): Promise<void> => {
  await keepWaiting();
  await forget();
};

/** A version the person asks for. */
export async function saveVersion(slug: string, content: DiagramFile, name: string): Promise<Kept> {
  // First what was offered before it: the list is in the order of keeping.
  await keepWaiting();
  return next(() =>
    keep({ slug, content, name: name.trim() || undefined, named: true, cause: "saved", at: Date.now() }),
  );
}

// The page can go before the browser was idle. What still waits is put aside in localStorage, which is written at once,
// and kept the next time this module loads. Only with room to spare: the diagrams' own space comes first.
const ASIDE = "diagrams.version-aside.v1:";

function putAside(): void {
  for (const slug of new Set(waiting.map((o) => o.slug))) {
    const key = ASIDE + slug;
    if (!mayKeep(slug) || safeStorage.getItem(key) !== null) continue;
    // As it would be kept: what no version has isn't written here either.
    const text = JSON.stringify(
      waiting.flatMap((o) => {
        const content = o.slug === slug && bare(o.content);
        return content ? { ...o, content } : [];
      }),
    );
    if (storageUsage().used + text.length < NEARLY_FULL * STORAGE_BUDGET) safeStorage.setItem(key, text);
  }
}

function takeAside(): void {
  for (const key of safeStorage.keys()) {
    if (!key.startsWith(ASIDE)) continue;
    try {
      const aside = JSON.parse(safeStorage.getItem(key) ?? "") as Offer[];
      if (!aside.every((o) => o.slug === key.slice(ASIDE.length) && Number.isFinite(o.at))) throw new Error("aside");
      for (const o of aside) offer({ ...o, soon: false });
    } catch {
      safeStorage.removeItem(key);
    }
  }
}

// ---------------------------------------------------------------- forgetting

/** Versions of diagrams deleted or made private in this page, for as long as it's open: Undo brings them back. */
const held = new Map<string, Taken[]>();

/** Deleted diagrams' and private ones' versions go; what has been undone comes back. */
function forget(): Promise<void> {
  return next(async () => {
    const mark = safeStorage.getItem(forgetting.MARK);
    for (const key of safeStorage.keys())
      for (const prefix of [ASIDE, OWED])
        if (key.startsWith(prefix) && mustForget(key.slice(prefix.length))) safeStorage.removeItem(key);
    for (const slug of await slugsWithVersions()) {
      if (!mustForget(slug)) continue;
      const taken = await takeVersions((row) => row.slug === slug);
      held.set(slug, [...(held.get(slug) ?? []), ...taken]);
      // Not about one that an earlier visit, or another tab, made private.
      if (taken.length && !isGone(slug) && forgetting.asked.has(slug))
        void withCatalogs(["compare"], import("./notices"))
          .then((m) => m.sayPrivate(taken.length))
          .catch(() => {});
    }
    for (const [slug, taken] of held)
      if (mayKeep(slug)) {
        await putVersionsBack(taken);
        held.delete(slug);
      }
    // Unless another diagram was deleted or made private meanwhile: its turn comes next.
    if (safeStorage.getItem(forgetting.MARK) !== mark) return;
    forgetting.waiting = false;
    if (mark !== null) safeStorage.removeItem(forgetting.MARK);
  });
}
/** In the background: a failure is said when the person asked for it, unless this browser can't have kept anything. */
const forgetNow = () =>
  void forget().catch((error: unknown) => {
    if (!isOff(error)) forgetting.failed();
  });
/** Deleted, rather than private. */
const isGone = (slug: string) => !safeStorage.getItem(ENTRY_PREFIX + slug);

// ---------------------------------------------------------------- the page

if (typeof window !== "undefined") {
  window.addEventListener(DIAGRAMS_CHANGED, (e) => {
    // An ordinary save (only a thumbnail and a time changed) says so.
    if ((e as CustomEvent<boolean>).detail !== false) forgetNow();
  });
  window.addEventListener("storage", (e) => {
    const known = e.key?.startsWith(ENTRY_PREFIX) && diagrams.get(e.key.slice(ENTRY_PREFIX.length));
    if (known) known.elsewhere = true;
  });
  // Both: which comes first, and whether the canvas has saved by then, differs between browsers.
  window.addEventListener("pagehide", putAside);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") putAside();
  });
}
takeAside();
saves.watch = watch;
saves.flushed = (...documentIds) => documentIds.forEach((id) => id && changes.delete(id));
saves.early.splice(0).forEach(watch);
forgetNow();
