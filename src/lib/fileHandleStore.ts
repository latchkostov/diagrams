import type { FileHandle } from "../interop/files";
import { FileHandleError, writeHandle } from "../interop/fileHandle";
import { sharedWritesAllowed } from "./storage";

// Persists File System Access handles for "Your diagrams" library entries in IndexedDB so
// File ▸ Save (Ctrl+S) keeps writing to the same file across browser sessions.
//
// Safety invariants:
// - Never loaded or awaited at startup: callers import this module lazily on first Save or when
//   the File menu / status needs the remembered name.
// - Every operation is bounded by a timeout (default 3 s) and falls back to "no remembered handle"
//   on any failure (hung open, blocked, versionchange, close, quota or private-mode refusal).
// - Handles are bound to the document's sessionId: a replaced or duplicated diagram never inherits
//   another document's file handle.
// - Reads and deletes abort upgrade when oldVersion === 0 so they never create an empty database
//   when the user has never saved a local file.
// - Clear everything on this device (./clearDevice.ts) wipes the database and rejects if the wipe
//   fails so the dialog reports it rather than silently succeeding.

export const FILE_HANDLES_DB = "livediagrams-handles-v1";
export const FILE_HANDLES_DB_VERSION = 1;
export const FILE_HANDLES_STORE = "fileHandles";
export const HANDLE_DB_TIMEOUT_MS = 3_000;
const WIPE_TIMEOUT_MS = 10_000;

export interface StoredFileHandle {
  slug: string;
  sessionId: string;
  handle: FileHandle;
  name: string;
  savedAt?: number;
}

export interface HandleStoreOptions {
  factory?: IDBFactory;
  timeoutMs?: number;
}

interface CacheEntry {
  db?: IDBDatabase;
  opening?: Promise<IDBDatabase | null>;
}

const cache = new WeakMap<IDBFactory, CacheEntry>();

function defaultFactory(): IDBFactory | undefined {
  try {
    return typeof indexedDB === "undefined" ? undefined : indexedDB;
  } catch {
    return undefined;
  }
}

function dropCached(factory: IDBFactory, expected?: IDBDatabase): void {
  const entry = cache.get(factory);
  if (!entry) return;
  if (expected && entry.db && entry.db !== expected) return;
  cache.delete(factory);
}

/** Closes and drops any cached connection for this factory (reopens lazily on next use). */
export function closeFileHandleDb(factory: IDBFactory | undefined = defaultFactory()): void {
  if (!factory) return;
  const entry = cache.get(factory);
  cache.delete(factory);
  try {
    entry?.db?.close();
  } catch {
    // Already closed.
  }
}

function openHandleDb(
  factory: IDBFactory,
  opts: { create: boolean; waitIfBlocked?: boolean; timeoutMs: number },
): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let abortedMissing = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("file-handles-timeout"));
    }, opts.timeoutMs);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    let request: IDBOpenDBRequest;
    try {
      request = factory.open(FILE_HANDLES_DB, FILE_HANDLES_DB_VERSION);
    } catch (err) {
      finish(() => reject(err));
      return;
    }

    request.onupgradeneeded = (event) => {
      if (settled) {
        try {
          request.transaction?.abort();
        } catch {
          // Ignore late abort errors.
        }
        return;
      }
      const db = request.result;
      if (!opts.create && event.oldVersion === 0) {
        abortedMissing = true;
        try {
          request.transaction?.abort();
        } catch {
          // Fallback: onerror/onsuccess will settle.
        }
        return;
      }
      if (!db.objectStoreNames.contains(FILE_HANDLES_STORE)) {
        db.createObjectStore(FILE_HANDLES_STORE, { keyPath: "slug" });
      }
    };

    request.onerror = () => {
      if (abortedMissing) {
        finish(() => resolve(null));
        return;
      }
      finish(() => reject(request.error ?? new Error("file-handles-open")));
    };

    if (!opts.waitIfBlocked) {
      request.onblocked = () => finish(() => reject(new Error("file-handles-blocked")));
    }

    request.onsuccess = () => {
      const db = request.result;
      if (settled || abortedMissing) {
        try {
          db.close();
        } catch {
          // Ignore close errors.
        }
        if (abortedMissing) finish(() => resolve(null));
        return;
      }
      if (!db.objectStoreNames.contains(FILE_HANDLES_STORE)) {
        try {
          db.close();
        } catch {
          // Ignore close errors.
        }
        finish(() => resolve(null));
        return;
      }
      db.onversionchange = () => {
        dropCached(factory, db);
        try {
          db.close();
        } catch {
          // Already closing.
        }
      };
      db.onclose = () => {
        dropCached(factory, db);
      };
      finish(() => resolve(db));
    };
  });
}

async function getConnection(factory: IDBFactory, create: boolean, deadline: number): Promise<IDBDatabase | null> {
  const remaining = Math.max(1, deadline - Date.now());
  const existing = cache.get(factory);
  if (existing?.db) return existing.db;
  if (existing?.opening) {
    const db = await raceTimeout(existing.opening, remaining);
    if (db) return db;
    if (!create) return null;
  }
  const entry: CacheEntry = {};
  const opening = openHandleDb(factory, { create, timeoutMs: Math.max(1, deadline - Date.now()) }).then(
    (db) => {
      if (db && cache.get(factory) === entry) {
        entry.db = db;
        entry.opening = undefined;
      } else if (cache.get(factory) === entry) {
        cache.delete(factory);
      }
      return db;
    },
    (err) => {
      if (cache.get(factory) === entry) cache.delete(factory);
      throw err;
    },
  );
  entry.opening = opening;
  cache.set(factory, entry);
  return opening;
}

function raceTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("file-handles-timeout"));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function runTx<T>(
  factory: IDBFactory,
  create: boolean,
  mode: IDBTransactionMode,
  timeoutMs: number,
  exec: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<{ missing: true } | { missing: false; value: T }> {
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = await getConnection(factory, create, deadline);
    if (!db) return { missing: true };
    const remaining = Math.max(1, deadline - Date.now());
    try {
      const value = await new Promise<T>((resolve, reject) => {
        let settled = false;
        let result: T = undefined as T;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("file-handles-timeout"));
        }, remaining);
        const done = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };

        const tx = db.transaction(FILE_HANDLES_STORE, mode);
        const store = tx.objectStore(FILE_HANDLES_STORE);
        const req = exec(store);
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => done(() => reject(req.error ?? new Error("file-handles-request")));
        tx.oncomplete = () => done(() => resolve(result));
        tx.onerror = () => done(() => reject(tx.error ?? new Error("file-handles-tx")));
        tx.onabort = () => done(() => reject(tx.error ?? new Error("file-handles-abort")));
      });
      return { missing: false, value };
    } catch (err) {
      // If the connection closed between open and transaction start (e.g. versionchange/close),
      // drop it and retry once within the remaining timeout budget.
      dropCached(factory, db);
      const isClosed = err instanceof DOMException && (err.name === "InvalidStateError" || err.name === "AbortError");
      if (attempt === 0 && isClosed && Date.now() < deadline) continue;
      throw err;
    }
  }
  throw new Error("file-handles-retry");
}

function parseRecord(raw: unknown, expectedSlug: string, expectedSessionId: string): StoredFileHandle | undefined {
  const r = raw as Partial<StoredFileHandle> | null | undefined;
  if (!r || typeof r !== "object") return undefined;
  if (r.slug !== expectedSlug || r.sessionId !== expectedSessionId) return undefined;
  if (typeof r.name !== "string" || !r.handle || typeof r.handle !== "object") return undefined;
  return {
    slug: r.slug,
    sessionId: r.sessionId,
    handle: r.handle,
    name: r.name,
    ...(typeof r.savedAt === "number" && Number.isFinite(r.savedAt) ? { savedAt: r.savedAt } : {}),
  };
}

/** Reads the remembered file handle for `slug` if it matches `expectedSessionId`. Never throws. */
export async function getFileHandle(
  slug: string,
  expectedSessionId: string,
  opts: HandleStoreOptions = {},
): Promise<StoredFileHandle | undefined> {
  const factory = opts.factory ?? defaultFactory();
  if (!factory) return undefined;
  try {
    const res = await runTx<unknown>(factory, false, "readonly", opts.timeoutMs ?? HANDLE_DB_TIMEOUT_MS, (store) =>
      store.get(slug),
    );
    return res.missing ? undefined : parseRecord(res.value, slug, expectedSessionId);
  } catch {
    return undefined;
  }
}

/** Saves a file handle record bound to `record.sessionId`. Never throws; returns false if persistence failed. */
export async function putFileHandle(record: StoredFileHandle, opts: HandleStoreOptions = {}): Promise<boolean> {
  if (!sharedWritesAllowed()) return false;
  const factory = opts.factory ?? defaultFactory();
  if (!factory) return false;
  const clean: StoredFileHandle = {
    slug: record.slug,
    sessionId: record.sessionId,
    handle: record.handle,
    name: record.name,
    ...(typeof record.savedAt === "number" && Number.isFinite(record.savedAt) ? { savedAt: record.savedAt } : {}),
  };
  try {
    const res = await runTx<IDBValidKey>(factory, true, "readwrite", opts.timeoutMs ?? HANDLE_DB_TIMEOUT_MS, (store) =>
      store.put(clean),
    );
    return !res.missing;
  } catch {
    return false;
  }
}

/** Deletes a library entry's remembered handle (if the database exists). Never throws. */
export async function deleteFileHandle(slug: string, opts: HandleStoreOptions = {}): Promise<boolean> {
  if (!sharedWritesAllowed()) return false;
  const factory = opts.factory ?? defaultFactory();
  if (!factory) return false;
  try {
    await runTx<undefined>(factory, false, "readwrite", opts.timeoutMs ?? HANDLE_DB_TIMEOUT_MS, (store) =>
      store.delete(slug),
    );
    return true;
  } catch {
    return false;
  }
}

export interface DeviceTargetCandidate {
  providerId: string;
  ref: unknown;
  name: string;
  savedAt?: number;
}

export interface DeviceTargetMemoryEntry {
  sessionId: string;
  target: DeviceTargetCandidate;
  idb?: true;
}

export interface DeviceTargetStoreBridge {
  resolve(slug: string, identity: string): string | undefined;
  isLibrary(slug: string): boolean;
  getCurrent(slug: string): DeviceTargetCandidate | undefined;
  memory: Map<string, DeviceTargetMemoryEntry>;
}

/** Persists a device target or removes any stored handle when cleared / replaced by a cloud target. */
export function syncFileHandle(
  slug: string,
  sessionId: string,
  target?: DeviceTargetCandidate,
  opts: HandleStoreOptions = {},
): Promise<boolean> {
  if (target?.providerId === "device") {
    return putFileHandle(
      {
        slug,
        sessionId,
        handle: target.ref as FileHandle,
        name: target.name,
        ...(target.savedAt !== undefined ? { savedAt: target.savedAt } : {}),
      },
      opts,
    );
  }
  return deleteFileHandle(slug, opts);
}

/**
 * Reads the persisted handle for `slug` fresh from IndexedDB and reconciles it with this tab's
 * in-memory handle (when present for the same `sessionId`).
 */
export async function resolveDeviceTarget(
  bridge: DeviceTargetStoreBridge,
  slug: string,
  expectedIdentity: string,
  fresh = true,
  opts: HandleStoreOptions = {},
): Promise<DeviceTargetCandidate | undefined> {
  const resolved = bridge.resolve(slug, expectedIdentity);
  if (!resolved) return undefined;
  const tabTarget = () => {
    const m = bridge.memory.get(resolved);
    return m?.sessionId === expectedIdentity && m.target.providerId === "device" && !m.idb ? m.target : undefined;
  };
  if (!bridge.isLibrary(resolved)) return tabTarget();
  const cur = bridge.getCurrent(resolved);
  if (!fresh && cur) return cur.providerId === "device" ? cur : undefined;
  const persisted = await getFileHandle(resolved, expectedIdentity, opts);
  if (bridge.resolve(resolved, expectedIdentity) !== resolved) return undefined;
  const latestTab = tabTarget();
  if (persisted) {
    if (latestTab && (persisted.savedAt ?? 0) <= (latestTab.savedAt ?? 0)) return latestTab;
    const prev = bridge.memory.get(resolved);
    if (
      prev?.idb &&
      prev.sessionId === expectedIdentity &&
      prev.target.name === persisted.name &&
      prev.target.savedAt === persisted.savedAt &&
      prev.target.ref === persisted.handle
    ) {
      return prev.target;
    }
    const target: DeviceTargetCandidate = {
      providerId: "device",
      ref: persisted.handle,
      name: persisted.name,
      ...(persisted.savedAt !== undefined ? { savedAt: persisted.savedAt } : {}),
    };
    bridge.memory.set(resolved, { sessionId: expectedIdentity, target, idb: true });
    return target;
  }
  if (latestTab) return latestTab;
  if (bridge.memory.get(resolved)?.idb) bridge.memory.delete(resolved);
  return undefined;
}

/**
 * Attempts to save `text` to a remembered handle for `(slug, expectedIdentity)`. On a denied or
 * stale handle, clears memory + IndexedDB and falls back to `saveAs`, preserving the handle error's
 * own message if Save As fails with SecurityError (expired user activation).
 */
export async function saveWithRememberedHandle(
  bridge: DeviceTargetStoreBridge,
  slug: string,
  expectedIdentity: string,
  text: string,
  suggestedName: string,
  saveAs: (text: string, name: string) => Promise<FileHandle | undefined>,
  onCleared: () => void,
  opts: HandleStoreOptions = {},
): Promise<
  | { kind: "none" }
  | { kind: "saved"; handle: FileHandle }
  | { kind: "picked"; handle: FileHandle }
  | { kind: "cancelled"; deniedMessage?: string }
> {
  const target = await resolveDeviceTarget(bridge, slug, expectedIdentity, true, opts);
  if (target?.providerId !== "device") return { kind: "none" };
  const handle = target.ref as FileHandle;
  try {
    await writeHandle(handle, text);
    return { kind: "saved", handle };
  } catch (err) {
    if (!(err instanceof FileHandleError)) throw err;
    const resolved = bridge.resolve(slug, expectedIdentity);
    if (resolved) {
      const m = bridge.memory.get(resolved);
      if (m?.sessionId === expectedIdentity && m.target.providerId === "device") bridge.memory.delete(resolved);
      if (bridge.isLibrary(resolved)) void deleteFileHandle(resolved, opts);
    }
    onCleared();
    const picked = await saveAs(text, target.name || suggestedName).catch((saveErr) => {
      if (saveErr instanceof DOMException && saveErr.name === "SecurityError") throw err;
      throw saveErr;
    });
    if (!picked) return { kind: "cancelled", deniedMessage: err.reason === "denied" ? err.message : undefined };
    return { kind: "picked", handle: picked };
  }
}

async function dbExists(factory: IDBFactory): Promise<boolean | "unknown"> {
  if (typeof factory.databases !== "function") return "unknown";
  try {
    return (await factory.databases()).some((d) => d.name === FILE_HANDLES_DB);
  } catch {
    return "unknown";
  }
}

/**
 * Clear everything on this device: empties the remembered file handles database.
 * Rejects if a database that exists (or whose existence couldn't be ruled out) fails to open or clear.
 */
export async function wipeFileHandles(opts: HandleStoreOptions = {}): Promise<void> {
  const factory = opts.factory ?? defaultFactory();
  closeFileHandleDb(factory);
  if (!factory) return;
  const listed = await dbExists(factory);
  if (listed === false) return;
  const timeoutMs = opts.timeoutMs ?? WIPE_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const db = await openHandleDb(factory, { create: false, waitIfBlocked: true, timeoutMs });
  if (!db) return;
  try {
    if (!db.objectStoreNames.contains(FILE_HANDLES_STORE)) return;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(
        () => {
          if (settled) return;
          settled = true;
          reject(new Error("file-handles-wipe-timeout"));
        },
        Math.max(1, deadline - Date.now()),
      );
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const tx = db.transaction(FILE_HANDLES_STORE, "readwrite");
      tx.objectStore(FILE_HANDLES_STORE).clear();
      tx.oncomplete = () => done(() => resolve());
      tx.onerror = () => done(() => reject(tx.error ?? new Error("file-handles-wipe")));
      tx.onabort = () => done(() => reject(tx.error ?? new Error("file-handles-wipe")));
    });
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close errors.
    }
  }
}
