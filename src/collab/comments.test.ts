import { describe, expect, it } from "vitest";
import type { CommentThread, DiagramFile } from "../model/types";
import { commandsFromDiff } from "./commands";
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

  it("Undo takes back one's own answer, not the other's", () => {
    const [a, b] = pair();
    edit(a, reply(say("a2", 2)));
    edit(b, reply(say("b2", 2)));
    sync(a, b);
    a.undoManager.undo();
    sync(a, b);
    expect(now(b).comments![0].messages.map((m) => m.id)).toEqual(["m1", "b2"]);
    a.undoManager.redo();
    sync(a, b);
    expect(now(b).comments![0].messages.map((m) => m.id)).toEqual(["m1", "a2", "b2"]);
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
    expect(now(b).comments).toEqual([first()]);
    expect(now(a)).toEqual(now(b));
  });
});
