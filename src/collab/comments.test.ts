import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as Y from "yjs";
import type { CommentThread, DiagramFile } from "../model/types";
import { commandsFromDiff } from "./commands";
import { parseNative, serializeNative } from "../interop/native";
import { COMMENT_LIMITS, ROOM_COMMENT_LIMITS } from "../model/comments";
import { deleteMessage, reply as writeReply, setResolved } from "../comments/threads";
import { FakeClock } from "./clock";
import { projectComments } from "./comments";
import { CollabDoc, REMOTE } from "./doc";
import { seededRandom } from "./random";
import { metaOf } from "./schema";
import { newIdentity } from "./signing";
import { openClient, roomFor } from "./transport/conformance";
import { MemoryNetwork } from "./transport/memory";

const T = (s: number) => new Date(Date.UTC(2026, 0, 5, 9, 0, s)).toISOString();
const say = (id: string, s: number, text = id) => ({ id, by: "Ana", time: T(s), text });
const shop = (comments?: CommentThread[]): DiagramFile => ({
  format: "diagrams/v1",
  title: "Shop",
  nodes: [{ id: "orders", stencil: "service.node", label: "Orders", x: 0, y: 0 }],
  edges: [],
  ...(comments ? { comments } : {}),
});
const first = (): CommentThread => ({ id: "t1", target: "orders", messages: [say("m1", 1)] });

const now = (doc: CollabDoc) => {
  const p = doc.project();
  if (p.status !== "ok") throw new Error(p.error);
  return p.diagram;
};
const edit = (doc: CollabDoc, change: (c: CommentThread[]) => CommentThread[] | undefined) => {
  const before = now(doc);
  const comments = change(structuredClone(before.comments ?? []));
  const { comments: _old, ...rest } = before;
  doc.apply(commandsFromDiff(before, comments ? { ...rest, comments } : rest));
};
const sync = (...docs: CollabDoc[]) => {
  for (const a of docs) for (const b of docs) if (a !== b) b.applyRemote(a.encodeDiff(b.stateVector()));
};
const pair = (d = shop([first()])) => {
  const a = new CollabDoc();
  const b = new CollabDoc();
  a.hydrate(d);
  sync(a, b);
  return [a, b] as const;
};
const reply = (m: ReturnType<typeof say>) => (all: CommentThread[]) => {
  all[0].messages.push(m);
  return all;
};

describe("comments in a room", () => {
  it("arrive as they were, and a diagram without any has no trace of them", () => {
    const [, b] = pair();
    expect(now(b).comments).toEqual([first()]);
    const [, plain] = pair(shop());
    expect(now(plain)).toEqual(shop());
  });

  it("two people answering, editing and resolving at once lose nothing", () => {
    const [a, b] = pair();
    edit(a, reply(say("a2", 2)));
    edit(b, reply(say("b2", 2)));
    edit(a, (all) => [{ ...all[0], status: { resolved: true, by: "Ana", time: T(3) } }]);
    edit(b, (all) => {
      all[0].messages[0] = { ...all[0].messages[0], text: "changed", edited: T(4) };
      return [...all, { id: "t2", x: 5, y: 6, messages: [say("n1", 5)] }];
    });
    sync(a, b);
    expect(now(a)).toEqual(now(b));
    expect(now(a).comments).toEqual([
      {
        id: "t1",
        target: "orders",
        status: { resolved: true, by: "Ana", time: T(3) },
        messages: [{ ...say("m1", 1, "changed"), edited: T(4) }, say("a2", 2), say("b2", 2)],
      },
      { id: "t2", x: 5, y: 6, messages: [say("n1", 5)] },
    ]);
  });

  it("Undo is about the diagram: it passes over comments, and leaves them alone", () => {
    const [a, b] = pair();
    const d = now(a);
    a.apply(commandsFromDiff(d, { ...d, title: "Renamed" }));
    edit(a, reply(say("a2", 2)));
    edit(b, reply(say("b2", 2)));
    sync(a, b);
    a.undo();
    sync(a, b);
    expect(now(b).title).toBe("Shop");
    expect(now(b).comments![0].messages.map((m) => m.id)).toEqual(["m1", "a2", "b2"]);
    expect(a.canUndo()).toBe(false);
  });

  it("an answer to a thread someone else deletes at that moment stays readable", () => {
    const [a, b] = pair();
    edit(a, (all) => [{ ...all[0], messages: [{ id: "m1", time: T(1), deleted: T(3) }] }]);
    edit(b, reply(say("b2", 2)));
    sync(a, b);
    expect(now(a)).toEqual(now(b));
    expect(now(a).comments![0].messages).toEqual([{ id: "m1", time: T(1), deleted: T(3) }, say("b2", 2)]);
  });

  it("an answer to a thread someone else empties at that moment stays on its component, or its place", () => {
    const placed = { id: "t2", x: 5, y: 6, messages: [say("p1", 5)] };
    const [a, b] = pair(shop([{ ...first(), targetName: "Orders" }, placed]));
    edit(a, (all) => all.map((t, i) => deleteMessage([t], t.id, i ? "p1" : "m1")[0]));
    edit(b, (all) => all.map((t) => ({ ...t, messages: [...t.messages, say(`${t.id}-b`, 8)] })));
    // Nothing of it is in the diagram while there's nothing to read, so in no file.
    for (const t of now(a).comments!) expect(Object.keys(t)).toEqual(["id", "messages"]);
    sync(a, b);
    expect(now(a)).toEqual(now(b));
    expect(now(a).comments).toMatchObject([{ target: "orders" }, { x: 5, y: 6 }]);
    expect(now(a).comments!.map((t) => t.messages.at(-1)!.text)).toEqual(["t1-b", "t2-b"]);
    expect(now(a).comments![0]).not.toHaveProperty("targetName");
    // And there's nothing to tidy: somebody can read it.
    expect([a.tidyComments(), b.tidyComments()]).toEqual([false, false]);
  });

  it("removing all comments leaves nothing behind", () => {
    const [a, b] = pair();
    edit(a, () => undefined);
    sync(a, b);
    expect(now(b)).toEqual(shop());
    expect([...metaOf(b.ydoc).keys()].filter((k) => k.startsWith("@"))).toEqual([]);
  });

  it("works in a room started by a version that knows no comments", () => {
    const [a, b] = pair(shop());
    // Such a version shares the field whole, unread.
    a.ydoc.transact(() => metaOf(a.ydoc).set("comments", [first(), "junk", { id: "t9", messages: [say("x1", 9)] }]));
    sync(a, b);
    expect(now(b).comments!.map((t) => t.id)).toEqual(["t1", "t9"]);
    edit(b, (all) => {
      all[0].messages.push(say("b2", 2));
      return all.slice(0, 1);
    });
    edit(a, reply(say("a2", 2)));
    sync(a, b);
    expect(now(a)).toEqual(now(b));
    expect(now(a).comments).toEqual([{ ...first(), messages: [say("m1", 1), say("a2", 2), say("b2", 2)] }]);
  });

  it("a hostile value never breaks the diagram", () => {
    const [a, b] = pair();
    a.ydoc.transact(() => {
      const meta = metaOf(a.ydoc);
      meta.set("@c:t2", "text");
      meta.set("@c:", {});
      meta.set("@cm:t1", { text: "no id" });
      meta.set("@cm:nowhere:m", say("m", 1));
      meta.set("@cm:t1:m7", { time: 5, text: { a: 1 } });
      meta.set("@cs:t1", [1]);
      meta.set("@c:__proto__", { target: "orders" });
    });
    sync(a, b);
    // A message that belongs to nothing is seen, so it can be deleted.
    expect(now(b).comments).toEqual([{ id: "nowhere", messages: [say("m", 1)] }, first()]);
    expect(now(a)).toEqual(now(b));
  });

  it("a key made to look like another changes nothing", () => {
    const [a, b] = pair();
    a.ydoc.transact(() => {
      const meta = metaOf(a.ydoc);
      meta.set("@c:t1:junk", { target: "other" });
      meta.set("@cs:t1:x", { resolved: true, time: T(9) });
      meta.set("@cx:t1:m2", say("m2", 2));
      meta.set("@cm:t1:m1:extra", say("m1", 1, "forged"));
      meta.set("@c:t1", {
        target: "orders",
        id: "t9",
        status: { resolved: true, time: T(9) },
        messages: [say("m3", 3)],
      });
      meta.set("@cm:t1:m1", { ...say("m9", 1, "m1") });
    });
    sync(a, b);
    expect(now(b).comments).toEqual([first()]);
  });

  it("a flood is refused whole: nobody's comments make way for it, and it isn't even read", () => {
    const [a, b] = pair();
    const before = now(b);
    a.ydoc.transact(() => {
      for (let i = 0; i <= ROOM_COMMENT_LIMITS.threads; i++) {
        metaOf(a.ydoc).set(`@c:0${i}`, {});
        metaOf(a.ydoc).set(`@cm:0${i}:0`, say("0", 0));
      }
    });
    sync(a, b);
    expect(b.project()).toMatchObject({ status: "invalid", diagram: before });
    expect(b.recoveryExport().comments).toEqual([first()]);
    // The way out: whoever clears it brings the room back.
    b.ydoc.transact(() => {
      for (const k of metaOf(b.ydoc).keys()) if (/^@cm?:0/.test(k)) metaOf(b.ydoc).delete(k);
    });
    expect(now(b).comments).toEqual([first()]);
    let read = 0;
    const meta = {
      has: () => false,
      keys: () => Array.from({ length: 200_000 }, (_, i) => `@c:${i}`),
      get: () => read++,
    };
    expect(projectComments(meta as never, (v) => v)).toEqual({ tooMany: true });
    expect(read).toBe(0);
  });

  it("wait only for messages somebody could have read, however a peer writes that down", () => {
    const left = (seen: unknown, on: Record<string, object> = {}) => {
      const meta = new Y.Doc().getMap<unknown>("meta");
      meta.set("@c:t1", { target: "orders" });
      meta.set("@cs:t1", { resolved: true, by: "Ana", time: T(3), "@seen": seen });
      meta.set("@cm:t1:m1", { time: T(1), deleted: T(2) });
      for (const [key, value] of Object.entries(on)) meta.set(key, value);
      return projectComments(meta, (v) => v).leftovers?.unset;
    };
    expect(left(["m1", "m2"])).toBeUndefined();
    expect(left(["m1"])).toEqual(["@cs:t1"]);
    // What can't be a message, and more than anybody writes.
    expect(left([null, 5, {}, "", "__proto__", "a b", "m1"])).toEqual(["@cs:t1"]);
    expect(left([...Array(50).fill("m1"), "m2"])).toEqual(["@cs:t1"]);
    expect(left("m2")).toEqual(["@cs:t1"]);
    // Only a status and a deletion say it.
    expect(left([], { "@c:t1": { target: "orders", "@seen": ["m2"] } })).toEqual(["@cs:t1"]);
    expect(left([], { "@cm:t1:m1": { time: T(1), deleted: T(2), "@seen": ["m2"] } })).toBeUndefined();
  });

  it("two people adding the last allowed comment at once don't stop the room", () => {
    const full = Array.from({ length: COMMENT_LIMITS.threads - 1 }, (_, i) => ({
      id: `t${i}`,
      messages: [say("m", 1)],
    }));
    const [a, b] = pair(shop(full.sort((x, y) => (x.id < y.id ? -1 : 1))));
    edit(a, (all) => [...all, { id: "from-a", messages: [say("m", 2)] }]);
    edit(b, (all) => [...all, { id: "from-b", messages: [say("m", 3)] }]);
    sync(a, b);
    expect(now(a)).toEqual(now(b));
    expect(now(a).comments).toHaveLength(COMMENT_LIMITS.threads + 1);
    // The file made of it holds as many as a file may, and says nothing about the rest being wrong.
    const file = parseNative(serializeNative(now(a)));
    if (!file.ok) throw new Error(file.error);
    expect(file.warnings).toEqual([]);
    expect(file.diagram.comments).toHaveLength(COMMENT_LIMITS.threads);
  });

  it("typing a title reads no comment again", () => {
    const [a] = pair();
    const { comments } = now(a);
    const d = now(a);
    a.apply(commandsFromDiff(d, { ...d, title: "Shop 2" }));
    expect(now(a).title).toBe("Shop 2");
    expect(now(a).comments).toBe(comments);
  });
});

describe("what a room keeps of a deleted comment", () => {
  const WORDS = "SECRET-WORDS";
  const NAME = "Rosalind";
  const secret = (): CommentThread => ({
    id: "s1",
    target: "orders",
    targetName: "TARGET-NAME",
    status: { resolved: true, by: NAME, time: T(4) },
    messages: [{ id: "x1", by: NAME, time: T(3), text: WORDS }],
  });
  const traces = (doc: CollabDoc) => {
    const bytes = new TextDecoder("latin1").decode(doc.encodeDiff());
    return [WORDS, NAME, "TARGET-NAME", "EARLIER"].filter((w) => bytes.includes(w));
  };
  const gone = (all: CommentThread[]) =>
    all.map((t) => (t.id === "s1" ? { id: "s1", messages: [{ id: "x1", time: T(3), deleted: T(9) }] } : t));
  const ways: [string, (all: CommentThread[]) => CommentThread[] | undefined][] = [
    ["deleting the message", gone],
    ["Remove all comments", () => undefined],
  ];

  it.each(ways)("nothing after %s, on either side, for a later joiner and after Undo", (_way, remove) => {
    const [a, b] = pair();
    edit(a, (all) => [...all, { ...secret(), messages: [{ ...secret().messages[0], text: "EARLIER" }] }]);
    edit(a, (all) => [all[0], secret()]);
    sync(a, b);
    expect(traces(b)).toEqual([WORDS, NAME, "TARGET-NAME"]);
    const d = now(a);
    a.apply(commandsFromDiff(d, { ...d, title: "Later" }));
    edit(a, remove);
    sync(a, b);
    const c = new CollabDoc();
    c.applyRemote(b.encodeDiff());
    a.undo();
    a.redo();
    a.undo();
    sync(a, b);
    for (const doc of [a, b, c]) expect(traces(doc)).toEqual([]);
    expect(now(b).title).toBe("Shop");
  });

  it.each(ways)("nothing after %s by somebody else, of the writer's own copy", (_way, remove) => {
    const [a, b] = pair();
    edit(a, (all) => [...all, secret()]);
    edit(a, (all) => all.map((t) => ({ ...t, messages: t.messages.map((m) => ({ ...m, text: `${m.text}!` })) })));
    sync(a, b);
    edit(b, remove);
    sync(a, b);
    a.undo();
    for (const doc of [a, b]) expect(traces(doc)).toEqual([]);
  });

  it("nothing in a room started by a version that knows no comments", () => {
    const [a, b] = pair(shop());
    a.ydoc.transact(() => metaOf(a.ydoc).set("comments", [first(), secret()]));
    sync(a, b);
    edit(b, gone);
    sync(a, b);
    for (const doc of [a, b]) expect(traces(doc)).toEqual([]);
    expect(now(a).comments).toEqual([first(), { id: "s1", messages: [{ id: "x1", time: T(3), deleted: T(9) }] }]);
    edit(a, () => undefined);
    sync(a, b);
    expect(now(b)).toEqual(shop());
  });

  const kept = (doc: CollabDoc) => [...metaOf(doc.ydoc)].filter(([k, v]) => k.startsWith("@c") && v !== null);
  const resolved = (all: CommentThread[]) => setResolved(all, "s1", true, "RESOLVER");
  const open = () => ({ ...secret(), status: undefined, messages: [secret().messages[0]] });
  const names = (doc: CollabDoc) =>
    ["RESOLVER", NAME, "TARGET-NAME", WORDS].filter((w) =>
      new TextDecoder("latin1").decode(doc.encodeDiff()).includes(w),
    );

  describe.each([
    ["", (a: CollabDoc) => a.hydrate(shop([open()]))],
    [
      " in a room started by a version that knows no comments",
      (a: CollabDoc) => {
        a.hydrate(shop());
        a.ydoc.transact(() => metaOf(a.ydoc).set("comments", [open()]));
      },
    ],
  ])("two people at the same moment%s", (_where, start) => {
    const both = () => {
      const [a, b] = [new CollabDoc(), new CollabDoc()];
      start(a);
      sync(a, b);
      return [a, b] as const;
    };
    const clean = (...docs: CollabDoc[]) => {
      for (const doc of docs) expect(names(doc)).toEqual([]);
      expect(kept(docs[0]).sort()).toEqual(kept(docs[1]).sort());
      expect(now(docs[0])).toEqual(now(docs[1]));
      for (const doc of docs) expect(doc.tidyComments()).toBe(false);
    };

    it("resolving and deleting leaves no name, whoever tidies up", () => {
      const [a, b] = both();
      edit(a, resolved);
      edit(b, gone);
      sync(a, b);
      const before = now(a);
      // Both at once.
      expect([a.tidyComments(), b.tidyComments()]).toEqual([true, true]);
      sync(a, b);
      clean(a, b);
      expect(now(a)).toEqual(before);
      expect([a.canUndo(), b.canUndo()]).toEqual([false, false]);
    });

    it("only one of them tidying up is enough", () => {
      const [a, b] = both();
      edit(a, resolved);
      edit(b, gone);
      sync(a, b);
      b.tidyComments();
      sync(a, b);
      clean(a, b);
    });

    it("each deleting one of the last two messages leaves neither the component's name nor who resolved it", () => {
      const [a, b] = both();
      edit(a, (all) => {
        all[0].messages.push({ id: "x2", by: NAME, time: T(5), text: "two" });
        return resolved(all);
      });
      sync(a, b);
      edit(a, (all) => deleteMessage(all, "s1", "x1"));
      edit(b, (all) => deleteMessage(all, "s1", "x2"));
      sync(a, b);
      expect(names(a)).not.toEqual([]);
      expect([a.tidyComments(), b.tidyComments()]).toEqual([true, true]);
      sync(a, b);
      clean(a, b);
    });

    it("removing all comments and resolving leaves nothing at all", () => {
      const [a, b] = both();
      edit(a, resolved);
      edit(b, () => undefined);
      sync(a, b);
      a.tidyComments();
      sync(a, b);
      clean(a, b);
      expect(kept(a)).toEqual([]);
    });
  });

  it("tidying up takes nothing from a thread with something in it this version can't read", () => {
    const [a, b] = pair();
    a.ydoc.transact(() => {
      const meta = metaOf(a.ydoc);
      meta.set("@c:n1", { target: "orders", targetName: "Orders" });
      meta.set("@cs:n1", { resolved: true, by: "Ana", time: T(3) });
      meta.set("@cm:n1:m1", { time: T(2), drawing: [1, 2] });
      meta.set("@cm:n1:m2", { time: T(2), deleted: T(3) });
      meta.set("@c", { target: "orders" });
      meta.set("@cs", { resolved: true, by: "Ana", time: T(3) });
    });
    sync(a, b);
    expect([a.tidyComments(), b.tidyComments()]).toEqual([false, false]);
    expect(now(b).comments!.map((t) => t.id)).toEqual(["t1", "n1"]);
  });

  it("the words come back when the person who deleted them says so", () => {
    const [a, b] = pair();
    edit(a, (all) => [...all, secret()]);
    edit(a, gone);
    edit(a, (all) => all.map((t) => (t.id === "s1" ? secret() : t)));
    sync(a, b);
    expect(now(b).comments![1]).toEqual(secret());
  });
});

describe("who tidies up", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A host and a guest who may only view, with a name left in a thread nobody can read anything in. */
  async function room() {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: crypto.subtle });
    const [net, clock, host] = [new MemoryNetwork(), new FakeClock(), await newIdentity()];
    const link = { ...roomFor(78), hostKey: host.key };
    const a = await openClient("a", net.connect(), link, clock, 1, {
      initial: shop([{ id: "t1", messages: [{ id: "m1", time: T(1), deleted: T(2) }] }]),
      signed: { identity: host },
    });
    const settle = (...all: (typeof a)[]) =>
      net.settle(async () => void (await Promise.all(all.map((x) => x.session.idle()))));
    expect(await a.session.appendRoster("policy", { viewOnly: true })).toBe(true);
    const b = await openClient("b", net.connect(), link, clock, 2, { signed: { identity: await newIdentity() } });
    await settle(a, b);
    onTestFinished(async () => void (await Promise.all([a.session.leave(), b.session.leave()])));
    expect([a.session.canEdit, b.session.canEdit]).toEqual([true, false]);
    const leave = async () => {
      a.session.doc.apply([{ op: "meta", set: { "@cs:t1": { resolved: true, by: "RESOLVER", time: T(3) } } }]);
      await settle(a, b);
    };
    const has = (c: typeof a) => metaOf(c.session.doc.ydoc).has("@cs:t1");
    return { a, b, leave, has };
  }

  it("somebody who may edit", async () => {
    const { a, b, leave, has } = await room();
    await leave();
    expect([has(a), has(b)]).toEqual([false, false]);
  });

  it("never somebody who may only view", async () => {
    const { a, b, leave, has } = await room();
    vi.spyOn(a.session.doc, "tidyComments").mockReturnValue(false);
    await leave();
    expect([has(a), has(b)]).toEqual([true, true]);
    expect(b.session.doc.stateVector()).toEqual(a.session.doc.stateVector());
  });
});

describe("a conversation that hasn't arrived whole", () => {
  const RESOLVED = { resolved: true, by: "Ana", time: T(3) };

  /** Four editors. B starts a thread and A resolves it, while what B sends is late for D and E. */
  async function late() {
    const [net, clock, link] = [new MemoryNetwork(), new FakeClock(), roomFor(79)];
    const ends = ["a", "b", "d", "e"].map(() => net.connect());
    const open = (i: number, initial?: DiagramFile) =>
      openClient("abde"[i], ends[i], link, clock, i + 1, initial ? { initial } : {});
    const all = [await open(0, shop())];
    const settle = () => net.settle(async () => void (await Promise.all(all.map((x) => x.session.idle()))));
    for (const i of [1, 2, 3]) {
      all.push(await open(i));
      await settle();
    }
    onTestFinished(async () => void (await Promise.all(all.map((x) => x.session.leave()))));
    const [a, b, d, e] = all;
    const [ofA, ofB, ofD, ofE] = ends.map((x) => x.self);
    const arrive = net.delay((r) => r.from === ofB && [ofD, ofE].includes(r.to));
    edit(b.session.doc, () => [{ ...first(), targetName: "Orders" }]);
    await settle();
    edit(a.session.doc, (c) => [{ ...c[0], status: RESOLVED }]);
    await settle();
    const status = (x: (typeof all)[number]) => now(x.session.doc).comments?.[0].status;
    const seen = (x: (typeof all)[number]) => metaOf(x.session.doc.ydoc).has("@cm:t1:m1");
    expect([seen(a), seen(b), seen(d), seen(e)]).toEqual([true, true, false, false]);
    expect(metaOf(d.session.doc.ydoc).has("@cs:t1")).toBe(true);
    return { net, all, settle, arrive, status, split: () => net.partition([[ofA, ofB], [ofD, ofE]]) }; // prettier-ignore
  }

  it("keeps who resolved it when its start is late for some", async () => {
    const { all, settle, arrive, status } = await late();
    arrive();
    await settle();
    expect(all.map(status)).toEqual(all.map(() => RESOLVED));
  });

  it("keeps it when those without the start are cut off, and are all there is for a while", async () => {
    const { net, all, settle, arrive, status, split } = await late();
    split();
    arrive();
    const [, , d, e] = all;
    const plain = now(d.session.doc);
    d.session.doc.apply(commandsFromDiff(plain, { ...plain, title: "Meanwhile" }));
    await settle();
    expect(now(e.session.doc).title).toBe("Meanwhile");
    expect([d.session.roomStatus, e.session.roomStatus]).toEqual(["synced", "synced"]);
    net.heal();
    await settle();
    expect(all.map(status)).toEqual(all.map(() => RESOLVED));
    expect(now(d.session.doc).comments![0].targetName).toBe("Orders");
  });

  it("an answer that is late keeps its conversation's name and who resolved it", () => {
    // A has both messages, resolves and deletes the first. D has heard of A, not yet of B's answer.
    const [a, b] = pair(shop([{ ...first(), targetName: "Orders" }]));
    const d = new CollabDoc();
    sync(a, d);
    edit(b, reply(say("b2", 2)));
    const before = d.stateVector();
    const answered = b.encodeDiff(before);
    a.applyRemote(answered);
    const fromA: Uint8Array[] = [];
    a.ydoc.on("update", (u: Uint8Array) => fromA.push(u));
    edit(a, (all) => deleteMessage(setResolved(all, "t1", true, "Ana"), "t1", "m1"));
    for (const u of fromA) d.applyRemote(u);
    expect(now(d).comments![0].messages).toEqual([expect.objectContaining({ id: "m1", deleted: expect.any(String) })]);
    expect(d.tidyComments()).toBe(false);
    d.applyRemote(answered);
    sync(a, b, d);
    expect(now(d)).toEqual(now(a));
    expect(now(d).comments![0]).toMatchObject({ targetName: "Orders", status: { by: "Ana" } });
    // What A knew then is only for the room.
    expect(JSON.stringify(now(d))).not.toContain("@");
  });

  it("nothing is tidied up while something waits for what came before it", () => {
    const [a, b] = pair();
    const updates: Uint8Array[] = [];
    b.ydoc.on("update", (u: Uint8Array) => updates.push(u));
    const d = now(b);
    b.apply(commandsFromDiff(d, { ...d, title: "One" }));
    b.apply(commandsFromDiff({ ...d, title: "One" }, { ...d, title: "Two" }));
    a.ydoc.transact(() => metaOf(a.ydoc).set("@cs:t1", RESOLVED));
    a.ydoc.transact(() => metaOf(a.ydoc).set("@cm:t1:m1", { time: T(1), deleted: T(2) }));
    a.applyRemote(updates[1]);
    expect(a.tidyComments()).toBe(false);
    a.applyRemote(updates[0]);
    expect(a.tidyComments()).toBe(true);
  });

  it.each([false, null, 0, { by: "x" }])("a newer version's `deleted: %j` isn't a deletion", (deleted) => {
    const [a, b] = pair(shop([{ ...first(), targetName: "Orders" }]));
    a.ydoc.transact(() => {
      metaOf(a.ydoc).set("@cm:t1:m1", { time: T(1), deleted, drawing: [1] });
      metaOf(a.ydoc).set("@cs:t1", RESOLVED);
    });
    sync(a, b);
    expect([a.tidyComments(), b.tidyComments()]).toEqual([false, false]);
    expect(metaOf(a.ydoc).get("@c:t1")).toMatchObject({ targetName: "Orders" });
  });

  it("an older host's list of a conversation deleted long ago loses its names too, once", () => {
    const [a, b] = pair(shop());
    const old = { ...first(), targetName: "TARGET-NAME", status: { ...RESOLVED, by: "RESOLVER" } };
    const open = { id: "t2", target: "orders", messages: [say("n1", 5)] };
    a.ydoc.transact(() =>
      metaOf(a.ydoc).set("comments", [{ ...old, messages: [{ id: "m1", time: T(1), deleted: T(2) }] }, open]),
    );
    sync(a, b);
    const before = now(b);
    expect([a.tidyComments(), b.tidyComments()]).toEqual([true, true]);
    sync(a, b);
    for (const doc of [a, b]) {
      expect(new TextDecoder("latin1").decode(doc.encodeDiff())).not.toMatch(/TARGET-NAME|RESOLVER/);
      expect(doc.tidyComments()).toBe(false);
      expect(now(doc)).toEqual(before);
    }
  });
});

describe("rooms at random", () => {
  /**
   * Two to four people start conversations, answer, resolve, delete and remove all, while updates arrive in any order,
   * one author's much later than the others' for some, and part of the room is cut off. Whoever has the same document as
   * somebody else tidies up, whatever the rest of the room has.
   */
  function run(seed: number) {
    const rnd = seededRandom(seed);
    const pick = <X>(list: readonly X[]) => list[Math.floor(rnd() * list.length)];
    const docs = Array.from({ length: 2 + (seed % 3) }, (_, i) => new CollabDoc({ clientId: i + 1 }));
    docs[0].hydrate(shop());
    for (const doc of docs.slice(1)) doc.applyRemote(docs[0].encodeDiff());
    const inbox: { to: number; from: number; update: Uint8Array }[] = [];
    let quiet = false;
    docs.forEach((doc, from) =>
      doc.ydoc.on("update", (update: Uint8Array, origin: unknown) => {
        if (quiet || origin === REMOTE) return;
        docs.forEach((_, to) => to !== from && inbox.push({ to, from, update }));
      }),
    );
    /** What its author could read when they resolved a thread or deleted from it, by the value they wrote. */
    const read = new Map<string, string[]>();
    let made = 0;
    let time = 10;
    const alive = (doc: CollabDoc) =>
      (now(doc).comments ?? []).filter((t) => t.messages.some((m) => !m.deleted)) as CommentThread[];
    const step = (doc: CollabDoc) => {
      const n = made++;
      const at = Date.UTC(2026, 0, 5, 9, 0, time++);
      const threads = alive(doc);
      const t = pick(threads);
      const what = rnd();
      if (!t || what < 0.3)
        return edit(doc, (all) => [...all, { id: `t${n}`, target: "orders", targetName: `NAME-t${n}-`, messages: [say(`m${n}`, time)] }]); // prettier-ignore
      const live = t.messages.filter((m) => !m.deleted).map((m) => m.id);
      if (what < 0.5) edit(doc, (all) => writeReply(all, t.id, "x", `BY-${t.id}-`, at).comments);
      else if (what < 0.75) {
        read.set(`@cs:${t.id}:${new Date(at).toISOString()}`, live);
        edit(doc, (all) => setResolved(all, t.id, true, `BY-${t.id}-`, at));
      } else if (what < 0.97) {
        const m = pick(live);
        read.set(`@cm:${t.id}:${m}:${new Date(at).toISOString()}`, live.filter((id) => id !== m)); // prettier-ignore
        edit(doc, (all) => deleteMessage(all, t.id, m, at));
      } else edit(doc, () => undefined);
    };
    const tidied = { times: 0 };
    const tidy = (doc: CollabDoc) => {
      const meta = metaOf(doc.ydoc);
      const before = new Map(meta);
      if (!doc.tidyComments()) return;
      tidied.times++;
      for (const [key, value] of before) {
        if (meta.get(key) === value) continue;
        const id = key.split(":")[1];
        // Everybody whose step is in here had read nothing that isn't.
        for (const [k, v] of before as Map<string, { time: string; deleted?: string }>) {
          if (k !== `@cs:${id}` && !k.startsWith(`@cm:${id}:`)) continue;
          const known = read.get(`${k}:${v.deleted ?? v.time}`) ?? [];
          for (const m of known) expect(meta._map.has(`@cm:${id}:${m}`), `${key}, without ${m}`).toBe(true);
        }
      }
    };
    const same = (x: CollabDoc, y: CollabDoc) =>
      Buffer.from(Y.encodeSnapshot(Y.snapshot(x.ydoc))).equals(Buffer.from(Y.encodeSnapshot(Y.snapshot(y.ydoc))));
    // Whose updates are late, and for whom.
    let late = { from: -1, to: [] as number[] };
    let cut: number[] = [];
    for (let i = 0; i < 40; i++) {
      if (rnd() < 0.2)
        late = { from: Math.floor(rnd() * docs.length), to: docs.map((_, k) => k).filter(() => rnd() < 0.7) };
      if (rnd() < 0.1) cut = rnd() < 0.6 ? docs.map((_, k) => k).filter(() => rnd() < 0.5) : [];
      step(pick(docs));
      // Now and then all that can arrive does: then some have the same document, though maybe not everything.
      for (let k = rnd() < 0.6 ? inbox.length : Math.floor(rnd() * 8); k > 0; k--) {
        const ready = inbox.filter(
          (m) => !(m.from === late.from && late.to.includes(m.to)) && cut.includes(m.from) === cut.includes(m.to),
        );
        const next = pick(ready);
        if (!next) break;
        inbox.splice(inbox.indexOf(next), 1);
        expect(docs[next.to].applyRemote(next.update, `p${next.from}`).ok).toBe(true);
      }
      for (const x of docs) if (docs.some((y) => y !== x && same(x, y))) tidy(x);
    }
    // Everybody together again.
    quiet = true;
    for (let i = 0; i < 4; i++) {
      sync(...docs);
      docs.forEach(tidy);
    }
    sync(...docs);
    for (const doc of docs) {
      expect(now(doc)).toEqual(now(docs[0]));
      expect(doc.tidyComments()).toBe(false);
      const readable = new Set(alive(doc).map((t) => t.id));
      const words = new TextDecoder("latin1").decode(doc.encodeDiff());
      for (const [, id] of words.matchAll(/(?:NAME|BY)-(t\d+)-/g)) expect(readable).toContain(id);
    }
    docs.forEach((doc) => doc.destroy());
    return tidied.times;
  }

  it("nobody's name stays, and nothing goes that somebody hadn't heard all of", () => {
    let times = 0;
    for (let seed = 1; seed <= 80; seed++) times += run(seed);
    // It did happen.
    expect(times).toBeGreaterThan(20);
  });
});
