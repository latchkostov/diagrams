import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
} from "react";
import { useStoreApi } from "@xyflow/react";
import { t } from "../../i18n";
import type { EditorApi } from "../../editor/types";
import { GROUP_PREFIX, isGroupNode, type DiagramFlowEdge, type FlowNode } from "../types";
import type { SummaryControl } from "../../editor/types";
import { lockEditor, sayLocked } from "./lock";
import { reveal, type SummaryHost } from "./commands";
import { drawnKey, liveSummary, SummaryRun, type SummaryStore } from "./live";
import type { Summary } from "./project";

/** How far a press moves before it's a drag, in screen pixels. */
const DRAG = 4;
/** How long the pointer rests on a line before it says what it stands for, about a browser's own delay. */
const REST = 400;

interface Props {
  summary: Summary;
  control: SummaryControl;
  uncover(ids: readonly string[], groups?: readonly string[]): boolean;
  nodes: readonly FlowNode[];
  edges: readonly DiagramFlowEdge[];
  host: SummaryHost;
  /** With an editor: absent in a file or an embed, where nothing can be edited anyway. */
  editor?: EditorApi;
  wrapper: RefObject<HTMLDivElement | null>;
  /** Live is on. */
  live: boolean;
}

/** Runs while something is collapsed: holds the editor to what's drawn, and opens what someone goes to. */
export function SummaryLayer(props: Props) {
  const now = useRef(props);
  useLayoutEffect(() => {
    now.current = props;
  });
  const { editor, wrapper, nodes, edges, summary } = props;
  const expandAll = () => now.current.control.run("expand-all");

  // Something inside a card got selected without being gone to: Undo, Select similar. It opens, and comes into view.
  // Selected with its whole card (Undo of deleting one), it's the card that is meant.
  const picked = new Set(nodes.flatMap((n) => (n.selected ? [n.id] : [])));
  const inClosed = (id: string) => {
    const card = summary.cardOf.get(id);
    return card !== undefined && !picked.has(`group:${card}`);
  };
  const hidden = [
    ...nodes.filter((n) => n.selected && inClosed(n.id)),
    ...edges.filter((e) => e.selected && summary.drawnAs.get(e.id) !== e.id && [e.source, e.target].some(inClosed)),
  ];
  const opening = hidden.map((x) => x.id).join("\n");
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
    const { nodes, edges, uncover, host } = now.current;
    const wanted = [
      ...nodes.flatMap((n) => (n.selected ? [n.id] : [])),
      ...edges.flatMap((e) => (e.selected ? [e.source, e.target] : [])),
    ];
    // After this commit: it draws again before it returns.
    queueMicrotask(() => {
      uncover(opening.split("\n"));
      reveal(host.controller, wanted);
    });
  }, [opening]);

  useLayoutEffect(
    () =>
      editor &&
      lockEditor(editor, {
        summary: () => now.current.summary,
        nodes: () => now.current.nodes,
        open: (ids, groups) => void now.current.uncover(ids, groups),
        expandAll,
      }),
    [editor],
  );

  // For Live, while it runs (./live.ts).
  const store = useStoreApi();
  const [run] = useState(() => new SummaryRun());
  const key = drawnKey(summary);
  const drawn = useMemo(
    () => liveSummary(summary, run),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is all it reads of the summary
    [key, run],
  );
  useLayoutEffect(() => run.show(nodes, edges), [run, nodes, edges]);
  useLayoutEffect(() => {
    const put = (ldSummary?: typeof drawn) => store.setState({ ldSummary } as Partial<SummaryStore> as object);
    put(drawn);
    return () => put();
  }, [store, drawn]);
  const { live } = props;
  useEffect(() => (live ? () => run.clear() : undefined), [live, run]);
  // The simulation editor asks for a component, and this one is in here: its boundary opens, to pick it from.
  useEffect(() => {
    const root = store.getState().domNode;
    const pick = (e: MouseEvent) => {
      const card =
        root?.dataset.livePicking && e.target instanceof Element && e.target.closest(".react-flow__node-card");
      if (!card) return;
      e.stopPropagation();
      now.current.control.run("expand", card.getAttribute("data-id")!.slice(GROUP_PREFIX.length));
    };
    root?.addEventListener("click", pick, true);
    return () => root?.removeEventListener("click", pick, true);
  }, [store]);

  // A drag on something: nothing moves, and it says why.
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
    // A double-click adds something here, and there's no place to add it.
    const twice = (e: MouseEvent) => {
      if (!onPane(e)) return;
      e.stopPropagation();
      sayLocked(expandAll);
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
  return <LineTip wrapper={wrapper} edges={summary.edges} run={run} rate={live ? drawn.rate : undefined} />;
}

const onPane = (e: Event) => e.target instanceof Element && e.target.classList.contains("react-flow__pane");

/** The line for several connections at this point of the screen, by its stroke or its words: neither takes the pointer. */
function lineAt(root: Element, x: number, y: number): string | undefined {
  for (const label of root.querySelectorAll<HTMLElement>('.fe-label[data-edge^="rolled:"]')) {
    const r = label.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return label.dataset.edge;
  }
  for (const line of root.querySelectorAll(".is-rolled")) {
    // As wide as an ordinary connection is to the pointer.
    const stroke = line.querySelector<SVGGeometryElement>(".react-flow__edge-interaction");
    const toLine = stroke?.getScreenCTM()?.inverse();
    if (toLine && stroke!.isPointInStroke(new DOMPoint(x, y).matrixTransform(toLine)))
      return line.getAttribute("data-id") ?? undefined;
  }
  return undefined;
}

const RATE = "summary-line-rate";
/** By this point of the screen, towards the middle, where there's room. */
const beside = (x: number, y: number): CSSProperties => ({
  ...(x < innerWidth / 2 ? { left: x + 12 } : { right: innerWidth - x + 12 }),
  ...(y < innerHeight / 2 ? { top: y + 12 } : { bottom: innerHeight - y + 12 }),
});

/** What such a line stands for, once the pointer rests on it. */
function LineTip({
  wrapper,
  edges,
  run,
  rate,
}: {
  wrapper: Props["wrapper"];
  edges: readonly DiagramFlowEdge[];
  run: SummaryRun;
  /** In Live: messages a second on a line. */
  rate?(line: string): number | undefined;
}) {
  const [tip, setTip] = useState<{
    id: string;
    style: CSSProperties;
    /** With the keyboard on it. */ line?: Element;
  }>();
  useEffect(() => {
    const root = wrapper.current;
    if (!root) return;
    let over: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      over = undefined;
      setTip(undefined);
    };
    const move = (e: PointerEvent) => {
      const { clientX: x, clientY: y } = e;
      const id = e.pointerType !== "touch" && !e.buttons && onPane(e) ? lineAt(root, x, y) : undefined;
      if (id !== over) hide();
      over = id;
      if (!id) return;
      clearTimeout(timer);
      // Shown, it stays put while the pointer follows the line.
      timer = setTimeout(() => setTip((now) => now ?? { id, style: beside(x, y) }), REST);
    };
    // The keyboard's way to the same: on the line it goes to, and gone when it leaves. These lines never take the pointer.
    const focus = (e: FocusEvent) => {
      const line = e.target instanceof Element ? e.target.closest(".is-rolled") : null;
      const stroke = line?.querySelector<SVGGeometryElement>(".react-flow__edge-interaction");
      const toScreen = stroke?.getScreenCTM();
      if (!line || !stroke || !toScreen) return;
      const { x, y } = stroke.getPointAtLength(stroke.getTotalLength() / 2).matrixTransform(toScreen);
      hide();
      setTip({ id: line.getAttribute("data-id")!, style: beside(x, y), line });
    };
    const gone = ["pointerdown", "pointerleave", "wheel", "focusout"] as const;
    root.addEventListener("pointermove", move);
    root.addEventListener("focusin", focus);
    for (const type of gone) root.addEventListener(type, hide, { passive: true });
    // Any key, before what it does: that may be to go to a line.
    window.addEventListener("keydown", hide, true);
    return () => {
      clearTimeout(timer);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("focusin", focus);
      for (const type of gone) root.removeEventListener(type, hide);
      window.removeEventListener("keydown", hide, true);
    };
  }, [wrapper]);
  const id = tip?.id;
  const line = id ? edges.find((e) => e.id === id)?.data : undefined;
  // Dependencies carry no messages.
  const perSecond = useSyncExternalStore(run.subscribe, () => (id && !line?.relation ? rate?.(id) : undefined));
  const names = line?.names;
  const counted = perSecond !== undefined;
  const at = tip?.line;
  useEffect(() => {
    if (!at || !counted) return;
    const before = at.getAttribute("aria-describedby");
    at.setAttribute("aria-describedby", [RATE, before].filter(Boolean).join(" "));
    return () => (before ? at.setAttribute("aria-describedby", before) : at.removeAttribute("aria-describedby"));
  }, [at, counted]);
  // The line's accessible name says the same to a screen reader, and the rate describes it.
  return tip && names ? (
    <div className="node-tip sum-tip" style={tip.style} aria-hidden data-testid="summary-line-tip">
      {names}
      {perSecond !== undefined && (
        <div className="sum-rate" id={RATE} data-testid="summary-line-rate">
          {t("canvas.lineRate", { rate: perSecond < 10 ? Math.round(perSecond * 10) / 10 : Math.round(perSecond) })}
        </div>
      )}
    </div>
  ) : null;
}
