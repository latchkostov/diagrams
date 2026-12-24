import type { KeyValueStorage, LibraryStore, StoredFileHandle } from "./libraryDb";
import type { FileHandle } from "../interop/files";
import { _io, ADOPT_RETIRED_LOCK, DEVICE_PROVIDER, SHARED_SLUG, type DocPersistence } from "./diagramIO";
import { onClearDevice, safeStorage, sharedWritesAllowed } from "./storage";

// Runtime cache and write-through bridge between synchronous diagramIO calls and IndexedDB.
//
// - When IndexedDB is available (normal browser sessions), document bodies and device file handles
//   are stored in IndexedDB (`livediagrams-library-v1`) and cached in memory so rendering, autosave,
//   and pagehide flushes stay synchronous.
// - When IndexedDB is unavailable or blocked (private browsing, restricted environments, Node unit
//   tests), `store` remains `undefined` and every read/write falls back to localStorage transparently.
// - Stubbed out of the read-only interactive viewer bundle in scripts/interactive-viewer.ts so zero
//   bytes of IndexedDB or migration code enter the viewer or agent skill zip.

export const MIGRATE_LOCK = "livediagrams-idb-migrate";

let store: LibraryStore | undefined;
let docCache = new Map<string, string>();
let handleCache = new Map<string, StoredFileHandle>();
const pendingWrites = new Set<Promise<void>>();
let initPromise: Promise<boolean> | undefined;
let unsubscribeClear: (() => void) | undefined;
let unsubscribeStorage: (() => void) | undefined;
let writeErrorHandler: ((error: unknown) => void) | undefined;

export type { LibraryStore, StoredFileHandle };

export function isIdbActive(): boolean {
  return store !== undefined;
}

export function setWriteErrorHandler(handler: ((error: unknown) => void) | undefined): void {
  writeErrorHandler = handler;
}

function trackWrite(promise: Promise<void>, onError?: (error: unknown) => void): void {
  const tracked = promise.then(
    () => {},
    (error) => {
      if (!(error instanceof Error && error.name === "LibraryWipedError")) {
        (onError ?? writeErrorHandler)?.(error);
      }
    },
  );
  pendingWrites.add(tracked);
  void tracked.finally(() => pendingWrites.delete(tracked));
}

function closeActiveStore(): void {
  const current = store;
  store = undefined;
  if (current) {
    try {
      current.close();
    } catch {
      // Ignore close errors during wipe or teardown.
    }
  }
}

const backend: DocPersistence = {
  get: getStoredDoc,
  set: (key, value, onError) => {
    const ok = setStoredDoc(key, value, onError ? { onError } : undefined);
    if (key === _io.SHARED_KEY) safeStorage.setItem(SHARED_META_KEY, String(Date.now()));
    return ok;
  },
  setAsync: setStoredDocAsync,
  remove: (key) => {
    const ok = removeStoredDoc(key);
    if (key === _io.SHARED_KEY) safeStorage.removeItem(SHARED_META_KEY);
    return ok;
  },
  stage: stageStoredDocs,
  getHandle: (slug) => {
    const rec = getPersistedFileHandle(slug);
    if (!rec) return undefined;
    return {
      sessionId: rec.sessionId,
      target: {
        providerId: DEVICE_PROVIDER,
        ref: rec.handle,
        name: rec.name,
        ...(typeof rec.savedAt === "number" && Number.isFinite(rec.savedAt) ? { savedAt: rec.savedAt } : {}),
      },
    };
  },
  setHandle: (slug, sessionId, target) =>
    setPersistedFileHandle({
      slug,
      sessionId,
      handle: target.ref as FileHandle,
      name: target.name,
      ...(typeof target.savedAt === "number" && Number.isFinite(target.savedAt) ? { savedAt: target.savedAt } : {}),
    }),
  deleteHandle: deletePersistedFileHandle,
  has: hasCachedDoc,
  refresh: refreshKeysFromIdb,
  flush: flushLibraryWrites,
};

const SHARED_META_KEY = "diagrams.shared-meta.v1";

function installCrossTabRefresh(): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    const key = event.key;
    if (!store || !key) return;
    if (key === SHARED_META_KEY || key === _io.SHARED_KEY) {
      void refreshKeysFromIdb(SHARED_SLUG, [_io.SHARED_KEY, _io.AUTOSAVE_PREFIX + SHARED_SLUG]).then(() =>
        _io.changed(),
      );
      return;
    }
    if (key.startsWith(_io.ENTRY_PREFIX) || key.startsWith(_io.DELETED_PREFIX)) {
      const slug = key.slice(key.startsWith(_io.ENTRY_PREFIX) ? _io.ENTRY_PREFIX.length : _io.DELETED_PREFIX.length);
      const docKey = _io.slotKey(slug);
      if (docKey) void refreshKeysFromIdb(slug, [docKey, _io.AUTOSAVE_PREFIX + slug]).then((u) => u && _io.changed());
    }
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener?.("storage", onStorage);
}

/**
 * Opens IndexedDB, runs one-time migration of legacy localStorage documents, and hydrates the
 * in-memory caches. Safe to call multiple times (returns the shared promise). Resolves to `true`
 * when IndexedDB is active and `false` when falling back to localStorage.
 */
export function initLibraryStorage(
  opts: { store?: LibraryStore; storage?: KeyValueStorage; force?: boolean } = {},
): Promise<boolean> {
  if (initPromise && !opts.force) return initPromise;
  setWriteErrorHandler(() => _io.warnAutosave());
  const run = async (): Promise<boolean> => {
    const storage = opts.storage ?? safeStorage;
    const { migrateLocalStorageDocuments, openLibraryStore } = await import("./libraryDb");
    const opened = opts.store ?? (await openLibraryStore());
    if (!opened) {
      if (!opts.store) void import("./adoptRetired").then((m) => m.runAdoptRetired(ADOPT_RETIRED_LOCK));
      return false;
    }
    try {
      const migrate = () => migrateLocalStorageDocuments(opened, storage, _io.isMigratedDocKey);
      const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
      if (locks?.request && !opts.store) await locks.request(MIGRATE_LOCK, migrate);
      else await migrate();
      const [docs, handles] = await Promise.all([opened.getAllDocuments(), opened.getAllFileHandles()]);
      docCache = docs;
      handleCache = handles;
      store = opened;
      _io.setIdb(backend);
      unsubscribeStorage?.();
      unsubscribeStorage = installCrossTabRefresh();
      unsubscribeClear?.();
      unsubscribeClear = onClearDevice(closeActiveStore);
      if (!opts.store) void import("./adoptRetired").then((m) => m.runAdoptRetired(ADOPT_RETIRED_LOCK));
      return true;
    } catch {
      try {
        opened.close();
      } catch {
        // Ignore close failure on fallback.
      }
      store = undefined;
      _io.setIdb(undefined);
      if (!opts.store) void import("./adoptRetired").then((m) => m.runAdoptRetired(ADOPT_RETIRED_LOCK));
      return false;
    }
  };
  initPromise = run();
  return initPromise;
}

/** Reads a document key from the IDB cache (falling back to localStorage for unmigrated/fallback keys). */
export function getStoredDoc(key: string): string | null {
  if (store) {
    const cached = docCache.get(key);
    if (cached !== undefined) return cached;
  }
  return safeStorage.getItem(key);
}

/** Writes a document key to IndexedDB (write-through cache) or localStorage in fallback mode. */
export function setStoredDoc(key: string, value: string, opts?: { onError?: (error: unknown) => void }): boolean {
  if (!store) return safeStorage.setItem(key, value);
  if (!sharedWritesAllowed()) return true;
  docCache.set(key, value);
  const current = store;
  trackWrite(
    current.putDocument(key, value).then(() => {
      if (safeStorage.getItem(key) !== null) safeStorage.removeItem(key);
    }),
    opts?.onError,
  );
  return true;
}

/**
 * Writes a document key and waits for the IndexedDB transaction to commit (or localStorage write).
 * Returns `false` if storage refuses (e.g. QuotaExceededError), restoring the cached snapshot.
 */
export async function setStoredDocAsync(key: string, value: string): Promise<boolean> {
  if (!store) return safeStorage.setItem(key, value);
  if (!sharedWritesAllowed()) return true;
  const previous = docCache.get(key);
  docCache.set(key, value);
  try {
    await store.putDocument(key, value);
    if (safeStorage.getItem(key) !== null) safeStorage.removeItem(key);
    return true;
  } catch {
    if (previous === undefined) docCache.delete(key);
    else docCache.set(key, previous);
    return false;
  }
}

/** Removes a document key from IndexedDB (and any leftover localStorage copy). */
export function removeStoredDoc(key: string): boolean {
  if (!store) return safeStorage.removeItem(key);
  if (!sharedWritesAllowed()) return true;
  docCache.delete(key);
  trackWrite(store.deleteDocument(key));
  if (safeStorage.getItem(key) !== null) safeStorage.removeItem(key);
  return true;
}

/**
 * Applies a batch of document writes/deletes in one IndexedDB transaction and returns a rollback
 * function in case subsequent localStorage index writes fail.
 */
export function stageStoredDocs(
  entries: readonly [string, string | null][],
  opts?: { onError?: (error: unknown) => void },
): () => void {
  if (!store || !entries.length) return () => {};
  if (!sharedWritesAllowed()) return () => {};
  const previous: [string, string | null][] = [];
  for (const [key, value] of entries) {
    previous.push([key, docCache.get(key) ?? null]);
    if (value === null) docCache.delete(key);
    else docCache.set(key, value);
  }
  const current = store;
  trackWrite(
    current.putDocuments(entries).then(() => {
      for (const [key] of entries) {
        if (safeStorage.getItem(key) !== null) safeStorage.removeItem(key);
      }
    }),
    opts?.onError,
  );
  return () => {
    for (const [key, old] of previous) {
      if (old === null) docCache.delete(key);
      else docCache.set(key, old);
    }
    trackWrite(current.putDocuments(previous));
  };
}

export function getPersistedFileHandle(slug: string): StoredFileHandle | undefined {
  return handleCache.get(slug);
}

export function setPersistedFileHandle(record: StoredFileHandle): void {
  handleCache.set(record.slug, record);
  if (store && sharedWritesAllowed()) trackWrite(store.putFileHandle(record));
}

export function deletePersistedFileHandle(slug: string): void {
  handleCache.delete(slug);
  if (store && sharedWritesAllowed()) trackWrite(store.deleteFileHandle(slug));
}

/** Whether a document key is already in memory (or in localStorage fallback). */
export function hasCachedDoc(key: string): boolean {
  return !store || docCache.has(key) || safeStorage.getItem(key) !== null;
}

/** Reloads a slug's documents and file handle from IndexedDB (for cross-tab sync or on-demand load). */
export async function refreshKeysFromIdb(slug: string, keys: readonly string[]): Promise<boolean> {
  const current = store;
  if (!current) return false;
  if (pendingWrites.size) await Promise.allSettled([...pendingWrites]);
  let changed = false;
  try {
    const [docs, handle] = await Promise.all([
      Promise.all(keys.map(async (k) => [k, await current.getDocument(k)] as const)),
      current.getFileHandle(slug),
    ]);
    for (const [key, value] of docs) {
      const prev = docCache.get(key);
      if (value === undefined) {
        if (prev !== undefined) {
          docCache.delete(key);
          changed = true;
        }
      } else if (prev !== value) {
        docCache.set(key, value);
        changed = true;
      }
    }
    const prevHandle = handleCache.get(slug);
    if (!handle) {
      if (prevHandle) {
        handleCache.delete(slug);
        changed = true;
      }
    } else if (
      !prevHandle ||
      prevHandle.sessionId !== handle.sessionId ||
      prevHandle.name !== handle.name ||
      prevHandle.savedAt !== handle.savedAt
    ) {
      handleCache.set(slug, handle);
      changed = true;
    }
  } catch {
    // Ignore transient cross-tab read failures.
  }
  return changed;
}

/** Waits for every in-flight IndexedDB write to settle (used by tests and cleanup). */
export async function flushLibraryWrites(): Promise<void> {
  while (pendingWrites.size) {
    await Promise.allSettled([...pendingWrites]);
  }
}

/** Resets module state (unit tests only). */
export function resetLibraryPersistence(): void {
  closeActiveStore();
  _io.setIdb(undefined);
  unsubscribeStorage?.();
  unsubscribeStorage = undefined;
  unsubscribeClear?.();
  unsubscribeClear = undefined;
  docCache = new Map();
  handleCache = new Map();
  pendingWrites.clear();
  initPromise = undefined;
  writeErrorHandler = undefined;
}
