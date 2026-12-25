import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import { FakeIdb } from "../test/fakeIdb";
import type { VersionRow } from "./plan";

// Which moments leave a version, through the real save (src/lib/diagramIO.ts), with a clock of its own. Node has no
// browser: storage in memory, a window that only carries events, and a fresh set of modules per page.

const said = vi.hoisted(() => ({ noRoom: vi.fn(), private: vi.fn() }));
vi.mock("./notices", () => ({ sayNoRoom: said.noRoom, sayPrivate: said.private }));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const DB = "livediagrams-versions-v1";

class MemoryStorage {
  m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

let local: MemoryStorage;
let idb: FakeIdb;

/** Opens a page (a tab): modules of its own, on the same storage. */
async function page() {
  vi.resetModules();
  const win = new EventTarget();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  const io = await import("../lib/diagramIO");
  const recorder = await import("./recorder");
  const store = await import("./store");
  const { transact } = await import("./db");
  return {
    ...io,
    ...recorder,
    ...store,
    transact,
    win,
    /** An edit, saved. */
    save: (slug: string, d: DiagramFile) => io.writeAutosave(slug, d, io.getDiagramIdentity(slug)),
    /** Causes and dates in minutes since the start, newest first. */
    async kept(slug: string) {
      await recorder.settled();
      return (await store.listVersions(slug)).map((r) => `${r.cause} ${Math.round((r.at - START) / MINUTE)}`);
    },
    async labels(slug: string) {
      await recorder.settled();
      const rows = await store.listVersions(slug);
      return Promise.all(rows.map(async (r) => (await store.readVersion(r))?.nodes.map((n) => n.label).join()));
    },
  };
}

const START = Date.UTC(2026, 2, 2, 9);
const at = (minutes: number) => vi.setSystemTime(START + minutes * MINUTE);

const shop = (...labels: string[]): DiagramFile => ({
  format: "diagrams/v1",
  title: "Shop",
  nodes: labels.map((label, i) => ({ id: `n${i}`, stencil: "service", label, x: i * 200, y: 0 })),
  edges: [],
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
  local = new MemoryStorage();
  idb = new FakeIdb(DB);
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  vi.stubGlobal("indexedDB", idb);
  said.noRoom.mockClear();
  said.private.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("when a version is kept", () => {
  it("keeps a diagram as it was opened, after a break, and every quarter of an hour of work", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("Orders"));
    at(1);
    p.save(slug, shop("Orders", "Mail"));
    expect(await p.labels(slug)).toEqual(["Orders"]);
    for (let m = 2; m < 40; m++) {
      at(m);
      p.save(slug, shop("Orders", `Mail ${m}`));
    }
    expect(await p.kept(slug)).toEqual(["work 30", "work 15", "opened 0"]);
    // The next morning: the version is from when it was last edited.
    at(24 * 60);
    p.save(slug, shop("Orders", "Stock"));
    expect((await p.kept(slug))[0]).toBe("break 39");
    expect((await p.labels(slug))[0]).toBe("Orders,Mail 39");
  });

  it("keeps nothing of a blank diagram, or for a look around that edits nothing", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop());
    p.save(slug, shop("Orders"));
    expect(await p.kept(slug)).toEqual([]);
    expect(idb.dbs.size).toBe(0);
  });

  it("keeps the state from before a run of AI changes once, however many calls it takes", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("Orders"));
    const id = p.getDiagramIdentity(slug);
    p.save(slug, shop("Orders", "Mail"));
    at(2);
    // Not saved yet when the agent starts: the version has it all the same.
    p.changedBy("ai", id, shop("Orders", "Mail", "Typed just now"));
    p.save(slug, shop("Agent 1"));
    at(3);
    p.changedBy("ai", id, shop("Agent 1"));
    p.save(slug, shop("Agent 2"));
    expect(await p.kept(slug)).toEqual(["ai 2", "opened 0"]);
    expect((await p.labels(slug))[0]).toBe("Orders,Mail,Typed just now");
    // A person's edit ends the run.
    at(4);
    p.save(slug, shop("Agent 2", "Mine"));
    p.changedBy("ai", id, shop("Agent 2", "Mine"));
    p.save(slug, shop("Agent 3"));
    expect((await p.kept(slug))[0]).toBe("ai 4");
  });

  it("doesn't take one diagram's AI change for another's", async () => {
    const p = await page();
    const [a, b] = [p.createLibraryDiagram(shop("A")), p.createLibraryDiagram(shop("B"))];
    p.changedBy("ai", p.getDiagramIdentity(a), shop("A"));
    p.save(b, shop("B", "Mail"));
    expect(await p.kept(b)).toEqual(["opened 0"]);
  });

  it("keeps what a large deletion takes, and what a restore replaces", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A", "B", "C", "D", "E", "F", "G", "H"));
    p.save(slug, shop("A", "B", "C", "D", "E", "F", "G", "Hh"));
    at(1);
    p.save(slug, shop("A"));
    at(2);
    p.changedBy("restore", p.getDiagramIdentity(slug), shop("A"));
    p.save(slug, shop("A", "B"));
    expect(await p.kept(slug)).toEqual(["restore 2", "deletion 0", "opened 0"]);
    expect((await p.labels(slug))[1]).toBe("A,B,C,D,E,F,G,Hh");
  });

  it("starts an example's history with the example", async () => {
    const p = await page();
    const { examples, loadExample } = await import("../examples");
    const example = examples.find((e) => !e.localOnly)!.slug;
    const original = await loadExample(example);
    const edited = { ...original, nodes: [...original.nodes, ...shop("Mine").nodes] };
    const { slug } = p.copyEditedExample(example, edited, p.getDiagramIdentity(example))!;
    await p.settled();
    const rows = await p.listVersions(slug);
    expect(rows.map((r) => r.cause)).toEqual(["opened"]);
    expect((await p.readVersion(rows[0]))!.nodes).toHaveLength(original.nodes.length);
  });

  it("goes on when the clock was ahead", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    at(500 * 24 * 60);
    p.save(slug, shop("A", "B"));
    at(0);
    p.save(slug, shop("A", "C"));
    at(20);
    p.save(slug, shop("A", "D"));
    expect(await p.labels(slug)).toEqual(["A,C", "A,B", "A"]);
  });
});

describe("two tabs", () => {
  it("keeps what the other tab saved before writing over it, and one copy of what both have", async () => {
    const one = await page();
    const slug = one.createLibraryDiagram(shop("A"));
    one.save(slug, shop("A", "one"));
    await one.settled();
    const two = await page();
    at(3);
    two.save(slug, shop("A", "two"));
    await two.settled();
    at(4);
    one.win.dispatchEvent(Object.assign(new Event("storage"), { key: `${one.ENTRY_PREFIX}${slug}` }));
    one.save(slug, shop("A", "one again"));
    expect(await one.kept(slug)).toEqual(["tab 3", "opened 0"]);
    expect((await one.labels(slug))[0]).toBe("A,two");
  });

  it("keeps the same state once when both offer it at the same moment", async () => {
    const one = await page();
    const slug = one.createLibraryDiagram(shop("A"));
    const two = await page();
    const offer = { slug, cause: "break" as const, at: START, content: shop("A") };
    expect((await Promise.all([one.keep(offer), two.keep(offer)])).sort()).toEqual(["kept", "same"]);
    expect(idb.rows(DB, "versions")).toHaveLength(1);
    expect(idb.rows(DB, "bodies")).toHaveLength(1);
  });

  it("writes nothing from a tab that hasn't heard that everything was cleared", async () => {
    local.setItem("diagrams.generation", "this one");
    const old = await page();
    (await import("../lib/storage")).startStorageLifecycle();
    const slug = old.createLibraryDiagram(shop("A"));
    old.save(slug, shop("A", "B"));
    await old.settled();
    // Cleared in another tab; the message about it is still on its way.
    await (await import("./db")).wipeVersions("the next one");
    expect(idb.rows(DB, "versions")).toHaveLength(0);
    expect(await old.keep({ slug, cause: "work", at: START, content: shop("late") })).toBe("refused");
    expect(idb.rows(DB, "versions")).toHaveLength(0);
    expect(idb.rows(DB, "bodies")).toHaveLength(0);
  });
});

describe("what's in a version", () => {
  it("has the diagram only: no review comments, no private mark, not what is collapsed", async () => {
    const p = await page();
    const { bare } = await import("./store");
    const d = {
      ...shop("A"),
      groups: [{ id: "g", label: "Team", x: 0, y: 0, width: 10, height: 10, collapsed: true }],
      comments: [{ id: "c", text: "secret remark" }],
    } as unknown as DiagramFile;
    const slug = p.createLibraryDiagram(d);
    await p.keep({ slug, cause: "work", at: START, content: d });
    const text = JSON.stringify(bare(d));
    expect(text).not.toMatch(/remark|collapsed|private/);
    expect((await p.readVersion((await p.listVersions(slug))[0]))!.groups).toEqual([
      expect.not.objectContaining({ collapsed: true }),
    ]);
  });

  it("lists a damaged version and one from a newer app, reads neither, and lets them be deleted", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    for (const label of ["one", "two", "three"]) await p.keep({ slug, cause: "ai", at: START, content: shop(label) });
    await p.transact("change", ({ versions, bodies }) => {
      versions.put({ ...(idb.rows(DB, "versions")[0] as object), v: 9, cause: "dream" });
      bodies.put({ id: 2, body: new ArrayBuffer(12) });
      versions.put({ id: 99, nonsense: true });
    });
    const rows = await p.listVersions(slug);
    expect(rows.map((r) => r.id)).toEqual([3, 2, 1]);
    const read = await Promise.all(rows.map(p.readVersion));
    expect(read.map((d) => d?.nodes[0].label)).toEqual(["three", undefined, undefined]);
    await p.takeVersions((r: VersionRow) => r.id < 3);
    expect(await p.listVersions(slug)).toHaveLength(1);
    // What isn't a version at all goes with the next one that's kept.
    await p.keep({ slug, cause: "ai", at: START, content: shop("four") });
    expect(idb.rows(DB, "versions").map((r) => r.id)).toEqual([3, 4]);
  });
});

describe("naming", () => {
  it("names a version, takes the name away again, and keeps one saved by hand either way", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    p.save(slug, shop("B"));
    expect(await p.saveVersion(slug, shop("B"), "  Before the sale ")).toBe("kept");
    expect(await p.saveVersion(slug, shop("B"), "")).toBe("kept");
    await p.settled();
    const [plain, sale, opened] = await p.listVersions(slug);
    expect(sale).toMatchObject({ name: "Before the sale", named: true, cause: "saved" });
    expect(plain.name).toBeUndefined();
    await p.nameVersion(opened.id, "The first");
    await p.nameVersion(sale.id, "");
    const [, after, first] = await p.listVersions(slug);
    expect(after).toMatchObject({ named: true });
    expect(after).not.toHaveProperty("name");
    expect(first).toMatchObject({ named: true, name: "The first" });
    await p.nameVersion(opened.id, "");
    expect((await p.listVersions(slug))[2]).not.toHaveProperty("named");
  });
});

describe("what leaves nothing behind", () => {
  const stored = () => JSON.stringify([idb.rows(DB, "versions"), idb.rows(DB, "bodies"), [...local.m]]);

  it("keeps nothing of a private diagram, and lets go of what there was", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    p.save(slug, shop("B"));
    p.save(slug, shop("C"));
    expect(await p.kept(slug)).toHaveLength(1);
    p.setDiagramPrivate(slug, true);
    expect(await p.kept(slug)).toEqual([]);
    expect(idb.rows(DB, "bodies")).toHaveLength(0);
    await vi.waitFor(() => expect(said.private).toHaveBeenCalledWith(1));
    at(60);
    p.save(slug, shop("D"));
    expect(await p.saveVersion(slug, shop("D"), "Mine")).toBe("refused");
    expect(await p.kept(slug)).toEqual([]);
    // Not in the copy put aside when the page closes, either.
    p.win.dispatchEvent(new Event("pagehide"));
    expect(stored()).not.toContain("version-aside");
    p.setDiagramPrivate(slug, false);
    expect(await p.labels(slug)).toEqual(["A"]);
  });

  it("deletes a diagram's versions with it, and Undo brings both back", async () => {
    const p = await page();
    const [slug, other] = [p.createLibraryDiagram(shop("A")), p.createLibraryDiagram(shop("Other"))];
    p.save(slug, shop("B"));
    p.save(other, shop("Other", "B"));
    expect(await p.kept(slug)).toHaveLength(1);
    const undo = p.deleteLibraryDiagram(slug);
    await p.settled();
    expect(idb.rows(DB, "versions").map((r) => r.slug)).toEqual([other]);
    expect(idb.rows(DB, "bodies")).toHaveLength(1);
    expect(said.private).not.toHaveBeenCalled();
    expect(undo()).toBe(true);
    expect(await p.labels(slug)).toEqual(["A"]);
  });
});

describe("when storage doesn't play along", () => {
  it("makes room by dropping older automatic ones, never a named one", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    await p.saveVersion(slug, shop("Mine"), "Mine");
    for (let n = 0; n < 6; n++) await p.keep({ slug, cause: "ai", at: START, content: shop(`v${n}`) });
    idb.quota = idb.used(DB) + 50;
    expect(await p.keep({ slug, cause: "ai", at: START, content: shop("last one") })).toBe("kept");
    expect((await p.labels(slug)).slice(-1)).toEqual(["Mine"]);
    expect((await p.labels(slug))[0]).toBe("last one");
    expect(await p.listVersions(slug)).toHaveLength(5);
  });

  it("saves the diagram whatever happens, and says once that there's no room", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    idb.quota = 0;
    for (let n = 0; n < 3; n++) {
      at(n * 60);
      expect(p.save(slug, shop("A", `edit ${n}`))).toBe(true);
      await p.settled();
    }
    expect(p.getCurrent(slug)!.nodes[1].label).toBe("edit 2");
    await vi.waitFor(() => expect(said.noRoom).toHaveBeenCalledTimes(1));
  });

  it("saves the diagram where the browser denies the history, or has nothing to keep it in", async () => {
    for (const break_ of [() => (idb.denied = true), () => vi.stubGlobal("indexedDB", undefined)]) {
      break_();
      const p = await page();
      const slug = p.createLibraryDiagram(shop("A"));
      expect(p.save(slug, shop("A", "B"))).toBe(true);
      await expect(p.settled()).rejects.toThrow();
      await expect(p.listVersions(slug)).rejects.toThrow();
      expect(p.getCurrent(slug)!.nodes).toHaveLength(2);
      expect(said.noRoom).not.toHaveBeenCalled();
    }
  });

  it("keeps on the next visit what the page had no time for", async () => {
    const one = await page();
    const slug = one.createLibraryDiagram(shop("A"));
    one.save(slug, shop("B"));
    one.win.dispatchEvent(new Event("pagehide"));
    expect(idb.dbs.size).toBe(0);
    at(DAY / MINUTE);
    const two = await page();
    expect(await two.kept(slug)).toEqual(["opened 0"]);
    expect([...local.m.keys()].filter((k) => k.includes("aside"))).toEqual([]);
  });
});

describe("before the recorder has loaded", () => {
  it("has the state from before the first save", async () => {
    vi.resetModules();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", new EventTarget());
    const io = await import("../lib/diagramIO");
    const { saves } = await import("./hook");
    const slug = io.createLibraryDiagram(shop("A"));
    io.writeAutosave(slug, shop("B"), io.getDiagramIdentity(slug));
    io.writeAutosave(slug, shop("C"), io.getDiagramIdentity(slug));
    expect(saves.early.length).toBeLessThanOrEqual(2);
    const { settled } = await import("./recorder");
    const { listVersions, readVersion } = await import("./store");
    await settled();
    const rows = await listVersions(slug);
    expect(rows).toHaveLength(1);
    expect((await readVersion(rows[0]))!.nodes[0].label).toBe("A");
  });
});
