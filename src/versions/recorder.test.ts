import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import { FakeIdb } from "../test/fakeIdb";
import type { VersionRow } from "./plan";

// Which moments leave a version, through the real save (src/lib/diagramIO.ts), with a clock of its own. Node has no
// browser: storage in memory, a window that only carries events, and a fresh set of modules per page.

const said = vi.hoisted(() => ({ noRoom: vi.fn(), private: vi.fn(), toast: vi.fn() }));
vi.mock("./notices", () => ({ sayNoRoom: said.noRoom, sayPrivate: said.private }));
vi.mock("../interop/ui/toast", async (actual) => ({ ...(await actual<object>()), notify: said.toast }));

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

/** Opens a page (a tab) as far as every page goes: nothing of the history but its hook. */
async function fresh() {
  vi.resetModules();
  const win = new EventTarget();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  const io = await import("../lib/diagramIO");
  const { forgetting, saves } = await import("./hook");
  return { ...io, forgetting, saves, win };
}

/** Opens a page and its history: modules of its own, on the same storage. */
async function page() {
  const { win, forgetting, saves, ...io } = await fresh();
  const recorder = await import("./recorder");
  const store = await import("./store");
  const { transact } = await import("./db");
  return {
    ...io,
    ...recorder,
    ...store,
    transact,
    saves,
    forgetting,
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

const remark = (text = "secret remark") => [
  { id: "t1", target: "n0", messages: [{ id: "m1", by: "Mira", time: "2026-03-02T08:00:00.000Z", text }] },
];
const talked = (d: DiagramFile, text?: string): DiagramFile => ({ ...d, comments: remark(text) });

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
  said.toast.mockClear();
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
    p.changedBy("ai", id, shop("Orders", "Mail", "Typed just now"), shop("Agent 1"));
    p.save(slug, shop("Agent 1"));
    at(3);
    p.changedBy("ai", id, shop("Agent 1"), shop("Agent 2"));
    p.save(slug, shop("Agent 2"));
    expect(await p.kept(slug)).toEqual(["ai 2", "opened 0"]);
    expect((await p.labels(slug))[0]).toBe("Orders,Mail,Typed just now");
    // A person's edit ends the run.
    at(4);
    p.save(slug, shop("Agent 2", "Mine"));
    p.changedBy("ai", id, shop("Agent 2", "Mine"), shop("Agent 3"));
    p.save(slug, shop("Agent 3"));
    expect((await p.kept(slug))[0]).toBe("ai 4");
  });

  it("doesn't take one diagram's AI change for another's", async () => {
    const p = await page();
    const [a, b] = [p.createLibraryDiagram(shop("A")), p.createLibraryDiagram(shop("B"))];
    p.changedBy("ai", p.getDiagramIdentity(a), shop("A"), shop("A", "Agent"));
    p.save(b, shop("B", "Mail"));
    expect(await p.kept(b)).toEqual(["opened 0"]);
    // Nor for that of an example's copy, which has no document of its own until this save.
    const { examples, loadExample } = await import("../examples");
    const example = examples.find((e) => !e.localOnly)!.slug;
    const original = await loadExample(example);
    const edited = { ...original, nodes: [...original.nodes, ...shop("Mine").nodes] };
    const copy = p.copyEditedExample(example, edited, p.getDiagramIdentity(example))!.slug;
    expect(await p.kept(copy)).toEqual(["opened 0"]);
    expect((await p.readVersion((await p.listVersions(copy))[0]))!.nodes).toHaveLength(original.nodes.length);
    // It still belongs to its own.
    p.save(a, shop("A", "Agent"));
    expect(await p.kept(a)).toEqual(["ai 0"]);
  });

  it("has an example's own AI change in the history of its copy", async () => {
    const p = await page();
    const { examples, loadExample } = await import("../examples");
    const example = examples.find((e) => !e.localOnly)!.slug;
    const original = await loadExample(example);
    const edited = { ...original, nodes: [...original.nodes, ...shop("Mine").nodes] };
    const id = p.getDiagramIdentity(example);
    p.changedBy("ai", id, original, edited);
    expect(await p.kept(p.copyEditedExample(example, edited, id)!.slug)).toEqual(["ai 0"]);
  });

  it("forgets a restore that was undone before it was saved", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    const id = p.getDiagramIdentity(slug);
    p.save(slug, shop("A", "B"));
    p.changedBy("restore", id, shop("A", "B"), shop("A"));
    // The canvas found nothing to write.
    p.saves.flushed(id, undefined);
    at(1);
    p.save(slug, shop("A", "C"));
    expect(await p.kept(slug)).toEqual(["opened 0"]);
  });

  it("waits for no save after an edit that changed nothing, as one refused by a room", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    p.changedBy("ai", p.getDiagramIdentity(slug), shop("A"), shop("A"));
    p.save(slug, shop("A", "B"));
    expect(await p.kept(slug)).toEqual(["opened 0"]);
  });

  it("has the state from before the first of several AI changes that one save writes", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    const id = p.getDiagramIdentity(slug);
    p.save(slug, shop("A", "B"));
    p.changedBy("ai", id, shop("A", "B", "Mine"), shop("Agent 1"));
    p.changedBy("ai", id, shop("Agent 1"), shop("Agent 2"));
    p.save(slug, shop("Agent 2"));
    expect(await p.labels(slug)).toEqual(["A,B,Mine", "A"]);
    // One that a restore follows: what each replaced.
    at(30);
    p.save(slug, shop("Agent 2", "Mine"));
    p.changedBy("ai", id, shop("Agent 2", "Mine"), shop("Agent 3"));
    p.changedBy("restore", id, shop("Agent 3"), shop("A"));
    // The page can go before either is kept.
    p.save(slug, shop("A"));
    p.win.dispatchEvent(new Event("pagehide"));
    const next = await page();
    expect((await next.labels(slug)).slice(0, 2)).toEqual(["Agent 3", "Agent 2,Mine"]);
  });

  it("keeps what another tab saved as well, when an AI change is what overwrites it", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    p.save(slug, shop("A", "one"));
    await p.settled();
    const other = await page();
    other.save(slug, shop("A", "two"));
    p.win.dispatchEvent(Object.assign(new Event("storage"), { key: `${p.ENTRY_PREFIX}${slug}` }));
    p.changedBy("ai", p.getDiagramIdentity(slug), shop("A", "one"), shop("Agent"));
    p.save(slug, shop("Agent"));
    expect((await p.labels(slug)).slice(0, 2)).toEqual(["A,one", "A,two"]);
  });

  it("keeps nothing of a room where this person may only view, until the copy is theirs", async () => {
    const p = await page();
    const { room } = await import("../collab/room/index");
    const slug = p.createLibraryDiagram(shop("A"));
    const viewing = vi.spyOn(room, "viewing").mockImplementation((s) => s === slug);
    p.save(slug, shop("A", "host 1"));
    at(60);
    p.save(slug, shop("host 2"));
    expect(await p.kept(slug)).toEqual([]);
    viewing.mockReturnValue(false);
    p.save(slug, shop("host 2", "mine"));
    expect(await p.labels(slug)).toEqual(["host 2"]);
  });

  it("keeps what a large deletion takes, and what a restore replaces", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A", "B", "C", "D", "E", "F", "G", "H"));
    p.save(slug, shop("A", "B", "C", "D", "E", "F", "G", "Hh"));
    at(1);
    p.save(slug, shop("A"));
    at(2);
    p.changedBy("restore", p.getDiagramIdentity(slug), shop("A"), shop("A", "B"));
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

describe("Clear everything", () => {
  const failing = (name: string) => () => (idb.denied = name);

  /** One version, then a wipe. Databases can be `listed` or not. */
  async function wipe(break_: () => unknown, listed: boolean) {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    p.save(slug, shop("B"));
    await p.settled();
    expect(idb.rows(DB, "versions")).toHaveLength(1);
    if (!listed) Object.assign(idb, { databases: undefined });
    break_();
    return (await import("./db")).wipeVersions("next");
  }

  it.each([true, false])("empties the history (databases listed: %s)", async (listed) => {
    await wipe(() => {}, listed);
    expect(idb.rows(DB, "versions")).toHaveLength(0);
    expect(idb.rows(DB, "bodies")).toHaveLength(0);
  });

  it.each([true, false])("fails when the history can't be opened or emptied (databases listed: %s)", async (listed) => {
    await expect(wipe(failing("UnknownError"), listed)).rejects.toThrow();
    idb = new FakeIdb(DB);
    vi.stubGlobal("indexedDB", idb);
    // Opened, and then the transaction doesn't commit.
    await expect(wipe(() => (idb.quota = 0), listed)).rejects.toThrow();
    expect(idb.rows(DB, "versions")).toHaveLength(1);
  });

  it("has nothing to do where the browser has no IndexedDB for the page", async () => {
    await expect(wipe(failing("SecurityError"), false)).resolves.toBeUndefined();
  });
});

describe("review comments", () => {
  it("are in no version: one kept by itself, one saved by hand, one from before an AI change", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(talked(shop("Orders")));
    p.save(slug, talked(shop("Orders", "Mail")));
    await p.saveVersion(slug, talked(shop("Orders", "Mail")), "Before the sale");
    p.changedBy("ai", p.getDiagramIdentity(slug), talked(shop("Orders", "Post")), talked(shop("Post")));
    p.save(slug, talked(shop("Post")));
    expect(await p.kept(slug)).toHaveLength(3);
    for (const row of await p.listVersions(slug)) expect(await p.readVersion(row)).not.toHaveProperty("comments");
  });

  it("aren't in what is put aside when the page closes", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(talked(shop("Orders")));
    p.save(slug, talked(shop("Orders", "Mail")));
    p.win.dispatchEvent(new Event("pagehide"));
    const aside = [...local.m].filter(([k]) => k.startsWith("diagrams.version-aside"));
    expect(aside).toHaveLength(1);
    expect(aside[0][1]).toContain("Orders");
    expect(aside[0][1]).not.toMatch(/remark|Mira/);
    const again = await page();
    expect(await again.labels(slug)).toEqual(["Orders"]);
  });

  it("a change of them alone is no reason for a version, and the next change of the diagram still has its own", async () => {
    const p = await page();
    // As a file has it. The canvas saves a boundary's tone too.
    const team = { id: "g", label: "Team", x: 0, y: 0, width: 200, height: 100 };
    const slug = p.createLibraryDiagram({ ...shop("Orders"), groups: [team] });
    at(1);
    p.save(slug, talked({ ...shop("Orders"), groups: [{ ...team, tone: "neutral" }] }, "one"));
    expect(await p.kept(slug)).toEqual([]);
    at(2);
    p.save(slug, talked(shop("Orders", "Mail"), "one"));
    expect(await p.kept(slug)).toEqual(["opened 0"]);
    // A morning of answers, then an edit: what was there before the break.
    for (const minutes of [600, 601, 640]) {
      at(minutes);
      p.save(slug, talked(shop("Orders", "Mail"), `at ${minutes}`));
    }
    expect(await p.kept(slug)).toHaveLength(1);
    at(641);
    p.save(slug, talked(shop("Orders", "Stock")));
    expect(await p.kept(slug)).toEqual(["break 2", "opened 0"]);
    expect(await p.labels(slug)).toEqual(["Orders,Mail", "Orders"]);
  });

  it("a break ends an AI run, also when a comment comes first", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("Orders"));
    const id = p.getDiagramIdentity(slug);
    at(1);
    p.save(slug, shop("Orders", "Mail"));
    at(2);
    p.changedBy("ai", id, shop("Orders", "Mail"), shop("One"));
    p.save(slug, shop("One"));
    at(602);
    p.save(slug, talked(shop("One")));
    at(603);
    p.changedBy("ai", id, talked(shop("One")), talked(shop("Two")));
    p.save(slug, talked(shop("Two")));
    expect(await p.labels(slug)).toEqual(["One", "Orders,Mail", "Orders"]);
  });

  it("what was due is still due after a reload: a break, and the diagram as it was opened", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("Orders"));
    at(1);
    p.save(slug, shop("Orders", "Mail"));
    at(2);
    p.save(slug, shop("Orders", "Post"));
    at(14);
    p.save(slug, talked(shop("Orders", "Post")));
    const opened = p.createLibraryDiagram(shop("Stock"));
    at(15);
    p.save(opened, talked(shop("Stock")));
    await p.settled();
    const again = await page();
    again.save(slug, talked(shop("Orders", "Bills")));
    at(16);
    again.save(opened, talked(shop("Stock", "Shelf")));
    expect(await again.kept(slug)).toEqual(["break 2", "opened 0"]);
    expect(await again.labels(slug)).toEqual(["Orders,Post", "Orders"]);
    expect(await again.kept(opened)).toEqual(["opened 14"]);
    // And then it's done with.
    expect([...local.m.keys()].filter((k) => k.includes("owed"))).toEqual([]);
  });

  it("nothing about what was due stays of a diagram that is deleted or made private", async () => {
    const p = await page();
    const [gone, secret] = [p.createLibraryDiagram(shop("A")), p.createLibraryDiagram(shop("B"))];
    for (const [slug, label] of [
      [gone, "A"],
      [secret, "B"],
    ])
      p.save(slug, talked(shop(label)));
    const owed = () => [...local.m.keys()].filter((k) => k.includes("owed"));
    expect(owed()).toHaveLength(2);
    p.deleteLibraryDiagram(gone);
    p.setDiagramPrivate(secret, true);
    await p.settled();
    expect(owed()).toEqual([]);
    p.save(secret, talked(shop("B"), "again"));
    expect(owed()).toEqual([]);
  });

  it("an answer between two changes of an AI run doesn't end the run", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("Orders"));
    const id = p.getDiagramIdentity(slug);
    p.save(slug, shop("Orders", "Mail"));
    at(2);
    p.changedBy("ai", id, shop("Orders", "Mail"), shop("One"));
    p.save(slug, shop("One"));
    p.save(slug, talked(shop("One")));
    p.changedBy("ai", id, talked(shop("One")), talked(shop("Two")));
    p.save(slug, talked(shop("Two")));
    expect(await p.kept(slug)).toEqual(["ai 2", "opened 0"]);
  });
});

describe("what's in a version", () => {
  it("has the diagram only: no review comments, no private mark, not what is collapsed", async () => {
    const p = await page();
    const { bare } = await import("./store");
    const d = {
      ...shop("A"),
      groups: [{ id: "g", label: "Team", x: 0, y: 0, width: 10, height: 10, collapsed: true }],
      comments: remark(),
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

  /** A diagram with one version, from an earlier visit; and this visit, which hasn't loaded the recorder. */
  async function later() {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    p.save(slug, shop("B"));
    await p.settled();
    return { slug, now: await fresh() };
  }
  const left = () => idb.rows(DB, "versions").length + idb.rows(DB, "bodies").length;

  it("deletes them in a page that has changed nothing yet", async () => {
    for (const how of ["private", "deleted"] as const) {
      const { slug, now } = await later();
      expect(left()).toBe(2);
      if (how === "private") now.setDiagramPrivate(slug, true);
      else now.deleteLibraryDiagram(slug);
      await vi.waitFor(() => expect(left()).toBe(0), 10_000);
      await vi.waitFor(() => expect(local.getItem(now.forgetting.MARK)).toBeNull());
      if (how === "private") await vi.waitFor(() => expect(said.private).toHaveBeenCalledWith(1));
      expect(said.toast).not.toHaveBeenCalled();
    }
  });

  it("says when the recorder can't be downloaded, and the next visit finishes it without a word", async () => {
    const { slug, now } = await later();
    vi.doMock("./recorder", () => {
      throw new Error("offline");
    });
    try {
      now.setDiagramPrivate(slug, true);
      await vi.waitFor(() => expect(said.toast).toHaveBeenCalledTimes(1), 10_000);
      expect(said.toast.mock.calls[0][0]).toContain("couldn't be deleted yet");
      expect(left()).toBe(2);
    } finally {
      vi.doUnmock("./recorder");
    }
    const next = await fresh();
    const wait = vi.spyOn(globalThis, "setTimeout").mockReturnValueOnce(0 as never);
    next.forgetting.finish();
    const inTime = wait.mock.calls[0][0] as () => void;
    wait.mockRestore();
    inTime();
    await vi.waitFor(() => expect(left()).toBe(0), 10_000);
    await vi.waitFor(() => expect(local.getItem(next.forgetting.MARK)).toBeNull());
    expect(said.private).not.toHaveBeenCalled();
    expect(said.toast).toHaveBeenCalledTimes(1);
  });

  it("says when the browser fails to delete them, and tries again", async () => {
    const { slug, now } = await later();
    idb.denied = "UnknownError";
    now.deleteLibraryDiagram(slug);
    await vi.waitFor(() => expect(said.toast).toHaveBeenCalledTimes(1), 10_000);
    idb.denied = false;
    expect(local.getItem(now.forgetting.MARK)).not.toBeNull();
    await (await page()).settled();
    expect(left()).toBe(0);
  });

  it("downloads nothing at the start when nothing is left to delete", async () => {
    const now = await fresh();
    const wait = vi.spyOn(globalThis, "setTimeout");
    now.forgetting.finish();
    expect(wait).not.toHaveBeenCalled();
    wait.mockRestore();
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

  it("deletes nothing to make room for a version that isn't kept after all", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop("A"));
    for (let n = 0; n < 6; n++) await p.keep({ slug, cause: "ai", at: START, content: shop(`v${n}`) });
    const offer = { slug, cause: "ai" as const, at: START, content: shop("the same in both tabs") };
    // Another tab keeps the same state after this one ran out of room, and before it tries again.
    await p.keep(offer);
    const theirs = idb.rows(DB, "versions").at(-1)!;
    await p.takeVersions((r: VersionRow) => r.id === theirs.id);
    idb.quota = idb.used(DB) + 10;
    const open = idb.open;
    let opened = 0;
    idb.open = (name) => {
      if (++opened === 2)
        idb.dbs
          .get(DB)!
          .stores.get("versions")!
          .rows.set(theirs.id as number, theirs);
      return open(name);
    };
    expect(await p.keep(offer)).toBe("same");
    expect(opened).toBe(2);
    expect(idb.rows(DB, "versions")).toHaveLength(7);
    expect(idb.rows(DB, "bodies")).toHaveLength(6);
  });

  it("tells an empty diagram from one that may not be kept", async () => {
    const p = await page();
    const slug = p.createLibraryDiagram(shop());
    expect(await p.saveVersion(slug, shop(), "")).toBe("empty");
    p.deleteLibraryDiagram(slug);
    expect(await p.saveVersion(slug, shop("A"), "")).toBe("refused");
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
