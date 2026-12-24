import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import type { FileHandle } from "../interop/files";
import {
  LIBRARY_DB,
  LIBRARY_DB_VERSION,
  LIBRARY_STORES,
  LibraryWipedError,
  migrateLocalStorageDocuments,
  openLibraryStore,
  wipeLibraryDb,
  wrapLibraryDb,
  type KeyValueStorage,
  type LibraryStore,
  type StoredFileHandle,
} from "./libraryDb";

/** In-memory KeyValueStorage fake (mirrors safeStorage). */
class MemoryKv implements KeyValueStorage {
  readonly m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => {
    this.m.set(k, v);
    return true;
  };
  removeItem = (k: string) => {
    this.m.delete(k);
    return true;
  };
  keys = () => [...this.m.keys()];
}

/** In-memory LibraryStore fake with injectable failure/corruption hooks. */
class MemoryLibraryStore implements LibraryStore {
  readonly docs = new Map<string, string>();
  readonly handles = new Map<string, StoredFileHandle>();
  closed = false;
  failPutKey: string | undefined;
  failAllPuts = false;
  corruptReadKey: string | undefined;

  async getDocument(key: string) {
    if (key === this.corruptReadKey && this.docs.has(key)) return "corrupted-readback";
    return this.docs.get(key);
  }
  async getAllDocuments() {
    return new Map(this.docs);
  }
  async putDocument(key: string, value: string) {
    if (this.failAllPuts || key === this.failPutKey) throw new DOMException("full", "QuotaExceededError");
    this.docs.set(key, value);
  }
  async deleteDocument(key: string) {
    this.docs.delete(key);
  }
  async putDocuments(entries: readonly [string, string | null][]) {
    if (this.failAllPuts) throw new DOMException("full", "QuotaExceededError");
    for (const [k, v] of entries) {
      if (v === null) this.docs.delete(k);
      else this.docs.set(k, v);
    }
  }
  async getFileHandle(slug: string) {
    return this.handles.get(slug);
  }
  async getAllFileHandles() {
    return new Map(this.handles);
  }
  async putFileHandle(record: StoredFileHandle) {
    this.handles.set(record.slug, record);
  }
  async deleteFileHandle(slug: string) {
    this.handles.delete(slug);
  }
  close() {
    this.closed = true;
  }
}

/** Minimal synchronous/microtask IDBFactory mock to test wrapLibraryDb, openLibraryStore and wipeLibraryDb. */
function createMockIdbFactory(opts: { openError?: Error; blocked?: boolean } = {}) {
  const stores = new Map<string, { keyPath: string; rows: Map<string, unknown> }>();
  let dbVersion = 0;

  const fire = (fn: ((ev: Event) => unknown) | null | undefined) => {
    if (fn) queueMicrotask(() => fn(new Event("mock")));
  };

  const makeDb = (): IDBDatabase => {
    const db = {
      name: LIBRARY_DB,
      version: dbVersion,
      get objectStoreNames() {
        return {
          contains: (name: string) => stores.has(name),
        } as DOMStringList;
      },
      createObjectStore(name: string, options?: IDBObjectStoreParameters) {
        const keyPath = typeof options?.keyPath === "string" ? options.keyPath : "key";
        stores.set(name, { keyPath, rows: new Map() });
        return {} as IDBObjectStore;
      },
      transaction(_storeNames: string | string[], _mode?: IDBTransactionMode) {
        let aborted = false;
        let pending = 0;
        const tx: Partial<IDBTransaction> = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort() {
            if (aborted) return;
            aborted = true;
            fire(tx.onabort as ((ev: Event) => unknown) | null);
          },
          objectStore(name: string) {
            const bucket = stores.get(name);
            if (!bucket) throw new DOMException(`Missing store ${name}`, "NotFoundError");
            const makeReq = <T>(compute: () => T): IDBRequest<T> => {
              const req: Partial<IDBRequest<T>> = { onsuccess: null, onerror: null };
              pending++;
              queueMicrotask(() => {
                if (aborted) return;
                (req as { result: T }).result = compute();
                (req.onsuccess as ((ev: Event) => unknown) | null)?.(new Event("success"));
                pending--;
                if (pending === 0 && !aborted) {
                  queueMicrotask(() => {
                    if (pending === 0 && !aborted)
                      (tx.oncomplete as ((ev: Event) => unknown) | null)?.(new Event("complete"));
                  });
                }
              });
              return req as IDBRequest<T>;
            };
            return {
              get: (key: string) => makeReq(() => bucket.rows.get(key)),
              getAll: () => makeReq(() => [...bucket.rows.values()]),
              put: (value: Record<string, unknown>) =>
                makeReq(() => {
                  const key = String(value[bucket.keyPath]);
                  bucket.rows.set(key, value);
                  return key;
                }),
              delete: (key: string) =>
                makeReq(() => {
                  bucket.rows.delete(key);
                  return undefined;
                }),
              clear: () =>
                makeReq(() => {
                  bucket.rows.clear();
                  return undefined;
                }),
            } as unknown as IDBObjectStore;
          },
        };
        return tx as IDBTransaction;
      },
      close: vi.fn(),
      onversionchange: null,
    };
    return db as unknown as IDBDatabase;
  };

  const factory: IDBFactory = {
    open(name: string, version?: number) {
      expect(name).toBe(LIBRARY_DB);
      const req: Partial<IDBOpenDBRequest> = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
        error: null,
      };
      queueMicrotask(() => {
        if (opts.openError) {
          (req as { error: Error }).error = opts.openError;
          (req.onerror as ((ev: Event) => unknown) | null)?.(new Event("error"));
          return;
        }
        if (opts.blocked) {
          (req.onblocked as ((ev: Event) => unknown) | null)?.(new Event("blocked"));
          return;
        }
        const targetVersion = version ?? (dbVersion || 1);
        const db = makeDb();
        (req as { result: IDBDatabase }).result = db;
        if (targetVersion > dbVersion) {
          dbVersion = targetVersion;
          (req.onupgradeneeded as ((ev: IDBVersionChangeEvent) => unknown) | null)?.(
            new Event("upgradeneeded") as IDBVersionChangeEvent,
          );
        }
        (req.onsuccess as ((ev: Event) => unknown) | null)?.(new Event("success"));
      });
      return req as IDBOpenDBRequest;
    },
    databases: async () => (dbVersion > 0 ? [{ name: LIBRARY_DB, version: dbVersion }] : []),
    deleteDatabase: vi.fn(),
    cmp: vi.fn(),
  };

  return { factory, stores };
}

describe("migrateLocalStorageDocuments", () => {
  const isDocKey = (k: string) =>
    k === "diagrams.imported.v1" ||
    k === "diagrams.shared.v1" ||
    k.startsWith("diagrams.doc.v1:") ||
    (k.startsWith("diagrams.autosave.v1:") &&
      (k.slice("diagrams.autosave.v1:".length).startsWith("my-") ||
        k.slice("diagrams.autosave.v1:".length) === "imported" ||
        k.slice("diagrams.autosave.v1:".length) === "shared"));

  it("moves document bodies into the store, verifies read-back, removes localStorage copies, and keeps the index", async () => {
    const kv = new MemoryKv();
    const store = new MemoryLibraryStore();
    kv.setItem("diagrams.library-entry.v1:my-abc12345", '{"slug":"my-abc12345","title":"Orders"}');
    kv.setItem("diagrams.doc.v1:abc12345", '{"diagram":{"title":"Orders"}}');
    kv.setItem("diagrams.autosave.v1:my-abc12345", '{"diagram":{"title":"Orders edited"}}');
    kv.setItem("diagrams.imported.v1", '{"title":"Legacy"}');
    kv.setItem("diagrams.shared.v1", '{"title":"Shared"}');
    kv.setItem("diagrams.autosave.v1:kafka-order-pipeline", '{"title":"Example edit"}');
    kv.setItem("diagrams.settings.v1", '{"theme":"dark"}');

    const result = await migrateLocalStorageDocuments(store, kv, isDocKey);
    expect(result).toEqual({ migrated: 4, skipped: 0, failed: 0 });
    expect(store.docs.get("diagrams.doc.v1:abc12345")).toBe('{"diagram":{"title":"Orders"}}');
    expect(store.docs.get("diagrams.autosave.v1:my-abc12345")).toBe('{"diagram":{"title":"Orders edited"}}');
    expect(store.docs.get("diagrams.imported.v1")).toBe('{"title":"Legacy"}');
    expect(store.docs.get("diagrams.shared.v1")).toBe('{"title":"Shared"}');
    // Migrated copies are removed from localStorage.
    expect(kv.getItem("diagrams.doc.v1:abc12345")).toBeNull();
    expect(kv.getItem("diagrams.autosave.v1:my-abc12345")).toBeNull();
    expect(kv.getItem("diagrams.imported.v1")).toBeNull();
    expect(kv.getItem("diagrams.shared.v1")).toBeNull();
    // Index, settings, and legacy example autosaves stay in localStorage.
    expect(kv.getItem("diagrams.library-entry.v1:my-abc12345")).not.toBeNull();
    expect(kv.getItem("diagrams.autosave.v1:kafka-order-pipeline")).not.toBeNull();
    expect(kv.getItem("diagrams.settings.v1")).not.toBeNull();
  });

  it("is idempotent and recovers safely when a previous run closed after writing to IDB but before removing localStorage", async () => {
    const kv = new MemoryKv();
    const store = new MemoryLibraryStore();
    kv.setItem("diagrams.doc.v1:abc12345", '{"v":1}');
    // Simulate a prior run that wrote (or another tab that already edited) IDB before localStorage cleanup.
    store.docs.set("diagrams.doc.v1:abc12345", '{"v":2}');

    const first = await migrateLocalStorageDocuments(store, kv, isDocKey);
    expect(first).toEqual({ migrated: 0, skipped: 1, failed: 0 });
    expect(store.docs.get("diagrams.doc.v1:abc12345")).toBe('{"v":2}');
    expect(kv.getItem("diagrams.doc.v1:abc12345")).toBeNull();

    const second = await migrateLocalStorageDocuments(store, kv, isDocKey);
    expect(second).toEqual({ migrated: 0, skipped: 0, failed: 0 });
  });

  it("never deletes a localStorage document if the IDB write fails or verification does not match", async () => {
    const kv = new MemoryKv();
    const store = new MemoryLibraryStore();
    kv.setItem("diagrams.doc.v1:good0001", '{"title":"Good"}');
    kv.setItem("diagrams.doc.v1:fail0002", '{"title":"Quota fail"}');
    kv.setItem("diagrams.doc.v1:bad00003", '{"title":"Corrupt readback"}');
    store.failPutKey = "diagrams.doc.v1:fail0002";
    store.corruptReadKey = "diagrams.doc.v1:bad00003";

    const result = await migrateLocalStorageDocuments(store, kv, isDocKey);
    expect(result).toEqual({ migrated: 1, skipped: 0, failed: 2 });
    expect(kv.getItem("diagrams.doc.v1:good0001")).toBeNull();
    expect(store.docs.get("diagrams.doc.v1:good0001")).toBe('{"title":"Good"}');
    // Both failed entries remain intact in localStorage.
    expect(kv.getItem("diagrams.doc.v1:fail0002")).toBe('{"title":"Quota fail"}');
    expect(kv.getItem("diagrams.doc.v1:bad00003")).toBe('{"title":"Corrupt readback"}');
  });
});

describe("IndexedDB wrapper and wipeLibraryDb", () => {
  it("creates versioned object stores and round-trips documents and file handles", async () => {
    const { factory, stores } = createMockIdbFactory();
    const store = await openLibraryStore({ factory });
    expect(store).toBeDefined();
    for (const name of LIBRARY_STORES) expect(stores.has(name)).toBe(true);

    await store!.putDocument("diagrams.doc.v1:a1", '{"hello":1}');
    expect(await store!.getDocument("diagrams.doc.v1:a1")).toBe('{"hello":1}');
    await store!.putDocuments([
      ["diagrams.doc.v1:a2", '{"hello":2}'],
      ["diagrams.doc.v1:a1", null],
    ]);
    const allDocs = await store!.getAllDocuments();
    expect([...allDocs.entries()]).toEqual([["diagrams.doc.v1:a2", '{"hello":2}']]);

    const handle = { kind: "file", name: "arch.diagram.json" } as FileHandle;
    await store!.putFileHandle({
      slug: "my-abc123",
      sessionId: "sess-1",
      handle,
      name: "arch.diagram.json",
      savedAt: 1234,
    });
    expect(await store!.getFileHandle("my-abc123")).toMatchObject({
      slug: "my-abc123",
      sessionId: "sess-1",
      name: "arch.diagram.json",
      savedAt: 1234,
    });
    expect((await store!.getAllFileHandles()).size).toBe(1);
    await store!.deleteFileHandle("my-abc123");
    expect(await store!.getFileHandle("my-abc123")).toBeUndefined();
    store!.close();
  });

  it("returns undefined when IndexedDB is unavailable, errors on open, or is blocked", async () => {
    expect(await openLibraryStore({ factory: undefined })).toBeUndefined();
    const errored = createMockIdbFactory({ openError: new DOMException("blocked", "SecurityError") });
    expect(await openLibraryStore({ factory: errored.factory })).toBeUndefined();
    const blocked = createMockIdbFactory({ blocked: true });
    expect(await openLibraryStore({ factory: blocked.factory })).toBeUndefined();
  });

  it("wipeLibraryDb empties documents and fileHandles and records the new generation", async () => {
    const { factory, stores } = createMockIdbFactory();
    const store = await openLibraryStore({ factory });
    await store!.putDocument("diagrams.doc.v1:secret", '{"title":"Private"}');
    await store!.putFileHandle({
      slug: "my-secret",
      sessionId: "s1",
      handle: { kind: "file", name: "secret.json" } as FileHandle,
      name: "secret.json",
    });
    store!.close();

    await wipeLibraryDb("gen-2", { factory });
    expect(stores.get("documents")?.rows.size).toBe(0);
    expect(stores.get("fileHandles")?.rows.size).toBe(0);
    expect(stores.get("lifecycle")?.rows.get("generation")).toEqual({ id: "generation", value: "gen-2" });
  });

  it("refuses writes with LibraryWipedError when the lifecycle generation changed", async () => {
    vi.resetModules();
    const kv = new MemoryKv();
    kv.setItem("diagrams.generation", "gen-1");
    vi.stubGlobal("localStorage", kv);
    vi.stubGlobal("window", { addEventListener: vi.fn(), location: { reload: vi.fn() } });
    vi.stubGlobal("BroadcastChannel", undefined);

    const { startStorageLifecycle } = await import("./storage");
    startStorageLifecycle();
    const dbMod = await import("./libraryDb");
    const { factory, stores } = createMockIdbFactory();
    const db = await dbMod.openLibraryDb(factory);
    const wrapped = dbMod.wrapLibraryDb(db);
    // Simulate another tab wiping the DB and recording gen-2 in lifecycle.
    stores.get("lifecycle")?.rows.set("generation", { id: "generation", value: "gen-2" });

    await expect(wrapped.putDocument("diagrams.doc.v1:late", '{"late":true}')).rejects.toBeInstanceOf(
      dbMod.LibraryWipedError,
    );
    expect(stores.get("documents")?.rows.size).toBe(0);
    wrapped.close();
  });

  it("uses the expected database name and version", () => {
    expect(LIBRARY_DB).toBe("livediagrams-library-v1");
    expect(LIBRARY_DB_VERSION).toBe(1);
    expect(LibraryWipedError).toBeDefined();
    expect(wrapLibraryDb).toBeTypeOf("function");
  });
});

describe("diagramIO with IndexedDB persistence and device file handles", () => {
  const good: DiagramFile = {
    format: "diagrams/v1",
    title: "Payment pipeline",
    nodes: [{ id: "a", stencil: "generic.service", label: "API", x: 0, y: 0 }],
    edges: [],
  };
  const fakeHandle = (name = "payment.diagram.json"): FileHandle => ({
    kind: "file",
    name,
    getFile: async () => new File([], name),
    createWritable: vi.fn(async () => ({ write: vi.fn(), close: vi.fn() })),
  });

  let kv: MemoryKv;
  let store: MemoryLibraryStore;

  beforeEach(() => {
    vi.resetModules();
    kv = new MemoryKv();
    store = new MemoryLibraryStore();
    vi.stubGlobal("localStorage", kv);
    vi.stubGlobal("window", { addEventListener: vi.fn(), dispatchEvent: vi.fn() });
  });

  afterEach(async () => {
    const persistence = await import("./libraryPersistence");
    persistence.resetLibraryPersistence();
  });

  it("stores document bodies in IDB, keeps only the index in localStorage, and survives simulated reload", async () => {
    const io = await import("./diagramIO");
    const persistence = await import("./libraryPersistence");
    expect(await persistence.initLibraryStorage({ store, storage: kv })).toBe(true);

    const slug = io.createLibraryDiagram(good);
    await persistence.flushLibraryWrites();

    // Index lives in localStorage; document body lives in IndexedDB.
    expect(kv.getItem(`diagrams.library-entry.v1:${slug}`)).not.toBeNull();
    expect(kv.getItem(`diagrams.doc.v1:${slug.slice(3)}`)).toBeNull();
    expect(store.docs.has(`diagrams.doc.v1:${slug.slice(3)}`)).toBe(true);

    // Autosave also writes to IDB, not localStorage.
    expect(io.writeAutosave(slug, { ...good, title: "Payment pipeline v2" })).toBe(true);
    await persistence.flushLibraryWrites();
    expect(kv.getItem(`diagrams.autosave.v1:${slug}`)).toBeNull();
    expect(store.docs.get(`diagrams.autosave.v1:${slug}`)).toContain("Payment pipeline v2");

    // Simulate a full page reload: clear in-memory caches and re-hydrate from the same IDB store + localStorage index.
    persistence.resetLibraryPersistence();
    vi.resetModules();
    const reloaded = await import("./diagramIO");
    const reloadedPersistence = await import("./libraryPersistence");
    expect(await reloadedPersistence.initLibraryStorage({ store, storage: kv })).toBe(true);
    expect(reloaded.listLibrary().map((e) => e.title)).toEqual(["Payment pipeline v2"]);
    expect(reloaded.getCurrent(slug)?.title).toBe("Payment pipeline v2");
  });

  it("persists device file handles in IDB across reload, clears stale handles, and restores on delete Undo", async () => {
    const io = await import("./diagramIO");
    const persistence = await import("./libraryPersistence");
    expect(await persistence.initLibraryStorage({ store, storage: kv })).toBe(true);

    const h = fakeHandle("saved.diagram.json");
    const slug = io.createLibraryDiagram(good, { providerId: "device", ref: h, name: h.name, savedAt: 42 });
    await persistence.flushLibraryWrites();
    expect(store.handles.get(slug)).toMatchObject({ slug, name: "saved.diagram.json", savedAt: 42 });

    // Simulated reload restores the persisted handle for the matching sessionId.
    persistence.resetLibraryPersistence();
    vi.resetModules();
    const reloaded = await import("./diagramIO");
    const reloadedPersistence = await import("./libraryPersistence");
    expect(await reloadedPersistence.initLibraryStorage({ store, storage: kv })).toBe(true);
    const restored = reloaded.getSaveTarget(slug);
    expect(restored).toMatchObject({ providerId: "device", ref: h, name: "saved.diagram.json", savedAt: 42 });

    // Delete removes the handle from IDB; Undo restores it.
    const ops = await import("./libraryOps");
    const undo = ops.deleteLibraryDiagram(slug);
    await reloadedPersistence.flushLibraryWrites();
    expect(store.handles.has(slug)).toBe(false);
    expect(undo()).toBe(true);
    await reloadedPersistence.flushLibraryWrites();
    expect(store.handles.get(slug)?.name).toBe("saved.diagram.json");

    // clearSaveTarget removes the handle (e.g. when permission is denied or handle is stale).
    expect(reloaded.clearSaveTarget(slug, reloaded.getDiagramIdentity(slug))).toBe(true);
    await reloadedPersistence.flushLibraryWrites();
    expect(reloaded.getSaveTarget(slug)).toBeUndefined();
    expect(store.handles.has(slug)).toBe(false);
  });

  it("persistAutosave returns false and preserves previous cache when IDB rejects", async () => {
    const io = await import("./diagramIO");
    const persistence = await import("./libraryPersistence");
    expect(await persistence.initLibraryStorage({ store, storage: kv })).toBe(true);
    const slug = io.createLibraryDiagram(good);
    await persistence.flushLibraryWrites();

    store.failAllPuts = true;
    const ops = await import("./libraryOps");
    const ok = await ops.persistAutosave(slug, { ...good, title: "Should fail" }, io.getDiagramIdentity(slug));
    expect(ok).toBe(false);
    expect(io.getCurrent(slug)?.title).toBe("Payment pipeline");
  });

  it("migrates legacy localStorage library documents on startup and removes localStorage copies", async () => {
    // Seed a legacy pre-IDB library entry and document in localStorage.
    const slug = "my-legacy001122";
    const session = { sessionFormat: "diagrams/session/v1", sessionId: "legacy-sess", diagram: good };
    kv.setItem(
      `diagrams.library-entry.v1:${slug}`,
      JSON.stringify({ slug, title: good.title, createdAt: 1, updatedAt: 2, nodes: 1 }),
    );
    kv.setItem("diagrams.doc.v1:legacy001122", JSON.stringify(session));

    const io = await import("./diagramIO");
    const persistence = await import("./libraryPersistence");
    expect(await persistence.initLibraryStorage({ store, storage: kv })).toBe(true);
    expect(kv.getItem("diagrams.doc.v1:legacy001122")).toBeNull();
    expect(kv.getItem(`diagrams.library-entry.v1:${slug}`)).not.toBeNull();
    expect(store.docs.has("diagrams.doc.v1:legacy001122")).toBe(true);
    expect(io.getCurrent(slug)?.title).toBe("Payment pipeline");
  });

  it("falls back to localStorage completely when IndexedDB is unavailable", async () => {
    const slug = "my-fallback0011";
    const session = { sessionFormat: "diagrams/session/v1", sessionId: "fb-sess", diagram: good };
    kv.setItem(
      `diagrams.library-entry.v1:${slug}`,
      JSON.stringify({ slug, title: good.title, createdAt: 1, updatedAt: 2, nodes: 1 }),
    );
    kv.setItem("diagrams.doc.v1:fallback0011", JSON.stringify(session));

    const io = await import("./diagramIO");
    const persistence = await import("./libraryPersistence");
    // No indexedDB in Node -> initLibraryStorage returns false and keeps localStorage mode.
    expect(await persistence.initLibraryStorage()).toBe(false);
    expect(io.getCurrent(slug)?.title).toBe("Payment pipeline");
    const created = io.createLibraryDiagram({ ...good, title: "Fallback created" });
    expect(kv.getItem(`diagrams.doc.v1:${created.slice(3)}`)).not.toBeNull();
  });
});
