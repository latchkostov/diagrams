import { memo, useEffect, useSyncExternalStore } from "react";
import type { EditorApi } from "../../editor/types";
import type { EditorRoom } from "../../editor/room";
import { withCatalogs } from "../../i18n/surfaces";
import { defineLazySurface } from "../../lib/lazySurface";
import { shownThreads } from "../../model/comments";
import type { CommentThread } from "../../model/types";
import type { Summary } from "../summary/project";
import type { DiagramFlowEdge, FlowNode } from "../types";
import { commentsPanel, useCommentsUsed } from "./panel";

export interface CommentsProps {
  comments: CommentThread[] | undefined;
  /**
   * The document's own nodes and connections, whatever of them is drawn. None until there are comments or one is begun:
   * they change with every key typed in a name, and a diagram without comments has no work with them.
   */
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  editor: EditorApi;
  documentId: string;
  /** The room this is edited in: people comment under the name they have there. */
  room?: Pick<EditorRoom, "alias" | "canEdit" | "presence">;
  /** What's drawn while boundaries are collapsed. */
  summary?: Pick<Summary, "cardOf" | "drawnAs"> | null;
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

const never = () => () => {};

/** The diagram's review comments. Nothing loads until there's an open one, or someone asks for them. */
export const CommentsHost = memo(function CommentsHost({ on, ...props }: CommentsProps & { on: boolean }) {
  // What was typed here and not sent counts too, also after coming back.
  const used = useCommentsUsed();
  const { room, documentId } = props;
  const write = useSyncExternalStore(room?.presence?.subscribe ?? never, () => room?.canEdit !== false);
  const shown = shownThreads(props.comments);
  const unresolved = shown.filter((t) => !t.status?.resolved).length;
  useEffect(() => {
    commentsPanel.sync(on, documentId, write, shown.length, unresolved);
  }, [on, documentId, write, shown.length, unresolved]);
  useEffect(() => () => commentsPanel.sync(false), []);
  return on && (unresolved || used) ? <CommentsLayer {...props} /> : null;
});
