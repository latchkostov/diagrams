import { memo, useEffect, useState } from "react";
import type { EditorApi } from "../../editor/types";
import type { EditorRoom } from "../../editor/room";
import { withCatalogs } from "../../i18n/surfaces";
import { defineLazySurface } from "../../lib/lazySurface";
import { shownThreads } from "../../model/comments";
import type { CommentThread } from "../../model/types";
import type { DiagramFlowEdge, FlowNode } from "../types";
import { commentsPanel, useCommentsPanel } from "./panel";

export interface CommentsProps {
  comments: CommentThread[] | undefined;
  /** The document's own nodes and connections, whatever of them is drawn. */
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  editor: EditorApi;
  documentId: string;
  /** The room this is edited in: people comment under the name they have there. */
  room?: Pick<EditorRoom, "alias">;
  /** What's drawn in place of a thing (a flow id) while a boundary around it is collapsed. */
  drawnAs?: (flowId: string) => string;
}

const CommentsLayer = defineLazySurface<CommentsProps>({
  id: "canvas.comments",
  load: () =>
    withCatalogs(
      ["comments"],
      import("../../comments/CommentsLayer").then((m) => m.CommentsLayer),
    ),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});

/** The diagram's review comments. Nothing loads until there's an open one, or someone asks for them. */
export const CommentsHost = memo(function CommentsHost({ on, ...props }: CommentsProps & { on: boolean }) {
  const panel = useCommentsPanel();
  const [used, setUsed] = useState(false);
  const shown = shownThreads(props.comments);
  const unresolved = shown.filter((t) => !t.status?.resolved).length;
  useEffect(() => commentsPanel.sync(on, shown.length, unresolved), [on, shown.length, unresolved]);
  useEffect(() => () => commentsPanel.sync(false), []);
  // Once opened it stays, so what was typed and not sent keeps its marker.
  if (panel.open && !used) setUsed(true);
  return on && (unresolved || used || panel.list) ? <CommentsLayer key={props.documentId} {...props} /> : null;
});
