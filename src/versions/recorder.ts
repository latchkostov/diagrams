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
import type { DiagramFile } from "../model/types";
import { saves, type Save } from "./hook";
import { BREAK, WORK, type Cause } from "./plan";
import {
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
let change: { cause: Cause; documentId: string; before: DiagramFile } | undefined;

/** The edit just made is AI's, or a restore: the save that follows keeps `before`. Call it right after the edit. */
export function changedBy(cause: "ai" | "restore", documentId: string | undefined, before: DiagramFile): void {
  if (documentId && documentId !== getDiagramIdentity(TUTORIAL_SLUG)) change = { cause, documentId, before };
}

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

function watch({ slug, next, stored, cleared, was }: Save): void {
  const read = (part: 0 | 1 | 2) => (was ? was[part] : stored(part));
  const now = Date.now();
  const entry = parsed(read(2));
  const known = diagrams.get(slug);
  const mine = change && (!entry.updatedAt || getDiagramIdentity(slug) === change.documentId) ? change : undefined;
  change = undefined;
  // Either way round: the clock may have been set back.
  const pause = Math.abs(now - (entry.updatedAt ?? now)) >= BREAK;
  const nodes = entry.nodes ?? 0;

  let cause: Cause | undefined;
  let soon = false;
  if (cleared) cause = "cleared";
  else if (mine) cause = mine.cause === "ai" && known?.ai && !pause && !known.elsewhere ? undefined : mine.cause;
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
  diagrams.set(slug, {
    offered: cause || !known ? now : known.offered,
    ai: mine?.cause === "ai",
    elsewhere: false,
  });
  const content = cause && (mine?.before ?? read(0) ?? read(1));
  // A break or another tab's save: from when it was last edited. Before a change: from now.
  if (cause && content) offer({ slug, cause, soon, content, at: mine ? now : (entry.updatedAt ?? now) });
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
      safeStorage.removeItem(ASIDE + o.slug);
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
  for (const o of waiting) {
    const key = ASIDE + o.slug;
    if (!mayKeep(o.slug) || safeStorage.getItem(key) !== null) continue;
    const text = JSON.stringify(o);
    if (storageUsage().used + text.length < NEARLY_FULL * STORAGE_BUDGET) safeStorage.setItem(key, text);
  }
}

function takeAside(): void {
  for (const key of safeStorage.keys()) {
    if (!key.startsWith(ASIDE)) continue;
    try {
      const o = JSON.parse(safeStorage.getItem(key) ?? "") as Offer;
      if (o.slug !== key.slice(ASIDE.length) || !Number.isFinite(o.at)) throw new Error("aside");
      offer({ ...o, soon: false });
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
    for (const key of safeStorage.keys())
      if (key.startsWith(ASIDE) && mustForget(key.slice(ASIDE.length))) safeStorage.removeItem(key);
    for (const slug of await slugsWithVersions()) {
      if (!mustForget(slug)) continue;
      const taken = await takeVersions((row) => row.slug === slug);
      held.set(slug, [...(held.get(slug) ?? []), ...taken]);
      if (taken.length && !isGone(slug))
        void withCatalogs(["compare"], import("./notices"))
          .then((m) => m.sayPrivate(taken.length))
          .catch(() => {});
    }
    for (const [slug, taken] of held)
      if (mayKeep(slug)) {
        await putVersionsBack(taken);
        held.delete(slug);
      }
  });
}
/** Deleted, rather than private. */
const isGone = (slug: string) => !safeStorage.getItem(ENTRY_PREFIX + slug);

// ---------------------------------------------------------------- the page

if (typeof window !== "undefined") {
  window.addEventListener(DIAGRAMS_CHANGED, (e) => {
    // An ordinary save (only a thumbnail and a time changed) says so.
    if ((e as CustomEvent<boolean>).detail !== false) void forget().catch(() => {});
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
saves.early.splice(0).forEach(watch);
void forget().catch(() => {});
