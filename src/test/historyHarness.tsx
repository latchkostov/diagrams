import { act, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { toFlow } from "../canvas/convert";
import { useEditor } from "../editor/useEditor";
import { useHistory, type CanvasSnapshot } from "../editor/useHistory";
import type { EditorApi } from "../editor/types";
import type { DiagramFile } from "../model/types";
import { editorHarness } from "./editorHarness";

/** The editor with the canvas's real history, rendered. `last` is what the last render had. */
export function historyHarness(diagram: DiagramFile) {
  const last = {} as { api: EditorApi; state: CanvasSnapshot };
  const start = toFlow(diagram);
  function Canvas() {
    const [nodes, setNodes] = useState(start.nodes);
    const [edges, setEdges] = useState(start.edges);
    const [meta, setMeta] = useState(start.meta);
    const [{ deps }] = useState(() => editorHarness(diagram));
    const state = { meta, nodes, edges };
    const history = useHistory(state, (next) => {
      setNodes(next.nodes);
      setEdges(next.edges);
      setMeta(next.meta);
    });
    const port = { setNodes, setEdges, setMeta, setEditing: () => {}, getNodes: () => nodes, getEdges: () => edges };
    const api = useEditor({ ...deps, ...port, meta, history, documentKey: history.stateKey } as Parameters<
      typeof useEditor
    >[0]);
    useLayoutEffect(() => void Object.assign(last, { api, state }));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<ReactFlowProvider children={<Canvas />} />));
  return { last, unmount: () => act(() => root.unmount()) };
}
