import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileHandle } from "../interop/files";
import {
  closeFileHandleDb,
  deleteFileHandle,
  FILE_HANDLES_DB,
  FILE_HANDLES_STORE,
  getFileHandle,
  putFileHandle,
  wipeFileHandles,
} from "./fileHandleStore";

interface FakeDbState {
  exists: boolean;
  version: number;
  stores: Map<string, Map<string, unknown>>;
  openCount: number;
  lastDb?: FakeDatabase;
  hangOpen?: boolean;
  lateResolve?: () => void;
  blockOpen?: boolean;
  failOpen?: Error;
  failDatabases?: boolean;
  omitDatabases?: boolean;
  abortNextClear?: boolean;
  throwInvalidStateOnNextTx?: boolean;
}

class FakeDatabase {
  closed = false;
  onversionchange: ((this: IDBDatabase, ev: IDBVersionChangeEvent) => unknown) | null = null;
  onclose: ((this: IDBDatabase, ev: Event) => unknown) | null = null;
  constructor(private state: FakeDbState) {}
  get objectStoreNames(): DOMStringList {
    const names = [...this.state.stores.keys()];
    return {
      length: names.length,
      contains: (name: string) => names.includes(name),
      item: (i: number) => names[i] ?? null,
      [Symbol.iterator]: () => names[Symbol.iterator](),
    } as unknown as DOMStringList;
  }
  createObjectStore(name: string) {
    if (!this.state.stores.has(name)) this.state.stores.set(name, new Map());
    return {} as IDBObjectStore;
  }
  close() {
    this.closed = true;
  }
  transaction(storeName: string, _mode?: IDBTransactionMode): IDBTransaction {
    if (this.closed || this.state.throwInvalidStateOnNextTx) {
      this.state.throwInvalidStateOnNextTx = false;
      throw new DOMException("The database connection is closing.", "InvalidStateError");
    }
    const storeMap = this.state.stores.get(storeName);
    if (!storeMap) throw new DOMException("Not found", "NotFoundError");
    let aborted = false;
    const tx: Partial<IDBTransaction> = {
      error: null,
      oncomplete: null,
      onerror: null,
      onabort: null,
      abort() {
        aborted = true;
        queueMicrotask(() => tx.onabort?.call(tx as IDBTransaction, new Event("abort")));
      },
      objectStore: () =>
        ({
          get: (key: string) => {
            const req: Partial<IDBRequest> = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              if (aborted) return;
              (req as { result: unknown }).result = storeMap.get(key);
              req.onsuccess?.call(req as IDBRequest, new Event("success"));
              tx.oncomplete?.call(tx as IDBTransaction, new Event("complete"));
            });
            return req as IDBRequest;
          },
          put: (value: { slug: string }) => {
            const req: Partial<IDBRequest> = { result: value.slug, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              if (aborted) return;
              storeMap.set(value.slug, value);
              req.onsuccess?.call(req as IDBRequest, new Event("success"));
              tx.oncomplete?.call(tx as IDBTransaction, new Event("complete"));
            });
            return req as IDBRequest;
          },
          delete: (key: string) => {
            const req: Partial<IDBRequest> = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              if (aborted) return;
              storeMap.delete(key);
              req.onsuccess?.call(req as IDBRequest, new Event("success"));
              tx.oncomplete?.call(tx as IDBTransaction, new Event("complete"));
            });
            return req as IDBRequest;
          },
          clear: () => {
            const req: Partial<IDBRequest> = { result: undefined, error: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
              if (this.state.abortNextClear) {
                this.state.abortNextClear = false;
                (tx as { error: DOMException | null }).error = new DOMException("aborted", "AbortError");
                tx.abort!();
                return;
              }
              if (aborted) return;
              storeMap.clear();
              req.onsuccess?.call(req as IDBRequest, new Event("success"));
              tx.oncomplete?.call(tx as IDBTransaction, new Event("complete"));
            });
            return req as IDBRequest;
          },
        }) as unknown as IDBObjectStore,
    };
    return tx as IDBTransaction;
  }
}

function createFakeIdb() {
  const state: FakeDbState = {
    exists: false,
    version: 0,
    stores: new Map(),
    openCount: 0,
  };
  const factory: Partial<IDBFactory> = {
    open(name: string, version = 1): IDBOpenDBRequest {
      if (name !== FILE_HANDLES_DB) throw new Error(`Unexpected DB ${name}`);
      state.openCount++;
      const req: Partial<IDBOpenDBRequest> = {
        result: undefined,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const finishOpen = () => {
        if (state.failOpen) {
          (req as { error: Error | null }).error = state.failOpen;
          req.onerror?.call(req as IDBOpenDBRequest, new Event("error"));
          return;
        }
        if (state.blockOpen) {
          req.onblocked?.call(req as IDBOpenDBRequest, new Event("blocked") as IDBVersionChangeEvent);
          return;
        }
        const db = new FakeDatabase(state);
        state.lastDb = db;
        (req as { result: IDBDatabase }).result = db as unknown as IDBDatabase;
        if (!state.exists || state.version < version) {
          const oldVersion = state.exists ? state.version : 0;
          let upgradeAborted = false;
          (req as { transaction: IDBTransaction | null }).transaction = {
            abort() {
              upgradeAborted = true;
            },
          } as unknown as IDBTransaction;
          req.onupgradeneeded?.call(
            req as IDBOpenDBRequest,
            { oldVersion, newVersion: version } as IDBVersionChangeEvent,
          );
          if (upgradeAborted) {
            if (oldVersion === 0) {
              state.exists = false;
              state.stores.clear();
            }
            (req as { error: DOMException | null }).error = new DOMException("aborted", "AbortError");
            req.onerror?.call(req as IDBOpenDBRequest, new Event("error"));
            return;
          }
          state.exists = true;
          state.version = version;
        }
        req.onsuccess?.call(req as IDBOpenDBRequest, new Event("success"));
      };
      if (state.hangOpen) {
        state.lateResolve = finishOpen;
      } else {
        queueMicrotask(finishOpen);
      }
      return req as IDBOpenDBRequest;
    },
    databases: async () => {
      if (state.failDatabases) throw new Error("databases unavailable");
      return state.exists ? [{ name: FILE_HANDLES_DB, version: state.version }] : [];
    },
  };
  const getFactory = (): IDBFactory => {
    if (state.omitDatabases) {
      const { databases: _omit, ...rest } = factory;
      return rest as IDBFactory;
    }
    return factory as IDBFactory;
  };
  return { state, getFactory };
}

const fakeHandle = (name: string): FileHandle => ({
  kind: "file",
  name,
  getFile: async () => new File([], name),
  createWritable: async () => ({ write: async () => {}, close: async () => {} }),
});

describe("fileHandleStore", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("persists and restores a handle bound to its slug and sessionId, and ignores mismatched sessions", async () => {
    const { state, getFactory } = createFakeIdb();
    const factory = getFactory();
    const handle = fakeHandle("orders.diagram.json");

    // Reading before anything is stored returns undefined without creating an empty database.
    expect(await getFileHandle("my-abc123", "sess-1", { factory })).toBeUndefined();
    expect(state.exists).toBe(false);

    expect(
      await putFileHandle(
        { slug: "my-abc123", sessionId: "sess-1", handle, name: "orders.diagram.json", savedAt: 1234 },
        { factory },
      ),
    ).toBe(true);
    expect(state.exists).toBe(true);

    expect(await getFileHandle("my-abc123", "sess-1", { factory })).toEqual({
      slug: "my-abc123",
      sessionId: "sess-1",
      handle,
      name: "orders.diagram.json",
      savedAt: 1234,
    });
    // A replaced or duplicated diagram has a different sessionId and must never inherit the handle.
    expect(await getFileHandle("my-abc123", "sess-2", { factory })).toBeUndefined();
    expect(await getFileHandle("my-other1", "sess-1", { factory })).toBeUndefined();
  });

  it("falls back to undefined/false on timeout and closes a late-opening database", async () => {
    const { state, getFactory } = createFakeIdb();
    const factory = getFactory();
    state.hangOpen = true;

    const reading = getFileHandle("my-abc123", "sess-1", { factory, timeoutMs: 25 });
    expect(await reading).toBeUndefined();

    // If the hung open eventually finishes later, the late DB connection is closed immediately.
    state.hangOpen = false;
    state.exists = true;
    state.version = 1;
    state.stores.set(FILE_HANDLES_STORE, new Map());
    state.lateResolve?.();
    expect(state.lastDb?.closed).toBe(true);

    // Subsequent normal calls still work once IDB recovers.
    const handle = fakeHandle("recovered.diagram.json");
    expect(
      await putFileHandle({ slug: "my-abc123", sessionId: "sess-1", handle, name: handle.name }, { factory }),
    ).toBe(true);
    expect((await getFileHandle("my-abc123", "sess-1", { factory }))?.name).toBe("recovered.diagram.json");
  });

  it("fails fast on blocked open without hanging", async () => {
    const { state, getFactory } = createFakeIdb();
    const factory = getFactory();
    state.blockOpen = true;
    expect(await getFileHandle("my-abc123", "sess-1", { factory, timeoutMs: 2_000 })).toBeUndefined();
  });

  it("drops the connection on versionchange and close and reopens lazily on next use", async () => {
    const { state, getFactory } = createFakeIdb();
    const factory = getFactory();
    const handle = fakeHandle("orders.diagram.json");

    expect(
      await putFileHandle({ slug: "my-abc123", sessionId: "sess-1", handle, name: handle.name }, { factory }),
    ).toBe(true);
    const firstDb = state.lastDb!;
    expect(state.openCount).toBe(1);

    // Simulate another tab triggering versionchange.
    firstDb.onversionchange?.call(
      firstDb as unknown as IDBDatabase,
      new Event("versionchange") as IDBVersionChangeEvent,
    );
    expect(firstDb.closed).toBe(true);

    expect((await getFileHandle("my-abc123", "sess-1", { factory }))?.name).toBe("orders.diagram.json");
    expect(state.openCount).toBe(2);
    const secondDb = state.lastDb!;
    expect(secondDb).not.toBe(firstDb);

    // Simulate browser unexpectedly closing the DB connection (db.onclose).
    secondDb.onclose?.call(secondDb as unknown as IDBDatabase, new Event("close"));
    expect((await getFileHandle("my-abc123", "sess-1", { factory }))?.name).toBe("orders.diagram.json");
    expect(state.openCount).toBe(3);

    // Even if InvalidStateError is thrown before onclose fires, runTx drops and reopens once.
    state.throwInvalidStateOnNextTx = true;
    expect((await getFileHandle("my-abc123", "sess-1", { factory }))?.name).toBe("orders.diagram.json");
    expect(state.openCount).toBe(4);
  });

  it("deletes a handle record cleanly without creating a missing database", async () => {
    const { state, getFactory } = createFakeIdb();
    const factory = getFactory();
    expect(await deleteFileHandle("my-abc123", { factory })).toBe(true);
    expect(state.exists).toBe(false);

    const handle = fakeHandle("orders.diagram.json");
    await putFileHandle({ slug: "my-abc123", sessionId: "sess-1", handle, name: handle.name }, { factory });
    expect(await deleteFileHandle("my-abc123", { factory })).toBe(true);
    expect(await getFileHandle("my-abc123", "sess-1", { factory })).toBeUndefined();
  });

  it("wipes stored handles and rejects rather than silently succeeding when wipe fails", async () => {
    const { state, getFactory } = createFakeIdb();
    const factory = getFactory();

    // No database yet: wipe is a clean no-op and does not create one.
    await expect(wipeFileHandles({ factory })).resolves.toBeUndefined();
    expect(state.exists).toBe(false);

    const handle = fakeHandle("secret.diagram.json");
    await putFileHandle({ slug: "my-abc123", sessionId: "sess-1", handle, name: handle.name }, { factory });

    // An aborted clear transaction must reject so Clear device reports the failure.
    state.abortNextClear = true;
    await expect(wipeFileHandles({ factory })).rejects.toThrow();
    expect((await getFileHandle("my-abc123", "sess-1", { factory }))?.name).toBe("secret.diagram.json");

    // An open failure when the DB exists must reject.
    state.failOpen = new DOMException("blocked", "UnknownError");
    await expect(wipeFileHandles({ factory })).rejects.toThrow();

    // Even when databases() is unavailable, an open failure must reject (never silently succeed).
    state.omitDatabases = true;
    await expect(wipeFileHandles({ factory: getFactory() })).rejects.toThrow();
    state.omitDatabases = false;
    state.failOpen = undefined;

    // Retrying once IDB recovers clears the store completely.
    await expect(wipeFileHandles({ factory })).resolves.toBeUndefined();
    expect(await getFileHandle("my-abc123", "sess-1", { factory })).toBeUndefined();
    closeFileHandleDb(factory);
  });
});

describe("diagramIO integration with fileHandleStore", () => {
  it("persists, hydrates, refreshes cross-tab handles, deletes on library delete, and rejects mismatched sessions", async () => {
    vi.resetModules();
    const storageMap = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return storageMap.size;
      },
      key: (i: number) => [...storageMap.keys()][i] ?? null,
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => void storageMap.set(k, v),
      removeItem: (k: string) => void storageMap.delete(k),
    });
    const { state, getFactory } = createFakeIdb();
    vi.stubGlobal("indexedDB", getFactory());

    try {
      const io = await import("./diagramIO");
      const store = await import("./fileHandleStore");
      const good = {
        format: "diagrams/v1" as const,
        title: "Orders",
        nodes: [{ id: "a", stencil: "kafka.topic", label: "A", x: 0, y: 0 }],
        edges: [],
      };
      const h1 = fakeHandle("orders.diagram.json");
      const slug = io.createLibraryDiagram(good, { providerId: "device", ref: h1, name: h1.name, savedAt: 100 });
      const identity = io.getDiagramIdentity(slug);

      // Wait for lazy putFileHandle to settle.
      await expect.poll(async () => (await store.getFileHandle(slug, identity))?.name).toBe("orders.diagram.json");

      // Another tab saves the same diagram to a newer file in IDB: Save resolves IDB fresh and picks it up.
      const h2 = fakeHandle("orders-v2.diagram.json");
      await store.putFileHandle({ slug, sessionId: identity, handle: h2, name: h2.name, savedAt: 200 });
      const resolved = await io.resolveDeviceSaveTarget(slug, identity);
      expect(resolved?.name).toBe("orders-v2.diagram.json");
      expect(resolved?.ref).toBe(h2);

      // Duplicating the diagram creates a fresh sessionId and never inherits the handle.
      const copy = io.duplicateLibraryDiagram(slug);
      expect(await io.resolveDeviceSaveTarget(copy, io.getDiagramIdentity(copy))).toBeUndefined();

      // Deleting the library entry deletes its handle record from IDB; Undo puts it back.
      const undo = io.deleteLibraryDiagram(slug);
      await expect.poll(async () => store.getFileHandle(slug, identity)).toBeUndefined();
      expect(undo()).toBe(true);
      await expect.poll(async () => (await store.getFileHandle(slug, identity))?.name).toBe("orders-v2.diagram.json");

      // Binding a cloud provider removes the old device handle from IDB.
      expect(
        io.bindSaveTarget(slug, { providerId: "onedrive", ref: { id: "od-1" }, name: "cloud.diagram.json" }, identity),
      ).toBe(true);
      await expect.poll(async () => store.getFileHandle(slug, identity)).toBeUndefined();
      expect(state.stores.get(FILE_HANDLES_STORE)?.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
