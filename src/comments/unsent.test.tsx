// @vitest-environment happy-dom
// What's typed and not sent: when writing is no longer allowed, and what a marker says of it.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toFlow } from "../canvas/convert";
import { commentsPanel, drafts, type CommentSpot } from "../canvas/comments/panel";
import * as copying from "../interop/ui/copyText";
import * as toasts from "../interop/ui/toast";
import { commentsFixture } from "../lab/commentsFixture";
import { editorHarness } from "../test/editorHarness";
import { CommentMarker, CommentsLayer } from "./CommentsLayer";
import { draftKey, draftStore, mine } from "./local";

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
let layer: () => void;
beforeEach(() => {
  localStorage.clear();
  drafts.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const { api } = editorHarness(commentsFixture());
  const { nodes, edges, meta } = toFlow(commentsFixture());
  // Without the one on a connection: those need the canvas's routes.
  const comments = meta.comments!.filter((th) => th.id !== "t-edge");
  layer = () =>
    root.render(
      <ReactFlowProvider>
        <CommentsLayer comments={comments} nodes={nodes} edges={edges} editor={api} documentId="doc" />
      </ReactFlowProvider>,
    );
});
afterEach(() => {
  act(() => root.unmount());
  act(() => commentsPanel.sync(false));
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(() => at(id)!.click());
const may = (write: boolean) => act(() => commentsPanel.sync(true, "doc", write, 7, 6));
const open = (spot: CommentSpot) => act(() => commentsPanel.show(spot));

describe("when somebody may no longer edit", () => {
  it.each<[string, CommentSpot, boolean]>([
    ["a new comment", { target: "stock" }, false],
    ["one more on something with others", { target: "orders" }, true],
    ["a place on the canvas", { x: 10, y: 20 }, false],
    ["an answer", { thread: "t-size" }, true],
  ])("%s stays to be read, copied and thrown away", (_what, spot, stays) => {
    const copy = vi.spyOn(copying, "copyText").mockResolvedValue(true);
    draftStore.set("doc", draftKey(spot), "Half a thought", spot, "Then");
    may(true);
    act(layer);
    open(spot);
    expect(at("comment-unsent")).toBeNull();
    may(false);
    expect(at("comment-composer")).toBeNull();
    expect((at("comment-unsent-text") as HTMLTextAreaElement).value).toBe("Half a thought");
    expect((at("comment-unsent-text") as HTMLTextAreaElement).readOnly).toBe(true);
    // Closed, it opens again.
    click("comment-close");
    expect(at("comment-thread")).toBeNull();
    open(spot);
    click("comment-copy");
    expect(copy).toHaveBeenCalledWith("Half a thought");
    click("comment-discard");
    expect(draftStore.get("doc", draftKey(spot))).toBeUndefined();
    expect(at("comment-unsent")).toBeNull();
    expect(!!at("comment-thread")).toBe(stays);
  });

  it("so does a change to a comment that was sent", () => {
    mine.add("m-3");
    draftStore.set("doc", "edit:t-size:m-3", "Three replicas");
    may(false);
    act(layer);
    open({ thread: "t-size" });
    expect(at("comment-text")!.textContent).toBe("Two replicas won't be enough on Saturdays.");
    expect((at("comment-unsent-text") as HTMLTextAreaElement).value).toBe("Three replicas");
    click("comment-discard");
    expect(at("comment-unsent")).toBeNull();
  });

  it("with nothing typed there's nothing to open", () => {
    may(false);
    act(layer);
    open({ target: "stock" });
    expect(at("comment-thread")).toBeNull();
  });
});

it("the list calls an answer not sent only when there's something in it to see", () => {
  const spot = { thread: "t-size" };
  draftStore.set("doc", draftKey(spot), "\u200b", spot);
  may(true);
  act(layer);
  act(() => commentsPanel.showList(["t-size"]));
  expect(at("comment-row")!.textContent).not.toContain("Not sent");
  act(() => draftStore.set("doc", draftKey(spot), "Half a thought", spot));
  expect(at("comment-row")!.textContent).toContain("Not sent");
});

describe("a marker for several", () => {
  const text = (threads: string[], waiting: string[]) => {
    const mark = { id: "m", x: 0, y: 0, spots: [{ thread: "a" }, { target: "b" }], threads, drafts: waiting };
    act(() => root.render(<CommentMarker mark={mark} />));
    const el = at("comment-marker-m")!;
    return [el.textContent, el.getAttribute("aria-label")];
  };
  it.each([
    [["a"], ["b"], "", "1 open comment here, 1 you haven't sent"],
    [["a", "c"], ["b"], "2", "2 open comments here, 1 you haven't sent"],
    [["a", "c"], [], "2", "2 open comments here"],
    [[], ["a", "b"], "2", "2 comments you haven't sent"],
  ])("%j with %j not sent", (threads, waiting, shown, label) => {
    expect(text(threads, waiting)).toEqual([shown, label]);
  });
});
