import { describe, expect, it } from "vitest";
import {
  COMMENT_LIMITS,
  commentTargets,
  keepingComments,
  retargetComments,
  sanitizeComments,
  shownThreads,
  withoutComments,
} from "./comments";
import type { CommentThread, DiagramFile } from "./types";

const T = (s: number) => new Date(Date.UTC(2026, 0, 5, 9, 0, s)).toISOString();
const read = (raw: unknown) => {
  const warnings: string[] = [];
  return { threads: sanitizeComments(raw, warnings), warnings };
};
const thread = (over: Partial<CommentThread> = {}): CommentThread => ({
  id: "t1",
  target: "orders",
  targetName: "Orders API",
  messages: [{ id: "m1", by: "Ana", time: T(1), text: "Does this retry?" }],
  ...over,
});

describe("reading comments", () => {
  it("keeps valid threads as they are, and reading twice changes nothing", () => {
    const all = [
      thread({ status: { resolved: true, by: "Ben", time: T(5) } }),
      thread({
        id: "t2",
        target: undefined,
        targetName: undefined,
        x: 12.5,
        y: -40,
        messages: [
          { id: "m2", time: T(2), text: "Here?", edited: T(3) },
          { id: "m3", time: T(4), deleted: T(6) },
        ],
      }),
    ].map((t) => JSON.parse(JSON.stringify(t)) as CommentThread);
    expect(read(all)).toEqual({ threads: all, warnings: [] });
    const once = read(all).threads;
    expect(JSON.stringify(read(once).threads)).toBe(JSON.stringify(once));
  });

  it("orders by time, then id, whatever the order in the file", () => {
    const m = (id: string, s: number) => ({ id, time: T(s), text: id });
    const a = thread({ id: "a", messages: [m("m9", 3), m("m2", 7)] });
    const b = thread({ id: "b", messages: [m("m5", 1), m("m4", 1)] });
    const out = read([a, b]).threads!;
    expect(out.map((t) => t.id)).toEqual(["b", "a"]);
    expect(out[0].messages.map((x) => x.id)).toEqual(["m4", "m5"]);
  });

  it("keeps fields of a newer version", () => {
    const newer = { ...thread(), label: "x", messages: [{ ...thread().messages[0], likes: 2 }] };
    expect(read([newer]).threads).toEqual([newer]);
  });

  it("skips what isn't a comment, with one warning", () => {
    expect(read("hello")).toEqual({
      threads: undefined,
      warnings: ["The comments field wasn't a list and was ignored."],
    });
    const { threads, warnings } = read([
      null,
      { id: "x" },
      thread({
        messages: [{ id: "m1", time: T(1), text: "  " }, 3, ...thread().messages] as CommentThread["messages"],
      }),
    ]);
    expect(threads).toHaveLength(1);
    expect(threads![0].messages).toHaveLength(1);
    expect(warnings).toEqual(["4 malformed comments were ignored."]);
    expect(read([]).threads).toBeUndefined();
  });

  it("gives a missing, unusable or repeated id a new one, the same every time", () => {
    const raw = [thread(), thread(), thread({ id: "a:b" }), { messages: [{ text: "No id or time" }] }];
    const out = read(raw).threads!;
    expect(new Set(out.map((t) => t.id)).size).toBe(4);
    expect(new Set(out.flatMap((t) => t.messages.map((m) => m.id))).size).toBe(4);
    expect(read(raw).threads).toEqual(out);
    expect(read(out).threads).toEqual(out);
  });

  it("gives a message without a usable time the time after the one before it", () => {
    const out = read([
      thread({
        messages: [
          { id: "a", time: T(1), text: "1" },
          { id: "b", time: "yesterday", text: "2" },
          { id: "c", time: "+275760-09-13T00:00:00.000Z", text: "3" },
        ],
      }),
    ]).threads!;
    expect(out[0].messages.map((m) => m.text)).toEqual(["1", "2", "3"]);
    expect(read(out).threads).toEqual(out);
  });

  it("cleans hostile text and keeps the rest as typed", () => {
    const text = (t: unknown) =>
      read([thread({ messages: [{ id: "m", time: T(1), text: t as string }] })]).threads?.[0].messages[0].text;
    expect(text("a\u0000b\u001b[31mc\r\nd\te")).toBe("ab[31mc\nd\te");
    expect(text("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
    expect(text("lone \ud83d half")).toBe("lone  half");
    expect(text("ok 👍")).toBe("ok 👍");
    expect(text("x".repeat(50_000))).toHaveLength(COMMENT_LIMITS.text);
    // Cut in the middle of a pair: no half character is left.
    expect(text("x".repeat(COMMENT_LIMITS.text - 1) + "👍")).toBe("x".repeat(COMMENT_LIMITS.text - 1));
    const by = read([thread({ messages: [{ id: "m", time: T(1), text: "t", by: "Ana\n\n  B" + "c".repeat(99) }] })]);
    expect(by.threads![0].messages[0].by).toHaveLength(COMMENT_LIMITS.name);
    expect(by.threads![0].messages[0].by).toMatch(/^Ana Bc/);
  });

  it("keeps no text or name of a deleted message", () => {
    const m = { id: "m", by: "Ana", time: T(1), text: "secret", deleted: T(2) };
    expect(read([thread({ messages: [m] })]).threads![0].messages).toEqual([{ id: "m", time: T(1), deleted: T(2) }]);
  });

  it("drops a place that isn't one, and a status without a time", () => {
    const out = read([
      { id: "a", x: 1e12, y: 0, messages: thread().messages },
      { id: "b", x: 3, y: "4", status: { resolved: true }, messages: [{ id: "m2", time: T(9), text: "x" }] },
    ]).threads!;
    for (const t of out) for (const k of ["x", "y", "status"]) expect(t).not.toHaveProperty(k);
  });

  it("reads no more than the limits", () => {
    const many = Array.from({ length: COMMENT_LIMITS.threads + 5 }, (_, i) =>
      thread({ id: `t${i}`, messages: [{ id: `m${i}`, time: T(1), text: "x" }] }),
    );
    expect(read(many).threads).toHaveLength(COMMENT_LIMITS.threads);
    expect(read(many).warnings).toEqual(["Only the first 500 comment threads and 2000 comments were read."]);
    const long = thread({
      messages: Array.from({ length: COMMENT_LIMITS.messages + 5 }, (_, i) => ({ id: `m${i}`, time: T(1), text: "x" })),
    });
    const both = read([long, thread({ id: "t2", messages: [{ id: "z", time: T(1), text: "x" }] })]);
    expect(both.threads!.flatMap((t) => t.messages)).toHaveLength(COMMENT_LIMITS.messages);
    expect(both.warnings).toHaveLength(1);
  });
});

describe("comments and the diagram", () => {
  const d: DiagramFile = { format: "diagrams/v1", title: "Shop", nodes: [], edges: [], comments: [thread()] };

  it("a program's rewrite never adds, changes or loses any", () => {
    const { comments, ...plain } = d;
    expect(keepingComments(plain, d).comments).toBe(comments);
    expect(keepingComments({ ...plain, comments: [thread({ id: "made-up" })] }, d).comments).toBe(comments);
    expect(keepingComments(d, plain)).not.toHaveProperty("comments");
    expect(keepingComments(d, d)).toBe(d);
  });

  it("withoutComments leaves the rest, and the diagram given, alone", () => {
    expect(withoutComments(d)).toEqual({ format: "diagrams/v1", title: "Shop", nodes: [], edges: [] });
    expect(d.comments).toHaveLength(1);
  });

  it("moves a thread to a new id", () => {
    const moved = retargetComments(d.comments, "orders", "zone-1");
    expect(commentTargets(moved)).toEqual(["zone-1"]);
    expect(retargetComments(d.comments, "other", "zone-1")).toBe(d.comments);
  });

  it("shows no thread whose messages are all deleted", () => {
    const gone = thread({ id: "gone", messages: [{ id: "m", time: T(1), deleted: T(2) }] });
    expect(shownThreads([thread(), gone]).map((t) => t.id)).toEqual(["t1"]);
  });
});
