// @vitest-environment happy-dom
// Restoring through the editor the canvas mounts (useEditor, useHistory), alone and in a room with roles.
import { act, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { toFlow } from "../canvas/convert";
import { FakeClock } from "../collab/clock";
import { CollaborativeEditorRoom } from "../collab/editorRoom";
import { newIdentity } from "../collab/signing";
import { openClient, roomFor } from "../collab/transport/conformance";
import { MemoryNetwork } from "../collab/transport/memory";
import type { EditorRoom } from "../editor/room";
import type { EditorApi } from "../editor/types";
import { useEditor } from "../editor/useEditor";
import { useHistory } from "../editor/useHistory";
import type { DiagramFile } from "../model/types";
import { publish } from "../palette/host";
import { editorHarness } from "../test/editorHarness";

const changedBy = vi.hoisted(() => vi.fn());
vi.mock("./recorder", () => ({ changedBy }));
vi.mock("../interop/ui/toast", async (actual) => ({ ...(await actual<object>()), notify: vi.fn() }));
const { asRestored, restoreVersion } = await import("./restore");

const shop = (label: string, more: object = {}) =>
  ({
    format: "diagrams/v1",
    title: "Shop",
    nodes: [{ id: "a", stencil: "generic.service", label, x: 0, y: 0 }],
    edges: [],
    groups: [{ id: "g", label: "Team", x: 0, y: 0, width: 200, height: 100 }],
    ...more,
  }) as unknown as DiagramFile;

/** What the last render had. */
const last = {} as { api: EditorApi; canUndo: boolean };

function Canvas({ start, room }: { start: DiagramFile; room?: EditorRoom }) {
  const [flow] = useState(() => toFlow(start));
  const [nodes, setNodes] = useState(flow.nodes);
  const [edges, setEdges] = useState(flow.edges);
  const [meta, setMeta] = useState(flow.meta);
  const [{ deps }] = useState(() => editorHarness(start));
  const history = useHistory(
    { meta, nodes, edges },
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
  useLayoutEffect(() => void Object.assign(last, { api, canUndo: history.canUndo }));
  return null;
}

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  changedBy.mockClear();
});

/** Opens a diagram on the canvas, as the restore finds it. */
function open(start: DiagramFile, room?: EditorRoom) {
  act(() =>
    root.render(
      <ReactFlowProvider>
        <Canvas start={start} room={room} />
      </ReactFlowProvider>,
    ),
  );
  onTestFinished(
    publish("canvas", {
      editor: last.api,
      documentId: "doc",
      live: false,
      focusNode: () => {},
      addStencil: () => null,
    }),
  );
}
const restore = (version: DiagramFile) => {
  let done: ReturnType<typeof restoreVersion> | undefined;
  act(() => void (done = restoreVersion(version)));
  return done;
};
const label = () => last.api.getDiagram().nodes[0].label;

/** A signed room with its host and a guest, who may edit or only view. */
async function guestIn(viewOnly: boolean, more: object = {}) {
  vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: crypto.subtle });
  const [net, clock, host] = [new MemoryNetwork(), new FakeClock(), await newIdentity()];
  const link = { ...roomFor(77), hostKey: host.key };
  const a = await openClient("a", net.connect(), link, clock, 1, {
    initial: shop("now", more),
    signed: { identity: host },
  });
  const settle = (...all: (typeof a)[]) =>
    net.settle(async () => void (await Promise.all(all.map((x) => x.session.idle()))));
  if (viewOnly) expect(await a.session.appendRoster("policy", { viewOnly: true })).toBe(true);
  await settle(a);
  const b = await openClient("b", net.connect(), link, clock, 2, { signed: { identity: await newIdentity() } });
  await settle(a, b);
  onTestFinished(async () => void (await Promise.all([a.session.leave(), b.session.leave()])));
  expect(b.session.canEdit).toBe(!viewOnly);
  const room = new CollaborativeEditorRoom(b.session, () => ({}));
  return { room, start: b.session.doc.project().diagram!, hosts: () => a.diagram!, settle: () => settle(a, b) };
}

it("replaces the diagram in one step of its own, and has what it replaces kept", () => {
  open(shop("now"));
  expect(restore(shop("then"))).toBe("restored");
  expect(label()).toBe("then");
  expect(changedBy).toHaveBeenCalledTimes(1);
  const [cause, documentId, before, after] = changedBy.mock.calls[0] as [string, string, DiagramFile, DiagramFile];
  expect([cause, documentId, before.nodes[0].label, after.nodes[0].label]).toEqual(["restore", "doc", "now", "then"]);
  expect(restore(shop("earlier"))).toBe("restored");
  act(() => last.api.undo());
  expect(label()).toBe("then");
  act(() => last.api.undo());
  expect(label()).toBe("now");
});

it("leaves review comments and what's collapsed as they are now", () => {
  const collapsed = [{ id: "g", label: "Team", x: 0, y: 0, width: 200, height: 100, collapsed: true }];
  const now = shop("now", { comments: ["new"], groups: collapsed });
  expect(asRestored(now, shop("then", { comments: ["old"] }))).toMatchObject({
    comments: ["new"],
    groups: collapsed,
    nodes: [{ label: "then" }],
  });
});

const at = (minute: number) => new Date(Date.UTC(2026, 10, 2, 9, minute)).toISOString();
const talk = (id: string, target: string) => ({
  id,
  target,
  targetName: "Then",
  messages: [{ id: "m1", by: "Mira", time: at(1), text: "Is this right?" }],
});

it("keeps today's comments, also on what the older version doesn't have, and Undo is about the diagram", () => {
  const comments = [talk("t1", "a"), talk("t2", "b")];
  const extra = { id: "b", stencil: "generic.service", label: "Later", x: 300, y: 0 };
  open(shop("now", { nodes: [...shop("now").nodes, extra], comments }));
  expect(restore(shop("then", { comments: [talk("old", "a")] }))).toBe("restored");
  expect(last.api.getDiagram().nodes.map((n) => n.label)).toEqual(["then"]);
  expect(last.api.getDiagram().comments).toEqual(comments);
  act(() => last.api.undo());
  expect(last.api.getDiagram().nodes).toHaveLength(2);
  expect(last.api.getDiagram().comments).toEqual(comments);
});

it("keeps everyone's comments in a room", async () => {
  const { room, start, hosts, settle } = await guestIn(false, { comments: [talk("t1", "a")] });
  open(start, room);
  expect(restore(shop("then"))).toBe("restored");
  await act(settle);
  expect(hosts().nodes[0].label).toBe("then");
  expect(hosts().comments).toEqual([talk("t1", "a")]);
});

it("says so when there's nothing to change, or no canvas", () => {
  expect(restoreVersion(shop("then"))).toBe("refused");
  open(shop("now"));
  expect(restore(last.api.getDiagram())).toBe("same");
  expect(changedBy).not.toHaveBeenCalled();
});

it("changes nothing in a room where this person may only view, and keeps nothing for it", async () => {
  const { room, start, hosts, settle } = await guestIn(true);
  open(start, room);
  expect(restore(shop("then"))).toBe("refused");
  await act(settle);
  expect(room.refusal).toBe("view-only");
  expect([label(), hosts().nodes[0].label]).toEqual(["now", "now"]);
  expect(changedBy).not.toHaveBeenCalled();
});

it("restores for everyone in a room where this person may edit", async () => {
  const { room, start, hosts, settle } = await guestIn(false);
  open(start, room);
  expect(restore(shop("then"))).toBe("restored");
  await act(settle);
  expect([label(), hosts().nodes[0].label]).toEqual(["then", "then"]);
  expect(changedBy).toHaveBeenCalledTimes(1);
});
