import { createElement, useLayoutEffect, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { expect, onTestFinished, vi } from "vitest";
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
import { editorHarness } from "./editorHarness";

// The editor the canvas mounts (useEditor, useHistory) without the canvas, alone or in a room with roles.

/** What the last render had. */
export const last = {} as { api: EditorApi; canUndo: boolean };

function Editor({ start, room }: { start: DiagramFile; room?: EditorRoom }) {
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

export const CanvasEditor = (p: { start: DiagramFile; room?: EditorRoom }) =>
  createElement(ReactFlowProvider, null, createElement(Editor, p));

/** A signed room on a diagram, with its host and a guest, who may edit or only view. */
export async function guestOf(initial: DiagramFile, viewOnly: boolean) {
  vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: crypto.subtle });
  const [net, clock, host] = [new MemoryNetwork(), new FakeClock(), await newIdentity()];
  const link = { ...roomFor(77), hostKey: host.key };
  const a = await openClient("a", net.connect(), link, clock, 1, {
    initial,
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
  return {
    room,
    session: b.session,
    start: b.session.doc.project().diagram!,
    hosts: () => a.diagram!,
    settle: () => settle(a, b),
  };
}
