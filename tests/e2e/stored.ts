import type { Page } from "@playwright/test";

/** Everything this browser stores for the page, as text: compressed versions unpacked. */
export const everythingStored = (page: Page) =>
  page.evaluate(async () => {
    const found = Object.entries(localStorage).map(([k, v]) => `${k}=${v}`);
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(String(name));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of db.objectStoreNames) {
        const rows = await new Promise<Record<string, unknown>[]>((resolve) => {
          const all = db.transaction(store).objectStore(store).getAll();
          all.onsuccess = () => resolve(all.result);
        });
        for (const r of rows) {
          const body =
            r?.body instanceof ArrayBuffer
              ? await new Response(new Blob([r.body]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
              : "";
          found.push(`${name}/${store}: ${JSON.stringify(r)}${body}`);
        }
      }
      db.close();
    }
    return found.filter((line) => !line.startsWith("diagrams.generation")).join("\n");
  });
