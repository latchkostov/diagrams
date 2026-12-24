import type { DiagramFile } from "../model/types";
import { AI_THREAD_PREFIX } from "./aiThreadKey";
import { safeStorage } from "./storage";
import {
  _io,
  copyTitle,
  createLibraryDiagram,
  getAutosave,
  getCurrent,
  getDiagramIdentity,
  getOriginal,
  isLibrarySlug,
  LIBRARY_KEY,
  OPEN_LIBRARY,
  UNTITLED,
  type DocumentSession,
} from "./diagramIO";
import { notify } from "../interop/ui/toast";

/** Roughly what browsers give a site (5M UTF-16 characters in Chrome, Firefox and Safari). */
export const STORAGE_BUDGET = 5_000_000;
/** Above this share of the budget the user is warned (once per session) and the library shows a meter. */
export const NEARLY_FULL = 0.8;

export function storageUsage(): { used: number; budget: number; ratio: number } {
  let used = 0;
  for (const k of safeStorage.keys()) used += k.length + (safeStorage.getItem(k)?.length ?? 0);
  return { used, budget: STORAGE_BUDGET, ratio: used / STORAGE_BUDGET };
}

let fullWarned = false;

/** Tells the user (once per session) when localStorage is close to the browser's storage limit. */
export function warnIfNearlyFull(): boolean {
  if (fullWarned) return false;
  const { ratio } = storageUsage();
  if (ratio < NEARLY_FULL) return false;
  fullWarned = true;
  notify(
    `Your diagrams use ${Math.min(100, Math.round(ratio * 100))}% of this browser's storage. Delete or export ones you don't need, so new edits can be saved.`,
    {
      kind: "error",
      duration: 12_000,
      action: {
        label: "Your diagrams",
        run: () => window.dispatchEvent(new Event(OPEN_LIBRARY)),
        testId: "storage-warning-open",
      },
    },
  );
  return true;
}

// Library dialog operations (rename, duplicate, delete, persistAutosave). Kept in their own module so
// App.tsx loads them alongside the lazy LibraryDialog instead of bundling them at startup.

function retireLegacyIndex(): void {
  if (!safeStorage.getItem(LIBRARY_KEY)) return;
  const rows = _io.readLegacyIndex();
  if (!rows.length) return;
  for (const e of rows) {
    if (_io.isDeleted(e.slug) || safeStorage.getItem(_io.entryKey(e.slug)) !== null) continue;
    _io.writeEntry(e);
    if (_io.isDeleted(e.slug)) safeStorage.removeItem(_io.entryKey(e.slug));
  }
  _io.writeIndex([]);
}

/**
 * Awaits persistence confirmation (IndexedDB commit or localStorage write) before a destructive or
 * copy library action runs, so a failed flush aborts without losing edits.
 */
export async function persistAutosave(slug: string, d: DiagramFile | null, identity?: string): Promise<boolean> {
  const prep = _io.prepareAutosave(slug, d, identity, true);
  if (typeof prep === "boolean") return prep;
  const idb = _io.getIdb();
  const ok =
    prep.payload !== null
      ? idb && _io.isMigratedDocKey(prep.key)
        ? await idb.setAsync(prep.key, prep.payload)
        : safeStorage.setItem(prep.key, prep.payload)
      : _io.removeRaw(prep.key);
  if (!ok) return false;
  if (isLibrarySlug(prep.slug)) _io.touchEntry(prep.slug, d ?? getOriginal(prep.slug));
  return true;
}

/** Duplicates an entry (its latest content, extension fields included) and returns the copy's slug. */
export function duplicateLibraryDiagram(slug: string): string {
  const current = getCurrent(slug);
  if (!current) throw new Error("That diagram couldn't be read.");
  const taken = _io.readIndex().map((e) => e.title);
  return createLibraryDiagram({ ...current, title: copyTitle(current.title, taken) }, undefined, undefined, {
    sourceSlug: slug,
  });
}

/** Renames an entry that isn't open (an open diagram is renamed through its canvas, as an undoable edit). */
export function renameLibraryDiagram(slug: string, title: string): void {
  const key = _io.slotKey(slug);
  const next = title.trim() || UNTITLED;
  const stored = key ? _io.read<Partial<DocumentSession>>(key) : undefined;
  const original = getOriginal(slug);
  if (!key || !original) throw new Error("That diagram couldn't be read.");
  const edits = getAutosave(slug);
  const renamed = { ...original, title: next };
  const current = { ...(edits ?? original), title: next };
  const entry = _io.readIndex().find((e) => e.slug === slug);
  const writes: [string, string][] = [
    [key, JSON.stringify(stored?.sessionFormat === _io.SESSION_FORMAT ? { ...stored, diagram: renamed } : renamed)],
  ];
  if (edits)
    writes.push([
      _io.AUTOSAVE_PREFIX + slug,
      JSON.stringify(
        getDiagramIdentity(slug).startsWith("legacy:")
          ? current
          : {
              sessionFormat: _io.SESSION_FORMAT,
              sessionId: getDiagramIdentity(slug),
              diagram: current,
            },
      ),
    ]);
  writes.push([
    _io.entryKey(slug),
    JSON.stringify(_io.summarize(slug, current, Date.now(), entry?.createdAt, _io.flagsOf(entry))),
  ]);
  _io.commitWrites(writes);
  _io.changed();
}

/** Deletes an entry and returns an Undo that puts it back exactly (document, edits, destination). */
export function deleteLibraryDiagram(slug: string): () => boolean {
  const key = _io.slotKey(slug);
  if (!key) throw new Error("Only your own diagrams can be deleted.");
  const doc = _io.getRaw(key);
  const autosave = _io.getRaw(_io.AUTOSAVE_PREFIX + slug);
  const entries = _io.readIndex();
  const indexed = entries.find((e) => e.slug === slug);
  const current = getCurrent(slug);
  const entry =
    indexed && current ? _io.summarize(slug, current, Date.now(), indexed.createdAt, _io.flagsOf(indexed)) : indexed;
  const memory = _io.memoryTargets.get(slug);
  const idb = _io.getIdb();
  const persistedHandle = idb?.getHandle(slug);
  const threadKey = AI_THREAD_PREFIX + getDiagramIdentity(slug);
  const thread = safeStorage.getItem(threadKey);
  if (!safeStorage.setItem(_io.deletedKey(slug), JSON.stringify({ slug, deleted: true })))
    throw new Error(_io.STORAGE_FULL);
  if (idb) {
    idb.stage([
      [key, null],
      [_io.AUTOSAVE_PREFIX + slug, null],
    ]);
  } else {
    safeStorage.removeItem(key);
    safeStorage.removeItem(_io.AUTOSAVE_PREFIX + slug);
  }
  safeStorage.removeItem(_io.entryKey(slug));
  safeStorage.removeItem(threadKey);
  retireLegacyIndex();
  _io.memoryTargets.delete(slug);
  idb?.deleteHandle(slug);
  _io.changed();
  return () => {
    try {
      const writes: [string, string | null][] = [];
      if (doc !== null) writes.push([key, doc]);
      if (autosave !== null) writes.push([_io.AUTOSAVE_PREFIX + slug, autosave]);
      if (thread !== null) writes.push([threadKey, thread]);
      if (entry) writes.push([_io.entryKey(slug), JSON.stringify(entry)]);
      writes.push([_io.deletedKey(slug), null]);
      _io.commitWrites(writes);
      if (memory) _io.memoryTargets.set(slug, memory);
      if (persistedHandle) _io.getIdb()?.setHandle(slug, persistedHandle.sessionId, persistedHandle.target);
      _io.changed();
      return true;
    } catch {
      return false;
    }
  };
}
