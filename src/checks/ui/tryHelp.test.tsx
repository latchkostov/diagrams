// @vitest-environment happy-dom
// Try it through the editor the canvas mounts, alone and in a room: what it makes of the diagram is what was played.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorRoom } from "../../editor/room";
import type { DiagramFile, Simulation } from "../../model/types";
import { CanvasEditor, guestOf, last } from "../../test/canvasEditor";
import { edge, fast, node } from "../../test/outages";
import { buildContext } from "../context";
import { helpChanges } from "../helpChanges";
import { withChange, type HelpChange } from "../helpPlan";
import { tryHelp } from "./tryHelp";

const notify = vi.hoisted(() => vi.fn());
vi.mock("../../interop/ui/toast", async (actual) => ({ ...(await actual<object>()), notify }));

/** In a boundary sized by hand: much larger than what is in it. */
const shop = {
  format: "diagrams/v2",
  title: "Shop",
  planning: { revision: "p4-w4" },
  groups: [{ id: "team", label: "Team", x: 0, y: 0, width: 1400, height: 900 }],
  nodes: [
    { ...node("shoppers", "client.browser", { ratePerSec: 10 }), x: -400 },
    { ...node("shop", "service.node", fast), x: 60, y: 80, group: "team" },
    { ...node("stock", "service.node", { ...fast, queue: { order: "fifo" } }), x: 500, y: 80, group: "team" },
  ],
  edges: [edge("shoppers", "shop"), edge("shop", "stock", "sync", { caller: { retry: undefined, deadlineMs: 700 } })],
} as unknown as DiagramFile;
const changesOf = (d: DiagramFile): HelpChange[] =>
  helpChanges(buildContext(d), "stock", { id: "own", title: "", traffic: [] } as Simulation).changes;

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
  notify.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const open = (start: DiagramFile, room?: EditorRoom) =>
  act(() => root.render(<CanvasEditor start={start} room={room} />));
const attempt = (change: HelpChange) => {
  let done: boolean | undefined;
  act(() => void (done = tryHelp(last.api, change)));
  return done;
};
const said = () => notify.mock.calls.map(([, { kind, action }]) => [kind, !!action]);

it("makes the diagram that was played, the whole of it, as one undo step", () => {
  open(shop);
  const before = last.api.getDiagram();
  const changes = changesOf(before);
  expect(changes.map((c) => c.kind)).toEqual(["retry", "breaker", "fallback", "replicas", "queue"]);
  for (const change of changes) {
    expect(attempt(change), change.kind).toBe(true);
    expect(last.api.getDiagram(), change.kind).toEqual(withChange(before, change));
    act(() => last.api.undo());
    expect(last.api.getDiagram(), change.kind).toEqual(before);
    expect(last.canUndo, change.kind).toBe(false);
  }
  expect(said()).toEqual(changes.map(() => ["success", true]));
});

it("gives each change an undo step of its own", () => {
  open(shop);
  const [first, second] = changesOf(last.api.getDiagram()).filter((c) => ["replicas", "queue"].includes(c.kind));
  attempt(first);
  const between = last.api.getDiagram();
  attempt(second);
  act(() => last.api.undo());
  expect(last.api.getDiagram()).toEqual(between);
});

it.each(["view-only", "room-full"] as const)(
  "says that nothing was changed when the room refuses it (%s), and offers no Undo",
  async (why) => {
    const { room, session, start } = await guestOf(shop, why === "view-only");
    open(start, room);
    const change = changesOf(start)[0];
    if (why === "room-full") {
      // An earlier change of this person's, which the Undo of one that wasn't made would take back.
      expect(attempt(change)).toBe(true);
      notify.mockClear();
      vi.spyOn(session.doc as unknown as { roomHas(): boolean }, "roomHas").mockReturnValue(false);
    }
    const before = last.api.getDiagram();
    expect(attempt(changesOf(before)[1])).toBe(false);
    expect(room.refusal).toBe(why);
    expect(last.api.getDiagram()).toEqual(before);
    expect(said()).toEqual([["error", false]]);
  },
);

it("says so when the change doesn't fit the file any more", () => {
  open(shop);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(attempt({ kind: "replicas", edits: [{ id: "stock", props: { replicas: 10_001 } }] })).toBe(false);
  expect(said()).toEqual([["error", false]]);
  warn.mockRestore();
});
