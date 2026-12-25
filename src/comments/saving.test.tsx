// @vitest-environment happy-dom
// Comments through the real editor, history and room: what's saved, what's undone, and what a room refuses.
import { act, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { fromFlow, toFlow } from "../canvas/convert";
import { FakeClock } from "../collab/clock";
import { CollaborativeEditorRoom } from "../collab/editorRoom";
import { CollabSession } from "../collab/session";
import { roomFor } from "../collab/transport/conformance";
import { MemoryNetwork } from "../collab/transport/memory";
import type { EditorRoom } from "../editor/room";
import type { EditorApi } from "../editor/types";
import { useEditor } from "../editor/useEditor";
import { useHistory, type CanvasSnapshot } from "../editor/useHistory";
import * as toasts from "../interop/ui/toast";
import { commentsFixture } from "../lab/commentsFixture";
import { editorHarness } from "../test/editorHarness";
import { addReply, addThread, changeText, removeAll, removeMessage, resolve, type Desk } from "./commands";
import { mine } from "./local";

const last = {} as { api: EditorApi; state: CanvasSnapshot; move(x: number): void };
let toast: MockInstance<typeof toasts.notify>;
let root: ReturnType<typeof createRoot>;

function Canvas({ room }: { room?: EditorRoom }) {
  const [start] = useState(() => toFlow(commentsFixture()));
  const [nodes, setNodes] = useState(start.nodes);
  const [edges, setEdges] = useState(start.edges);
  const [meta, setMeta] = useState(start.meta);
  const [{ deps }] = useState(() => editorHarness(commentsFixture()));
  const state = { meta, nodes, edges };
  const history = useHistory(
    state,
    (next) => {
      setNodes(next.nodes);
      setEdges(next.edges);
      setMeta(next.meta);
    },
    undefined,
    room,
  );
  const port = { setNodes, setEdges, setMeta, setEditing: () => {}, getNodes: () => nodes, getEdges: () => edges };
  const api = useEditor({ ...deps, ...port, meta, history, documentKey: history.stateKey } as Parameters<
    typeof useEditor
  >[0]);
  // The way a drag arrives: from the canvas, telling history nothing.
  const move = (x: number) =>
    setNodes((ns) => ns.map((n) => (n.id === "stock" ? { ...n, position: { ...n.position, x } } : n)));
  useLayoutEffect(() => void Object.assign(last, { api, state, move }));
  return null;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const render = (room?: EditorRoom): Desk => {
  act(() =>
    root.render(
      <ReactFlowProvider>
        <Canvas room={room} />
      </ReactFlowProvider>,
    ),
  );
  return { editor: last.api, room: !!room };
};
const shown = () => fromFlow(last.state.meta, last.state.nodes, last.state.edges);
const thread = (id: string) => shown().comments?.find((th) => th.id === id);
const stockAt = () => last.state.nodes.find((n) => n.id === "stock")!.position.x;
const undoToast = () => act(() => toast.mock.calls.at(-1)![1]!.action!.run());
const did = <T,>(run: () => T): T => {
  let out!: T;
  act(() => void (out = run()));
  return out;
};

describe("on one's own", () => {
  it.each(["\u200b", "\u202e", "\u2800"])("writes nothing for a text nobody can see (%j)", (text) => {
    const on = render();
    const before = shown();
    expect(did(() => addThread(on, { target: "orders" }, text, "Ade"))).toBeUndefined();
    expect(did(() => addReply(on, "t-size", text, "Ade"))).toBe(false);
    expect(did(() => changeText(on, "t-size", "m-3", text))).toBe(false);
    expect(shown()).toEqual(before);
    expect(last.api.canUndo(false)).toBe(false);
    expect(mine.ids().size).toBe(0);
  });

  it("a comment never shares an undo step with the edit just before or after it", () => {
    const on = render();
    const before = stockAt();
    act(() => last.move(111));
    did(() => resolve(on, "t-size", "Ade"));
    act(() => last.move(222));
    did(() => addReply(on, "t-retry", "Two seconds.", "Ade"));
    act(() => last.api.deleteElements({ nodeIds: ["shop"] }));

    act(() => last.api.undo());
    expect(last.state.nodes.some((n) => n.id === "shop")).toBe(true);
    expect(thread("t-retry")!.messages).toHaveLength(3);
    act(() => last.api.undo());
    expect(thread("t-retry")!.messages).toHaveLength(2);
    expect(stockAt()).toBe(222);
    act(() => last.api.undo());
    expect(stockAt()).toBe(111);
    expect(thread("t-size")!.status?.resolved).toBe(true);
    act(() => last.api.undo());
    expect(thread("t-size")!.status).toBeUndefined();
    expect(stockAt()).toBe(111);
    act(() => last.api.undo());
    expect(stockAt()).toBe(before);
    expect(last.api.canUndo(false)).toBe(false);
  });

  it("the message after deleting undoes that step", () => {
    const on = render();
    did(() => removeMessage(on, "t-size", "m-3"));
    // Its last message: nothing says what it was on any more, or whose it was.
    expect(Object.keys(thread("t-size")!).sort()).toEqual(["id", "messages"]);
    expect(toast.mock.calls.at(-1)![1]!.action!.undoes).toBe(true);
    undoToast();
    expect(thread("t-size")).toEqual(commentsFixture().comments!.find((th) => th.id === "t-size"));
  });
});

describe("in a room", () => {
  async function join() {
    const session = await CollabSession.open({
      room: roomFor(71),
      transport: new MemoryNetwork({ seed: 1 }).connect(),
      privacy: {},
      initial: commentsFixture(),
      clock: new FakeClock(),
      clientId: 1,
    });
    const room = new CollaborativeEditorRoom(session, () => ({}));
    const on = render(room);
    const words = () => new TextDecoder("latin1").decode(session.doc.encodeDiff());
    return { session, room, on, words };
  }

  it("what's deleted is gone from the document, and the message's Undo writes it again", async () => {
    const { on, words, session } = await join();
    act(() => last.move(111));
    did(() => addReply(on, "t-size", "SECRET-WORDS", "Rosalind"));
    const id = thread("t-size")!.messages.at(-1)!.id;
    expect(words()).toContain("SECRET-WORDS");
    did(() => removeMessage(on, "t-size", id));
    expect(words()).not.toMatch(/SECRET-WORDS|Rosalind/);
    expect(toast.mock.calls.at(-1)![1]!.action!.undoes).toBeUndefined();
    undoToast();
    expect(thread("t-size")!.messages.at(-1)).toMatchObject({ id, by: "Rosalind", text: "SECRET-WORDS" });
    did(() => removeMessage(on, "t-size", id));
    // Ctrl+Z is about the diagram.
    act(() => last.api.undo());
    expect(stockAt()).toBe(680);
    expect(thread("t-size")!.messages.at(-1)!.deleted).toBeDefined();
    expect(session.doc.canUndo()).toBe(false);
    expect(words()).not.toMatch(/SECRET-WORDS|Rosalind/);
  });

  it("Remove all comments, and back, leaves an answer that came in between", async () => {
    const { on, session, words } = await join();
    const before = shown().comments!;
    did(() => removeAll(on));
    expect(shown().comments).toBeUndefined();
    expect(words()).not.toMatch(/on call|Jonas/);
    const late = { by: "Ade", time: "2026-11-03T09:00:00.000Z", text: "Late" };
    act(() => void session.doc.apply([{ op: "meta", set: { "@cm:t-edge:late": late } }]));
    undoToast();
    const after = shown().comments!;
    expect(after.map((th) => th.id).sort()).toEqual(before.map((th) => th.id).sort());
    expect(after.find((th) => th.id === "t-edge")).toEqual({
      ...before.find((th) => th.id === "t-edge")!,
      messages: [...before.find((th) => th.id === "t-edge")!.messages, { id: "late", ...late }],
    });
  });

  it.each([
    [
      "is full",
      (s: CollabSession) => vi.spyOn(s.doc as unknown as { roomHas(): boolean }, "roomHas").mockReturnValue(false),
    ],
    ["is view-only", (s: CollabSession) => Object.defineProperty(s, "canEdit", { get: () => false })],
  ])("nothing is said or forgotten when the room %s", async (_why, refuse) => {
    const { on, session, room } = await join();
    const before = shown();
    refuse(session);
    expect(did(() => addThread(on, { target: "orders" }, "Hello", "Ade"))).toBeUndefined();
    expect(room.refusal).toBeDefined();
    expect(did(() => addReply(on, "t-size", "Hello", "Ade"))).toBe(false);
    expect(did(() => changeText(on, "t-size", "m-3", "Changed"))).toBe(false);
    did(() => resolve(on, "t-size", "Ade"));
    did(() => removeMessage(on, "t-size", "m-3"));
    did(() => removeAll(on));
    expect(shown()).toEqual(before);
    expect(mine.ids().size).toBe(0);
    expect(toast).not.toHaveBeenCalled();
  });
});
