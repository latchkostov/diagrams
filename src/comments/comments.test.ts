// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import { commentsFixture } from "../lab/commentsFixture";
import { COMMENT_ID, COMMENT_LIMITS, sanitizeComments } from "../model/comments";
import type { CommentThread, DiagramFile } from "../model/types";
import { addReply, addThread, removeMessage } from "./commands";
import { pieces } from "./links";
import { commentName, draftKey, draftStore, mine } from "./local";
import { besidePlace, coveredBy, marks, type MarkItem } from "./marks";
import { thingsOf } from "./names";
import { commentId, deleteMessage, editMessage, hasRoom, reply, setResolved, startThread } from "./threads";

const NOW = Date.UTC(2026, 10, 3, 9);
const started = () => startThread(undefined, { target: "orders", targetName: "Orders" }, "  Retry? ", " Mira ", NOW);

describe("writing comments", () => {
  it("makes what the file format keeps as it is", () => {
    const a = started();
    const b = reply(a.comments, a.thread, "Yes.", "Jonas", NOW + 5);
    const c = setResolved(b.comments, a.thread, true, "Jonas", NOW + 9);
    const warnings: string[] = [];
    expect(sanitizeComments(c, warnings)).toEqual(c);
    expect(warnings).toEqual([]);
    expect(c[0].messages.map((m) => [m.by, m.text])).toEqual([
      ["Mira", "Retry?"],
      ["Jonas", "Yes."],
    ]);
  });

  it("gives every thread and message an id nobody else makes", () => {
    const ids = new Set(Array.from({ length: 2000 }, commentId));
    expect(ids.size).toBe(2000);
    for (const id of ids) expect(id).toMatch(COMMENT_ID);
  });

  it("never dates an answer before its question, whatever this device's clock says", () => {
    const a = started();
    const b = reply(a.comments, a.thread, "Yes.", "Jonas", NOW - 3_600_000);
    expect(b.comments[0].messages[1].time > b.comments[0].messages[0].time).toBe(true);
    expect(sanitizeComments(b.comments, [])).toEqual(b.comments);
  });

  it("marks an edit, and keeps nothing of a deleted message but that it was there", () => {
    const a = started();
    const edited = editMessage(a.comments, a.message, "Retries?", NOW + 1);
    expect(edited[0].messages[0]).toMatchObject({ text: "Retries?", by: "Mira", edited: expect.any(String) });
    const gone = deleteMessage(edited, a.message, NOW + 2);
    expect(Object.keys(gone[0].messages[0]).sort()).toEqual(["deleted", "id", "time"]);
  });

  it("reopens a thread later than it was resolved, so a merge knows which came last", () => {
    const a = started();
    const done = setResolved(a.comments, a.thread, true, "Mira", NOW + 50);
    const open = setResolved(done, a.thread, false, "Mira", NOW);
    expect(open[0].status!.resolved).toBe(false);
    expect(open[0].status!.time > done[0].status!.time).toBe(true);
  });

  it("stops at the limits", () => {
    const full: CommentThread[] = [
      { id: "t", messages: Array.from({ length: COMMENT_LIMITS.messages }, () => started().comments[0].messages[0]) },
    ];
    expect(hasRoom(full)).toBe(false);
    const threads = Array.from({ length: COMMENT_LIMITS.threads }, () => started().comments[0]);
    expect(hasRoom(threads)).toBe(true);
    expect(hasRoom(threads, true)).toBe(false);
  });
});

describe("links in a comment", () => {
  const links = (text: string) => pieces(text).flatMap((p) => (typeof p === "string" ? [] : [p.href]));
  it("finds web addresses and leaves the sentence's punctuation out", () => {
    expect(pieces("See https://a.example/x?y=1#z, then (http://b.example/(c)).")).toEqual([
      "See ",
      { href: "https://a.example/x?y=1#z" },
      ", then (",
      { href: "http://b.example/(c)" },
      ").",
    ]);
  });
  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "www.example.com",
    "https://",
    "https://bank.example@evil.example/",
    "https://user:secret@evil.example/",
  ])("never links %s", (text) => {
    expect(links(text)).toEqual([]);
    expect(pieces(text).join("")).toBe(text);
  });
  it("stops at characters that change how an address reads", () => {
    expect(links("https://good.example/\u202Emoc.live")).toEqual(["https://good.example/"]);
    expect(links('https://good.example/"onclick=x')).toEqual(["https://good.example/"]);
  });
  it("loses no text, also with thousands of addresses", () => {
    const text = "http://a.b ((( ".repeat(130) + "http://" + "(".repeat(600) + ")".repeat(600);
    const at = performance.now();
    expect(
      pieces(text)
        .map((p) => (typeof p === "string" ? p : p.href))
        .join(""),
    ).toBe(text);
    expect(performance.now() - at).toBeLessThan(500);
  });
});

describe("markers", () => {
  const node = (x: number, y: number) => ({
    hidden: false,
    measured: { width: 100, height: 50 },
    internals: { positionAbsolute: { x, y } },
  });
  const at = (zoom: number) =>
    ({
      transform: [0, 0, zoom],
      nodeLookup: new Map([
        ["a", node(0, 0)],
        ["b", node(60, 0)],
      ]),
    }) as unknown as Parameters<typeof marks>[0];
  const items: MarkItem[] = [
    { spot: { target: "a" }, on: "a", threads: ["t1", "t2"] },
    { spot: { target: "b" }, on: "b", threads: ["t3"] },
    { spot: { thread: "t4" }, on: { x: 500, y: 0 }, threads: ["t4"] },
    { spot: { target: "gone" }, on: "gone", threads: ["t5"] },
  ];
  it("stand on each thing's corner, and none for what isn't drawn", () => {
    expect(marks(at(1), new Map(), items).map((m) => [m.id, m.x, m.threads.length])).toEqual([
      ["a", 100, 2],
      ["b", 160, 1],
      ["t4", 500, 1],
    ]);
  });
  it("become one with their count when they'd cover each other", () => {
    const [both, place] = marks(at(0.25), new Map(), items);
    expect(both.threads).toEqual(["t1", "t2", "t3"]);
    expect(both.spots).toHaveLength(2);
    expect(place.threads).toEqual(["t4"]);
  });
  it("count nothing for a comment that wasn't sent, and look like a draft only on their own", () => {
    const draft: MarkItem = { spot: { x: 500, y: 0 }, on: { x: 500, y: 0 }, threads: [], draft: true };
    expect(marks(at(1), new Map(), [draft])[0]).toMatchObject({ draft: true, threads: [] });
    expect(marks(at(1), new Map(), [items[2], draft])[0]).toMatchObject({ draft: false, threads: ["t4"] });
  });
});

describe("where a conversation opens", () => {
  const pane = { width: 800, height: 600 };
  const size = { width: 320, height: 200 };
  const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });
  it("is beside its thing on the side with room, and always inside the canvas", () => {
    expect(besidePlace(box(100, 100), size, pane)).toEqual({ x: 214, y: 100 });
    expect(besidePlace(box(600, 100), size, pane)).toEqual({ x: 266, y: 100 });
    expect(besidePlace(box(200, 100, 400), size, pane)).toEqual({ x: 200, y: 164 });
    expect(besidePlace(box(200, 400, 400), size, pane)).toEqual({ x: 200, y: 186 });
    for (const b of [box(0, 0, 800, 600), box(-900, -900), box(5000, 5000), undefined]) {
      const p = besidePlace(b, size, pane);
      expect(p.x).toBeGreaterThanOrEqual(8);
      expect(p.y).toBeGreaterThanOrEqual(8);
      expect(p.x + size.width).toBeLessThanOrEqual(792);
      expect(p.y + size.height).toBeLessThanOrEqual(592);
    }
  });
});

describe("where a conversation opens with the list open", () => {
  const pane = { width: 1200, height: 600 };
  const size = { width: 320, height: 200 };
  it("is clear of the list, whichever side that's on", () => {
    for (const rtl of [false, true]) {
      const covered = coveredBy(true, rtl, pane.width);
      for (const x of [-500, 0, 100, 340, 500, 700, 860, 1150, 2000])
        for (const width of [26, 270, 900]) {
          const p = besidePlace({ x, y: 100, width, height: 80 }, size, pane, covered);
          expect(p.x).toBeGreaterThanOrEqual(covered.left + 8);
          expect(p.x + size.width).toBeLessThanOrEqual(pane.width - covered.right - 8);
        }
    }
  });
  it("covers it where there's no room for both", () => {
    expect(coveredBy(true, false, 600)).toEqual({ left: 0, right: 0 });
    expect(coveredBy(false, false, 1200)).toEqual({ left: 0, right: 0 });
  });
});

describe("names of things", () => {
  it("are the words on the canvas, and a connection's ends when it has no label", () => {
    const things = thingsOf(
      [
        { id: "a", type: "diagram", position: { x: 0, y: 0 }, data: { stencil: "generic.service", label: "Orders" } },
        {
          id: "group:g",
          type: "boundary",
          position: { x: 0, y: 0 },
          data: { groupId: "g", label: "Backend", tone: "blue" },
        },
        { id: "n", type: "annotation", position: { x: 0, y: 0 }, data: { kind: "note", text: "\nPeak\nmore" } },
      ],
      [{ id: "e", type: "flow", source: "a", target: "group:g", data: { kind: "sync" } }],
    );
    expect([...things].map(([id, x]) => [id, x.flowId, x.name])).toEqual([
      ["a", "a", "Orders"],
      ["g", "group:g", "Backend"],
      ["n", "n", "Peak"],
      ["e", "e", "Orders → Backend"],
    ]);
  });
});

describe("on this device", () => {
  beforeEach(() => localStorage.clear());
  it("keeps the name and which messages are this person's", () => {
    commentName.set("  Mira\n B ");
    expect(commentName.get()).toBe("Mira B");
    mine.add("m1");
    expect(mine.ids().has("m1")).toBe(true);
    localStorage.setItem("diagrams.myComments.v1", "{broken");
    expect(mine.ids().size).toBe(0);
  });
  it("keeps what was typed for each thing, thread and diagram apart", () => {
    draftStore.set("d1", draftKey({ target: "orders" }), "half a tho", { target: "orders" });
    draftStore.set("d1", draftKey({ thread: "t1" }), "reply");
    expect(draftStore.get("d1", "on:orders")).toBe("half a tho");
    expect(draftStore.get("d2", "on:orders")).toBeUndefined();
    expect(draftStore.waiting("d1")).toEqual([{ target: "orders" }]);
    draftStore.set("d1", "on:orders", "");
    expect(draftStore.waiting("d1")).toEqual([]);
    draftStore.drop("d1", "reply:t1");
  });
});

describe("changing the document", () => {
  const editorOf = (d: DiagramFile, refuse = false) => {
    let now = d;
    const updateMeta = vi.fn((patch: Partial<DiagramFile>) => {
      if (!refuse) now = { ...now, ...patch };
    });
    return {
      api: { getDiagram: () => now, updateMeta, undo: vi.fn() } as unknown as EditorApi,
      updateMeta,
      now: () => now,
    };
  };
  beforeEach(() => localStorage.clear());

  it("writes on the document as it is when it's sent, not as it was when it was typed", () => {
    const e = editorOf(commentsFixture());
    const arrived = reply(e.now().comments, "t-size", "Three then.", "Mira");
    e.api.updateMeta({ comments: arrived.comments });
    expect(addReply(e.api, "t-size", "Four.", "Ade")).toBe(true);
    const texts = e
      .now()
      .comments!.find((th) => th.id === "t-size")!
      .messages.map((m) => m.text);
    expect(texts.slice(1)).toEqual(["Three then.", "Four."]);
  });

  it("makes each change an undo step of its own", () => {
    const e = editorOf(commentsFixture());
    addReply(e.api, "t-size", "One", "Ade");
    addReply(e.api, "t-size", "Two", "Ade");
    const tags = e.updateMeta.mock.calls.map((call) => (call as unknown as [unknown, { merge: string }])[1].merge);
    expect(new Set(tags).size).toBe(2);
  });

  it("says a refused comment wasn't saved, so what was typed is kept", () => {
    const e = editorOf(commentsFixture(), true);
    expect(addThread(e.api, { target: "orders" }, "Hello", "Ade")).toBeUndefined();
    expect(mine.ids().size).toBe(0);
  });

  it("keeps the answers when the first message goes", () => {
    const e = editorOf(commentsFixture());
    removeMessage(e.api, "m-1");
    const th = e.now().comments!.find((x) => x.id === "t-retry")!;
    expect(th.messages[0].text).toBeUndefined();
    expect(th.messages[1].by).toBe("Jonas");
  });
});
