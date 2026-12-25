// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { commentsPanel, drafts } from "../canvas/comments/panel";
import { COMMENT_ID, COMMENT_LIMITS, sanitizeComments } from "../model/comments";
import type { CommentThread } from "../model/types";
import { pieces } from "./links";
import { commentName, draftKey, draftStore, mine } from "./local";
import { APART, besidePlace, coveredBy, marks, type MarkItem } from "./marks";
import { sameThings, thingsOf } from "./names";
import {
  commentId,
  deleteMessage,
  editMessage,
  hasRoom,
  putBack,
  reply,
  setResolved,
  startThread,
  whatIsSaid,
} from "./threads";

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

  it("knows when there is nothing to say: only characters nobody sees", () => {
    for (const text of ["", " \n", "\u200b", "\u202e", "\u2800", " \u2060\ufeff "]) expect(whatIsSaid(text)).toBe("");
    expect(whatIsSaid(" \u202eYes ")).toBe("Yes");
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
    const edited = editMessage(a.comments, a.thread, a.message, "Retries?", NOW + 1);
    expect(edited[0].messages[0]).toMatchObject({ text: "Retries?", by: "Mira", edited: expect.any(String) });
    const answered = setResolved(reply(edited, a.thread, "Yes.", "Jonas", NOW + 2).comments, a.thread, true, "Jonas");
    const gone = deleteMessage(answered, a.thread, a.message, NOW + 3);
    expect(Object.keys(gone[0].messages[0]).sort()).toEqual(["deleted", "id", "time"]);
    expect(gone[0]).toMatchObject({ target: "orders", targetName: "Orders", status: { by: "Jonas" } });
    const none = deleteMessage(gone, a.thread, gone[0].messages[1].id, NOW + 4);
    expect(Object.keys(none[0])).toEqual(["id", "messages"]);
    expect(JSON.stringify(none)).not.toMatch(/Orders|Jonas|Mira/);
  });

  it("changes only the conversation meant, whatever ids a file repeats", () => {
    const twice: CommentThread[] = ["a", "b"].map((id) => ({
      id,
      messages: [{ id: "m", time: new Date(NOW).toISOString(), text: id }],
    }));
    expect(deleteMessage(twice, "a", "m", NOW)[1]).toEqual(twice[1]);
    expect(editMessage(twice, "b", "m", "new", NOW)[0]).toEqual(twice[0]);
  });

  it("puts back what was removed, beside what was written since", () => {
    const a = started();
    const b = reply(a.comments, a.thread, "Yes.", "Jonas", NOW + 5);
    const gone = deleteMessage(deleteMessage(b.comments, a.thread, a.message, NOW + 6), a.thread, b.message, NOW + 6);
    const [th] = b.comments;
    expect(putBack(gone, b.comments)).toEqual(b.comments);
    expect(putBack(gone, [{ ...th, messages: [th.messages[1]] }])[0]).toMatchObject({
      target: "orders",
      messages: [{ deleted: expect.any(String) }, { text: "Yes." }],
    });
    const since = [{ id: a.thread, messages: [{ id: "new", time: new Date(NOW + 9).toISOString(), text: "Late" }] }];
    expect(putBack(since, b.comments)).toEqual([{ ...th, messages: [...th.messages, since[0].messages[0]] }]);
    expect(putBack(undefined, b.comments)).toEqual(b.comments);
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
    const draft: MarkItem = { spot: { x: 500, y: 0 }, on: { x: 500, y: 0 }, threads: [], draft: "at:" };
    expect(marks(at(1), new Map(), [draft])[0]).toMatchObject({ drafts: ["at:"], threads: [] });
    // Both are in it, for the list that opens.
    expect(marks(at(1), new Map(), [items[2], draft])[0]).toMatchObject({ drafts: ["at:"], threads: ["t4"] });
  });
  it("stand on the other corner from right to left", () => {
    expect(marks(at(1), new Map(), items, true).map((m) => m.x)).toEqual([0, 60, 500]);
  });
  it("two never stand nearer than allowed, however many there are, and each looks only around it", () => {
    let looks = 0;
    const many = Array.from({ length: 5_000 }, (_, i) => ({ x: (i * 7919) % 20_011, y: (i * 104_729) % 9_973 }));
    const list: MarkItem[] = many.map((on, i) => ({ spot: { thread: `t${i}` }, on, threads: [`t${i}`] }));
    const hypot = Math.hypot;
    Math.hypot = (...v) => (looks++, hypot(...v));
    let out;
    try {
      out = marks(at(1), new Map(), list);
    } finally {
      Math.hypot = hypot;
    }
    expect(looks).toBeLessThan(list.length * 12);
    expect(out.flatMap((m) => m.threads)).toHaveLength(list.length);
    for (let i = 0; i < 300; i++)
      for (let j = 0; j < i; j++) expect(hypot(out[i].x - out[j].x, out[i].y - out[j].y)).toBeGreaterThanOrEqual(APART);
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
  it("are read again when something is renamed, not when it's moved", () => {
    const node = {
      id: "a",
      type: "diagram" as const,
      position: { x: 0, y: 0 },
      data: { stencil: "x", label: "Orders" },
    };
    expect(sameThings([node], [{ ...node, position: { x: 9, y: 9 } }])).toBe(true);
    expect(sameThings([node], [{ ...node, data: { ...node.data, label: "Order" } }])).toBe(false);
    expect(sameThings([node], [])).toBe(false);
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
    draftStore.set("d1", draftKey({ target: "orders" }), "half a tho", { target: "orders" }, "Orders");
    draftStore.set("d1", "edit:t1:m1", "");
    expect(draftStore.get("d1", "on:orders")).toBe("half a tho");
    expect(draftStore.get("d2", "on:orders")).toBeUndefined();
    expect(draftStore.get("d1", "edit:t1:m1")).toBe("");
    expect(draftStore.waiting("d1")).toEqual([
      { key: "on:orders", spot: { target: "orders" }, text: "half a tho", name: "Orders" },
    ]);
    draftStore.set("d1", "on:orders", "", { target: "orders" });
    expect(draftStore.waiting("d1")).toEqual([]);
    drafts.clear();
  });
  it("takes what was typed along when an example becomes a copy, and says where something waits", () => {
    commentsPanel.sync(true, "example:shop", true);
    expect(commentsPanel.get().waiting).toBe(false);
    draftStore.set("example:shop", "on:orders", "half", { target: "orders" });
    draftStore.set("example:shop-2", "on:orders", "another diagram's", { target: "orders" });
    expect(commentsPanel.get().waiting).toBe(true);
    commentsPanel.moveDrafts("example:shop", "mine");
    expect(commentsPanel.get().waiting).toBe(false);
    commentsPanel.sync(true, "mine", true);
    expect(commentsPanel.get().waiting).toBe(true);
    expect(draftStore.get("mine", "on:orders")).toBe("half");
    expect(draftStore.waiting("example:shop-2")).toHaveLength(1);
    commentsPanel.sync(false);
    drafts.clear();
  });
});
