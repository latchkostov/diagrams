import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useStoreApi } from "@xyflow/react";
import type { EditorApi } from "../../editor/types";
import { isGroupNode, type DiagramFlowEdge, type FlowNode } from "../types";
import type { SummaryControl } from "../../editor/types";
import { lockEditor, sayLocked } from "./lock";
import { reveal, type SummaryHost } from "./commands";
import type { Summary } from "./project";

/** How far a press moves before it's a drag, in screen pixels. */
const DRAG = 4;

interface Props {
  summary: Summary;
  control: SummaryControl;
  nodes: readonly FlowNode[];
  edges: readonly DiagramFlowEdge[];
  host: SummaryHost;
  /** With an editor: absent in a file or an embed, where nothing can be edited anyway. */
  editor?: EditorApi;
  wrapper: RefObject<HTMLDivElement | null>;
}

/** Runs while something is collapsed: holds the editor to what's drawn, and opens what someone goes to. */
export function SummaryLayer(props: Props) {
  const now = useRef(props);
  useLayoutEffect(() => {
    now.current = props;
  });
  const { editor, wrapper, nodes, edges, summary } = props;
  const expandAll = () => now.current.control.run("expand-all");

  // Something inside a card got selected: Undo, Ctrl+K, a finding. It opens, and comes into view.
  // Selected with its whole card (Undo of deleting one), it's the card that is meant.
  const picked = new Set(nodes.flatMap((n) => (n.selected ? [n.id] : [])));
  const inClosed = (id: string) => {
    const card = summary.cardOf.get(id);
    return card !== undefined && !picked.has(`group:${card}`);
  };
  const hidden = [
    ...nodes.flatMap((n) => (n.selected && inClosed(n.id) ? summary.hiddenBy(n.id) : [])),
    ...edges.flatMap((e) =>
      e.selected && summary.drawnAs.get(e.id) !== e.id && [e.source, e.target].some(inClosed)
        ? [e.source, e.target].flatMap(summary.hiddenBy)
        : [],
    ),
  ];
  const opening = [...new Set(hidden)].join("\n");
  const covered = nodes.some((n) => n.selected && summary.cardOf.has(n.id) && !inClosed(n.id));
  useEffect(() => {
    if (!covered || opening) return;
    const { nodes, edges, summary, host } = now.current;
    const shown = nodes.filter((n) => n.selected && !summary.cardOf.has(n.id));
    host.editor.select({
      nodeIds: shown.filter((n) => !isGroupNode(n)).map((n) => n.id),
      groupIds: shown.filter(isGroupNode).map((n) => n.data.groupId),
      edgeIds: edges
        .filter((e) => e.selected && ![e.source, e.target].some((id) => summary.cardOf.has(id)))
        .map((e) => e.id),
    });
  }, [covered, opening]);
  useEffect(() => {
    if (!opening) return;
    const { control, host } = now.current;
    control.run("expand", ...opening.split("\n"));
    const { nodes, edges } = now.current;
    const wanted = [
      ...nodes.flatMap((n) => (n.selected ? [n.id] : [])),
      ...edges.flatMap((e) => (e.selected ? [e.source, e.target] : [])),
    ];
    requestAnimationFrame(() => reveal(host.controller, wanted));
  }, [opening]);

  useLayoutEffect(
    () =>
      editor &&
      lockEditor(editor, {
        summary: () => now.current.summary,
        nodes: () => now.current.nodes,
        open: (ids) => {
          const { hiddenBy, cardOf } = now.current.summary;
          const cards = new Set(
            ids.flatMap((id) => [id, `group:${id}`].filter((x) => cardOf.has(x)).flatMap(hiddenBy)),
          );
          if (cards.size) now.current.control.run("expand", ...cards);
        },
        expandAll,
      }),
    [editor],
  );

  // For the lines' strength in summary.css.
  useLayoutEffect(() => {
    const root = wrapper.current;
    root?.setAttribute("data-summary", "");
    return () => root?.removeAttribute("data-summary");
  }, [wrapper]);

  // A drag on something: nothing moves, and it says why.
  const store = useStoreApi();
  useEffect(() => {
    const root = wrapper.current;
    if (!root || !editor) return;
    let from: { x: number; y: number } | undefined;
    const down = (e: PointerEvent) => {
      const on = e.target instanceof Element && e.target.closest(".react-flow__node");
      from =
        on && e.button === 0 && !(e.target as Element).closest("button") ? { x: e.clientX, y: e.clientY } : undefined;
    };
    const move = (e: PointerEvent) => {
      if (!from || !e.buttons || Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG) return;
      from = undefined;
      if (!store.getState().paneDragging) sayLocked(expandAll);
    };
    // A double-click adds something here, or names the one connection a line stands for: it's neither.
    const twice = (e: MouseEvent) => {
      const on = e.target instanceof Element ? e.target : null;
      const pane = on?.classList.contains("react-flow__pane");
      if (!pane && !on?.closest(".is-rolled, [data-edge^='rolled:']")) return;
      e.stopPropagation();
      if (pane) sayLocked(expandAll);
    };
    root.addEventListener("pointerdown", down);
    root.addEventListener("pointermove", move);
    root.addEventListener("dblclick", twice, true);
    return () => {
      root.removeEventListener("dblclick", twice, true);
      root.removeEventListener("pointerdown", down);
      root.removeEventListener("pointermove", move);
    };
  }, [editor, wrapper, store]);
  return null;
}
