import { guardWrite } from "../lib/recoveryDb";

// The versions' own database: what a list needs (`versions`), each diagram's compressed text (`bodies`), and the storage
// generation Clear everything writes (`lifecycle`, src/lib/recoveryDb.ts has the reasons). Nothing here opens it
// without being asked, and reading never creates it.

export const VERSIONS_DB = "livediagrams-versions-v1";
const STORES = ["versions", "bodies", "lifecycle"] as const;
const TIMEOUT = 10_000;

const factory = (): IDBFactory | undefined => {
  try {
    return typeof indexedDB === "undefined" ? undefined : indexedDB;
  } catch {
    return undefined;
  }
};

function open(create: boolean): Promise<IDBDatabase | undefined> {
  const idb = factory();
  if (!idb) return Promise.reject(new Error("versions-off"));
  return new Promise((resolve, reject) => {
    let late = false;
    let missing = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Error("versions-timeout"));
    }, TIMEOUT);
    const request = idb.open(VERSIONS_DB, 1);
    request.onupgradeneeded = () => {
      if (!create) {
        missing = true;
        request.transaction!.abort();
        return;
      }
      request.result.createObjectStore("versions", { keyPath: "id", autoIncrement: true });
      request.result.createObjectStore("bodies", { keyPath: "id" });
      request.result.createObjectStore("lifecycle", { keyPath: "id" });
    };
    request.onerror = () => {
      clearTimeout(timer);
      if (missing) resolve(undefined);
      else reject(request.error ?? new Error("versions-open"));
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      db.onversionchange = () => db.close();
      if (late) db.close();
      else resolve(db);
    };
  });
}

export interface Tx<T> {
  versions: IDBObjectStore;
  bodies: IDBObjectStore;
  lifecycle: IDBObjectStore;
  /** What the transaction resolves to, once it has committed. */
  done(value: T): void;
}

/**
 * One transaction over both stores. Resolves after it has committed; undefined when there's no database to read (and
 * `mode` doesn't create one). A write is refused in a page whose storage has been cleared.
 */
export async function transact<T>(
  mode: "read" | "change" | "create" | "wipe",
  run: (tx: Tx<T>) => void,
): Promise<T | undefined> {
  const db = await open(mode === "create");
  return db && within(db, mode, run);
}

async function within<T>(
  db: IDBDatabase,
  mode: "read" | "change" | "create" | "wipe",
  run: (tx: Tx<T>) => void,
): Promise<T | undefined> {
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction([...STORES], mode === "read" ? "readonly" : "readwrite");
      let result: T | undefined;
      let refused = false;
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () =>
        refused ? resolve(undefined) : reject(tx.error ?? new Error("versions-transaction"));
      const go = () =>
        run({
          versions: tx.objectStore("versions"),
          bodies: tx.objectStore("bodies"),
          lifecycle: tx.objectStore("lifecycle"),
          done: (value) => (result = value),
        });
      if (mode === "read" || mode === "wipe") go();
      else guardWrite(tx, go, () => (refused = true));
    });
  } finally {
    db.close();
  }
}

/** The browser has no IndexedDB for this page (site data blocked, some private windows), rather than one that failed. */
export const isOff = (error: unknown): boolean =>
  !factory() || ["SecurityError", "InvalidStateError"].includes((error as Error | undefined)?.name ?? "");

/** Clear everything on this device: rejects when a history that may be there couldn't be emptied. */
export async function wipeVersions(generation: string): Promise<void> {
  const idb = factory();
  if (!idb) return;
  let listed: boolean | undefined;
  try {
    listed = (await idb.databases?.())?.some((d) => d.name === VERSIONS_DB);
  } catch {
    // Can't be listed: try to open it.
  }
  if (listed === false) return;
  let db: IDBDatabase | undefined;
  try {
    db = await open(false);
  } catch (error) {
    // Unlisted, and refused outright: IndexedDB is off here, so there's nothing in it. Any other failure (no answer, a
    // damaged file) may hide a history.
    if (listed === undefined && isOff(error)) return;
    throw error;
  }
  if (db)
    await within(db, "wipe", ({ versions, bodies, lifecycle }) => {
      versions.clear();
      bodies.clear();
      lifecycle.put({ id: "generation", value: generation });
    });
}
