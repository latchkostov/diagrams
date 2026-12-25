// A small IndexedDB in memory, for tests in Node: object stores with a key path, transactions that run one after the
// other and are rolled back when they abort, and a limit on what fits. Only what src/versions uses.

type Row = Record<string, unknown>;
interface Store {
  keyPath: string;
  autoIncrement: boolean;
  next: number;
  rows: Map<IDBValidKey, Row>;
}
type Stores = Map<string, Store>;
type Handler = (() => void) | null;

interface FakeRequest {
  result?: unknown;
  error?: unknown;
  onsuccess: Handler;
  onerror: Handler;
}

const sizeOf = (stores: Stores) => {
  let n = 0;
  for (const store of stores.values())
    for (const row of store.rows.values())
      for (const v of Object.values(row))
        n += v instanceof ArrayBuffer ? v.byteLength : typeof v === "string" ? v.length : 8;
  return n;
};
const copy = (stores: Stores): Stores =>
  new Map([...stores].map(([name, s]) => [name, { ...s, rows: new Map(s.rows) }]));

export class FakeIdb {
  /** Bytes that fit, over all databases' values. */
  quota = Infinity;
  /** Opening fails, as in a browser that denies storage; or with the error of this name. */
  denied: boolean | string = false;
  /** The one database it knows: any other is denied. */
  constructor(private readonly name: string) {}
  readonly dbs = new Map<string, { stores: Stores; line: Promise<void> }>();

  databases = async () => [...this.dbs.keys()].map((name) => ({ name, version: 1 }));

  /** What a database takes, as `quota` counts it. */
  used = (db: string) => sizeOf(this.dbs.get(db)!.stores);

  /** The rows of a store, as they are now. */
  rows(db: string, store: string): Row[] {
    return [...(this.dbs.get(db)?.stores.get(store)?.rows.values() ?? [])];
  }

  open = (name: string) => {
    const request: FakeRequest & { onupgradeneeded: Handler; transaction?: unknown } = {
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    };
    queueMicrotask(() => {
      if (this.denied || name !== this.name) {
        request.error = new DOMException("denied", typeof this.denied === "string" ? this.denied : "SecurityError");
        return request.onerror?.();
      }
      const isNew = !this.dbs.has(name);
      if (isNew) this.dbs.set(name, { stores: new Map(), line: Promise.resolve() });
      const db = this.dbs.get(name)!;
      request.result = {
        createObjectStore: (store: string, o: { keyPath: string; autoIncrement?: boolean }) =>
          db.stores.set(store, { keyPath: o.keyPath, autoIncrement: !!o.autoIncrement, next: 1, rows: new Map() }),
        transaction: () => this.transaction(db),
        close: () => {},
      };
      let aborted = false;
      if (isNew) {
        request.transaction = { abort: () => (aborted = true) };
        request.onupgradeneeded?.();
      }
      if (!aborted) return request.onsuccess?.();
      this.dbs.delete(name);
      request.error = new DOMException("aborted", "AbortError");
      request.onerror?.();
    });
    return request;
  };

  private transaction(db: { stores: Stores; line: Promise<void> }) {
    const queue: (() => void)[] = [];
    let aborted = false;
    const tx = {
      error: null as unknown,
      oncomplete: null as Handler,
      onabort: null as Handler,
      onerror: null as Handler,
      abort: () => void (aborted = true),
      objectStore: (name: string) => {
        const ask = (run: (store: Store) => unknown) => {
          const request: FakeRequest = { onsuccess: null, onerror: null };
          queue.push(() => {
            request.result = run(db.stores.get(name)!);
            request.onsuccess?.();
          });
          return request;
        };
        const put = (value: Row) =>
          ask((store) => {
            const row = structuredClone(value);
            if (store.autoIncrement && row[store.keyPath] === undefined) row[store.keyPath] = store.next++;
            const key = row[store.keyPath] as IDBValidKey;
            store.rows.set(key, row);
            if (sizeOf(db.stores) > this.quota) throw new DOMException("full", "QuotaExceededError");
            return key;
          });
        return {
          get: (key: IDBValidKey) => ask((s) => structuredClone(s.rows.get(key))),
          getAll: () => ask((s) => [...s.rows.values()].map((row) => structuredClone(row))),
          put,
          add: put,
          delete: (key: IDBValidKey) => ask((s) => void s.rows.delete(key)),
          clear: () => ask((s) => s.rows.clear()),
        };
      },
    };
    db.line = db.line.then(async () => {
      const before = copy(db.stores);
      try {
        // Its first requests are made after this transaction was handed out.
        await Promise.resolve();
        for (let run = queue.shift(); run && !aborted; run = queue.shift()) {
          run();
          await Promise.resolve();
        }
      } catch (error) {
        tx.error = error;
        aborted = true;
      }
      if (!aborted) return tx.oncomplete?.();
      db.stores = before;
      tx.onabort?.();
    });
    return tx;
  }
}
