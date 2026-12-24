import type { FileHandle } from "../interop/files";
import { sharedWritesAllowed, storageGeneration } from "./storage";

// IndexedDB storage for "Your diagrams" document bodies and persisted device file handles.
//
// - One database (`livediagrams-library-v1`), versioned object stores:
//   - `documents`: full serialized diagram sessions & autosaves (keyPath: "key")
//   - `fileHandles`: File System Access API handles bound to `{ slug, sessionId }` (keyPath: "slug")
//   - `lifecycle`: storage generation marker for Clear everything on this device (keyPath: "id")
// - The small library index stays in localStorage (`diagrams.library-entry.v1:*`) so listing is
//   synchronous and cross-tab `storage` events keep working.
// - Clearing (./clearDevice.ts) runs one readwrite transaction that empties `documents` and
//   `fileHandles` and records the new storage generation in `lifecycle`, matching ./recoveryDb.ts.
//   Every write checks `sharedWritesAllowed()` and the generation record first, so a stale tab
//   cannot resurrect cleared documents or handles.

export const LIBRARY_DB = "livediagrams-library-v1";
export const LIBRARY_DB_VERSION = 1;
export const LIBRARY_STORES = ["documents", "fileHandles", "lifecycle"] as const;
const GENERATION_RECORD = "generation";

export interface StoredDocumentRecord {
  key: string;
  value: string;
  updatedAt: number;
}

export interface StoredFileHandle {
  slug: string;
  sessionId: string;
  handle: FileHandle;
  name: string;
  savedAt?: number;
}

/** Minimal synchronous key-value storage subset used by migration (matches safeStorage). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): boolean;
  removeItem(key: string): boolean;
  keys(): string[];
}

/** Storage interface implemented by IndexedDB in the browser and by in-memory fakes in unit tests. */
export interface LibraryStore {
  getDocument(key: string): Promise<string | undefined>;
  getAllDocuments(): Promise<Map<string, string>>;
  putDocument(key: string, value: string): Promise<void>;
  deleteDocument(key: string): Promise<void>;
  putDocuments(entries: readonly [string, string | null][]): Promise<void>;
  getFileHandle(slug: string): Promise<StoredFileHandle | undefined>;
  getAllFileHandles(): Promise<Map<string, StoredFileHandle>>;
  putFileHandle(record: StoredFileHandle): Promise<void>;
  deleteFileHandle(slug: string): Promise<void>;
  close(): void;
}

export interface MigrationResult {
  migrated: number;
  skipped: number;
  failed: number;
}

export class LibraryWipedError extends Error {
  constructor() {
    super("This device was cleared: nothing more is saved here.");
    this.name = "LibraryWipedError";
  }
}

/** Opens (creating or upgrading) the library database. */
export function openLibraryDb(factory: IDBFactory, opts: { waitIfBlocked?: boolean } = {}): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(LIBRARY_DB, LIBRARY_DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("documents")) db.createObjectStore("documents", { keyPath: "key" });
      if (!db.objectStoreNames.contains("fileHandles")) db.createObjectStore("fileHandles", { keyPath: "slug" });
      if (!db.objectStoreNames.contains("lifecycle")) db.createObjectStore("lifecycle", { keyPath: "id" });
    };
    request.onerror = () => reject(request.error ?? new Error("library-open"));
    if (!opts.waitIfBlocked) request.onblocked = () => reject(new Error("library-blocked"));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function guardWrite(tx: IDBTransaction, run: () => void, refused: () => void): void {
  if (!sharedWritesAllowed()) {
    refused();
    try {
      tx.abort();
    } catch {
      // Already aborting or finished.
    }
    return;
  }
  const born = storageGeneration();
  if (born === undefined) {
    run();
    return;
  }
  const req = tx.objectStore("lifecycle").get(GENERATION_RECORD) as IDBRequest<{ value?: string | null } | undefined>;
  req.onsuccess = () => {
    const marker = req.result?.value;
    if (marker !== undefined && marker !== born) {
      refused();
      try {
        tx.abort();
      } catch {
        // Already aborting.
      }
      return;
    }
    run();
  };
}

function readTx<T>(
  db: IDBDatabase,
  storeName: "documents" | "fileHandles",
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(storeName, "readonly");
    } catch (error) {
      reject(error);
      return;
    }
    const req = fn(tx.objectStore(storeName));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("library-read"));
    tx.onerror = () => reject(tx.error ?? new Error("library-read"));
    tx.onabort = () => reject(tx.error ?? new Error("library-read-abort"));
  });
}

function writeTx(
  db: IDBDatabase,
  storeName: "documents" | "fileHandles",
  fn: (store: IDBObjectStore) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([storeName, "lifecycle"], "readwrite");
    } catch (error) {
      reject(error);
      return;
    }
    let wiped = false;
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    tx.onerror = () => fail(wiped ? new LibraryWipedError() : (tx.error ?? new Error("library-write")));
    tx.onabort = () => fail(wiped ? new LibraryWipedError() : (tx.error ?? new Error("library-write-abort")));
    guardWrite(
      tx,
      () => {
        try {
          fn(tx.objectStore(storeName));
        } catch (error) {
          fail(error);
          try {
            tx.abort();
          } catch {
            // Already aborting.
          }
        }
      },
      () => {
        wiped = true;
      },
    );
  });
}

function validFileHandleRecord(raw: unknown): raw is StoredFileHandle {
  const r = raw as Partial<StoredFileHandle> | null | undefined;
  return (
    !!r &&
    typeof r.slug === "string" &&
    typeof r.sessionId === "string" &&
    typeof r.name === "string" &&
    !!r.handle &&
    typeof r.handle === "object"
  );
}

/** Wraps an open IDBDatabase in the small LibraryStore interface. */
export function wrapLibraryDb(db: IDBDatabase): LibraryStore {
  return {
    async getDocument(key) {
      const record = await readTx<StoredDocumentRecord | undefined>(db, "documents", (s) => s.get(key));
      return typeof record?.value === "string" ? record.value : undefined;
    },
    async getAllDocuments() {
      const records = await readTx<StoredDocumentRecord[]>(db, "documents", (s) => s.getAll());
      const out = new Map<string, string>();
      if (Array.isArray(records)) {
        for (const r of records) {
          if (r && typeof r.key === "string" && typeof r.value === "string") out.set(r.key, r.value);
        }
      }
      return out;
    },
    putDocument(key, value) {
      return writeTx(db, "documents", (s) => {
        s.put({ key, value, updatedAt: Date.now() } satisfies StoredDocumentRecord);
      });
    },
    deleteDocument(key) {
      return writeTx(db, "documents", (s) => {
        s.delete(key);
      });
    },
    putDocuments(entries) {
      if (!entries.length) return Promise.resolve();
      const now = Date.now();
      return writeTx(db, "documents", (s) => {
        for (const [key, value] of entries) {
          if (value === null) s.delete(key);
          else s.put({ key, value, updatedAt: now } satisfies StoredDocumentRecord);
        }
      });
    },
    async getFileHandle(slug) {
      const record = await readTx<unknown>(db, "fileHandles", (s) => s.get(slug));
      return validFileHandleRecord(record) ? record : undefined;
    },
    async getAllFileHandles() {
      const records = await readTx<unknown[]>(db, "fileHandles", (s) => s.getAll());
      const out = new Map<string, StoredFileHandle>();
      if (Array.isArray(records)) {
        for (const r of records) {
          if (validFileHandleRecord(r)) out.set(r.slug, r);
        }
      }
      return out;
    },
    putFileHandle(record) {
      return writeTx(db, "fileHandles", (s) => {
        s.put(record);
      });
    },
    deleteFileHandle(slug) {
      return writeTx(db, "fileHandles", (s) => {
        s.delete(slug);
      });
    },
    close() {
      db.close();
    },
  };
}

/**
 * Opens the IndexedDB library store. Returns `undefined` when IndexedDB is unavailable or blocked
 * (private browsing, restricted environments, Node), letting callers fall back to localStorage.
 */
export async function openLibraryStore(opts: { factory?: IDBFactory } = {}): Promise<LibraryStore | undefined> {
  let factory: IDBFactory | undefined;
  try {
    factory = opts.factory ?? (typeof indexedDB === "undefined" ? undefined : indexedDB);
  } catch {
    return undefined;
  }
  if (!factory) return undefined;
  try {
    const db = await openLibraryDb(factory);
    return wrapLibraryDb(db);
  } catch {
    return undefined;
  }
}

/**
 * One-time, idempotent migration from legacy localStorage documents into IndexedDB.
 *
 * Safety invariant: a localStorage key is NEVER removed until an IndexedDB read-back confirms
 * the document is present in `store`. If the tab closes midway:
 *  - before `putDocument` commits -> localStorage still holds the document; next load retries.
 *  - after `putDocument` commits, before `removeItem` -> next load sees the confirmed IDB copy
 *    and deletes the redundant localStorage copy without overwriting newer IDB edits.
 *  - if `putDocument` or verification fails -> localStorage copy is preserved untouched.
 */
export async function migrateLocalStorageDocuments(
  store: LibraryStore,
  storage: KeyValueStorage,
  isDocKey: (key: string) => boolean,
): Promise<MigrationResult> {
  const result: MigrationResult = { migrated: 0, skipped: 0, failed: 0 };
  const keys = storage.keys().filter(isDocKey);
  for (const key of keys) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try {
      const existing = await store.getDocument(key);
      if (existing === undefined) {
        await store.putDocument(key, raw);
        const verified = await store.getDocument(key);
        if (verified !== raw) {
          result.failed++;
          continue;
        }
        storage.removeItem(key);
        result.migrated++;
      } else {
        // IDB already holds a confirmed copy (interrupted prior run or another tab already migrated/edited it).
        storage.removeItem(key);
        result.skipped++;
      }
    } catch {
      // Never delete localStorage on write/verification failure.
      result.failed++;
    }
  }
  return result;
}

async function exists(factory: IDBFactory): Promise<boolean | "unknown"> {
  if (typeof factory.databases !== "function") return "unknown";
  try {
    return (await factory.databases()).some((d) => d.name === LIBRARY_DB);
  } catch {
    return "unknown";
  }
}

/**
 * Clear everything: empties `documents` and `fileHandles` and records `generation` in `lifecycle`
 * in one transaction. Resolves once committed; rejects if a database that may hold user diagrams
 * couldn't be emptied.
 */
export async function wipeLibraryDb(generation: string, opts: { factory?: IDBFactory } = {}): Promise<void> {
  let factory: IDBFactory | undefined;
  try {
    factory = opts.factory ?? (typeof indexedDB === "undefined" ? undefined : indexedDB);
  } catch {
    return;
  }
  if (!factory) return;
  const listed = await exists(factory);
  if (!listed) return;
  let db: IDBDatabase;
  try {
    db = await openLibraryDb(factory, { waitIfBlocked: true });
  } catch (error) {
    if (listed === "unknown") return;
    throw error;
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([...LIBRARY_STORES], "readwrite");
      tx.objectStore("documents").clear();
      tx.objectStore("fileHandles").clear();
      tx.objectStore("lifecycle").put({ id: GENERATION_RECORD, value: generation });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("library-wipe"));
      tx.onabort = () => reject(tx.error ?? new Error("library-wipe"));
    });
  } finally {
    db.close();
  }
}
