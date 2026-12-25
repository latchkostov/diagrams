import { describe, expect, it } from "vitest";
import type { CommentThread, DiagramFile } from "../model/types";
import { commandsFromDiff } from "./commands";
import { parseNative, serializeNative } from "../interop/native";
import { COMMENT_LIMITS, ROOM_COMMENT_LIMITS } from "../model/comments";
import { projectComments } from "./comments";
import { CollabDoc } from "./doc";
import { metaOf } from "./schema";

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

  it("the words come back when the person who deleted them says so", () => {
    const [a, b] = pair();
    edit(a, (all) => [...all, secret()]);
    edit(a, gone);
    edit(a, (all) => all.map((t) => (t.id === "s1" ? secret() : t)));
    sync(a, b);
    expect(now(b).comments![1]).toEqual(secret());
  });
});
