import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useNodesInitialized,
  useStore,
  useStoreApi,
  ViewportPortal,
  type EdgeTypes,
  type NodeTypes,
  type ReactFlowState,
} from "@xyflow/react";
import { useSettings } from "../harness/settings";
import { t } from "../i18n";
import { toFlow } from "../canvas/convert";
import { DiagramContext, type DiagramUi } from "../canvas/DiagramContext";
import { useStandaloneCamera } from "../canvas/camera/useStandaloneCamera";
import { DotGrid, ZoomVar } from "../canvas/chrome/CanvasControls";
import { EdgeMarkers, FlowEdge } from "../canvas/edges/FlowEdge";
import { useAllRoutes, useRoutingOptions } from "../canvas/edges/useEdgeRoute";
import type { EdgeRoute } from "../canvas/geometry/router";
import { pointAlong } from "../canvas/geometry/path";
import { canvasNodeTypes } from "../canvas/nodes/nodeTypes";
import { useShapeResize } from "../canvas/shapes/useShapeResize";
import { useCaptionContrast } from "../canvas/useCaptionContrast";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import type { Comparison, Entry, Status } from "./compare";
import { drawnTogether, markedOnCanvas, type Marked } from "./drawn";
import { statusWord } from "./exportText";
import { StatusBadge } from "./StatusBadge";

// Both versions drawn together, to look at: the canvas's own renderers with nothing to edit, select or save, and the
// changes marked in a layer over them.

const nodeTypes: NodeTypes = canvasNodeTypes;
const edgeTypes: EdgeTypes = { flow: FlowEdge };
/** Room around what a fit or a go-to shows, in px. */
const ROOM = 48;
const FIT = { padding: `${ROOM}px`, maxZoom: 1.25 } as const;

export interface StageHandle {
  goTo(id: string): void;
  fit(): void;
  zoom(direction: 1 | -1): void;
  viewport(): HTMLElement | null;
}

/** A comparison and which of its entries to mark (moves are left out until asked for): always from each other. */
export interface Drawing {
  comparison: Comparison;
  entries: readonly Entry[];
}

export interface CompareStageProps {
  drawing: Drawing;
  /** The canvas id of the entry being looked at. */
  selected?: string;
  /** Stable, or every step draws the diagram again. */
  onSelect(key: string): void;
  stageRef: RefObject<StageHandle | null>;
}

export function CompareStage({ drawing, selected, onSelect, stageRef }: CompareStageProps) {
  const { theme } = useSettings();
  const { comparison, entries } = drawing;
  const flow = useMemo(() => toFlow(drawnTogether(comparison)), [comparison]);
  const marked = useMemo(() => markedOnCanvas(comparison, entries), [comparison, entries]);
  const wrapper = useRef<HTMLDivElement>(null);
  const ghost = selected !== undefined && marked.get(selected)?.status === "removed" ? selected : undefined;
  useLayoutEffect(() => {
    // A removed card is under what took its place, until it's the one being looked at.
    if (ghost === undefined) return;
    const card = wrapper.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(ghost)}"]`);
    // Not a boundary or a zone: what they hold would be covered.
    if (!card || card.matches(".react-flow__node-boundary") || card.querySelector(".ann-zone")) return;
    card.setAttribute("data-forward", "");
    return () => card.removeAttribute("data-forward");
  }, [ghost, flow]);
  const ui = useMemo<DiagramUi>(
    () => ({
      theme,
      direction: flow.meta.direction ?? "LR",
      canvasColor: flow.meta.color,
      // Hides every affordance a card has: handles, "+" and hints.
      presenting: true,
      allDependencies: true,
      editing: null,
      setEditing: () => {},
      openEdgeMenu: () => {},
    }),
    [theme, flow],
  );
  return (
    <ReactFlowProvider>
      <DiagramContext.Provider value={ui}>
        <Stage flow={flow} marked={marked} onSelect={onSelect} stageRef={stageRef} wrapper={wrapper} />
        <Marks marked={marked} selected={selected} onSelect={onSelect} />
      </DiagramContext.Provider>
    </ReactFlowProvider>
  );
}

type Flow = ReturnType<typeof toFlow>;

/** Each thing's look by what happened to it. One that looks the same stays the same object, so it isn't drawn again. */
const look = <T extends { id: string; className?: string }>(items: T[], marked: ReadonlyMap<string, Marked>): T[] =>
  items.map((item) => {
    const status = marked.get(item.id)?.status;
    const className = status === "removed" ? "cmp-ghost" : status ? "" : "cmp-plain";
    return item.className === className ? item : { ...item, className };
  });

/** The drawing itself. It doesn't know which change is being looked at, so stepping leaves it as it is. */
const Stage = memo(function Stage({
  flow,
  marked,
  onSelect,
  stageRef,
  wrapper,
}: {
  flow: Flow;
  marked: ReadonlyMap<string, Marked>;
  onSelect(key: string): void;
  stageRef: RefObject<StageHandle | null>;
  wrapper: RefObject<HTMLDivElement | null>;
}) {
  const { theme } = useSettings();
  const [shown, setShown] = useState({ flow, marked });
  const [first] = useState(() => ({ nodes: look(flow.nodes, marked), edges: look(flow.edges, marked) }));
  const [nodes, setNodes, applyNodesChange] = useNodesState<FlowNode>(first.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<DiagramFlowEdge>(first.edges);
  if (shown.flow !== flow || shown.marked !== marked) {
    setShown({ flow, marked });
    // The same drawing keeps what React Flow measured. Another one replaces it, whatever its things are called.
    const same = shown.flow === flow;
    setNodes((was) => look(same ? was : flow.nodes, marked));
    setEdges((was) => look(same ? was : flow.edges, marked));
  }
  const onNodesChange = useShapeResize(applyNodesChange);
  useCaptionContrast(wrapper, nodes, theme, flow.meta.color);
  const camera = useStandaloneCamera(ROOM);
  const { controller } = camera;
  useEffect(() => {
    stageRef.current = {
      goTo: (id) => controller.goTo(id),
      fit: () => controller.dispatch({ type: "fit", reason: "command" }),
      zoom: (direction) => controller.zoomByHand((zoom) => zoom * (direction > 0 ? 1.25 : 0.8), 150),
      viewport: () => wrapper.current?.querySelector<HTMLElement>(".react-flow__viewport") ?? null,
    };
    return () => {
      stageRef.current = null;
    };
  }, [stageRef, controller, wrapper]);
  // Another drawing starts in full view, once it's measured (the store has it before this runs).
  const store = useStoreApi();
  const measured = useNodesInitialized();
  const fitted = useRef(flow);
  useEffect(() => {
    if (fitted.current === flow || !store.getState().nodesInitialized) return;
    fitted.current = flow;
    controller.dispatch({ type: "fit", reason: "command" });
  }, [flow, measured, store, controller]);
  const pick = useCallback(
    (_: unknown, item: { id: string }) => {
      const entry = marked.get(item.id)?.entry;
      if (entry) onSelect(entry.key);
    },
    [marked, onSelect],
  );

  return (
    <div className="cmp-canvas canvas-wrap" data-testid="compare-canvas" ref={wrapper}>
      <EdgeMarkers />
      <ReactFlow<FlowNode, DiagramFlowEdge>
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={pick}
        onEdgeClick={pick}
        onMoveStart={camera.onMoveStart}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        colorMode={theme}
        fitView
        fitViewOptions={FIT}
        minZoom={0.05}
        maxZoom={2.5}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        elevateNodesOnSelect={false}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        disableKeyboardA11y
        connectionMode={ConnectionMode.Loose}
        attributionPosition="bottom-center"
      >
        <ZoomVar host={wrapper} />
        <DotGrid />
      </ReactFlow>
    </div>
  );
});

// ---------------------------------------------------------------- the marks

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Mark {
  id: string;
  key: string;
  name: string;
  status: Status;
  /** Around a component, boundary or annotation… */
  box?: Box;
  /** …or along a connection. */
  path?: string;
  badge: { x: number; y: number };
  /** Where it was before it moved. */
  from?: Box;
}

function findMarks(
  s: ReactFlowState,
  routes: ReadonlyMap<string, EdgeRoute>,
  marked: ReadonlyMap<string, Marked>,
): Mark[] {
  const out: Mark[] = [];
  for (const [id, { entry, status, from }] of marked) {
    const base = { id, key: entry.key, name: entry.name, status };
    const n = s.nodeLookup.get(id);
    if (n) {
      const width = n.measured.width ?? n.width;
      const height = n.measured.height ?? n.height;
      if (!width || !height) continue;
      const { x, y } = n.internals.positionAbsolute;
      out.push({
        ...base,
        box: { x, y, width, height },
        badge: { x: x + width, y },
        from: from && { x: from.x, y: from.y, width: from.width ?? width, height: from.height ?? height },
      });
      continue;
    }
    const route = routes.get(id);
    if (!route?.points.length) continue;
    const middle = pointAlong(route.points, 0.5).point;
    // Beside the connection's own label, not on it.
    out.push({
      ...base,
      path: route.path,
      badge: route.label
        ? { x: route.label.x + route.label.width / 2, y: route.label.y - route.label.height / 2 }
        : middle,
    });
  }
  return out;
}

const sameBox = (a: Box | undefined, b: Box | undefined) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
const sameMarks = (a: Mark[], b: Mark[]) =>
  a.length === b.length &&
  a.every((m, i) => {
    const o = b[i];
    return (
      m.key === o.key &&
      m.status === o.status &&
      m.path === o.path &&
      m.badge.x === o.badge.x &&
      m.badge.y === o.badge.y &&
      sameBox(m.box, o.box) &&
      sameBox(m.from, o.from)
    );
  });

const place = ({ x, y, width, height }: Box) => ({ transform: `translate(${x}px, ${y}px)`, width, height });

const middle = (b: Box) => `${b.x + b.width / 2} ${b.y + b.height / 2}`;

function Line({ mark: m, testId }: { mark: Mark; testId?: string }) {
  return (
    <g data-status={m.status}>
      {m.path && <path className="cmp-line" d={m.path} vectorEffect="non-scaling-stroke" data-testid={testId} />}
      {m.from && m.box && (
        <path className="cmp-moved" d={`M${middle(m.from)}L${middle(m.box)}`} vectorEffect="non-scaling-stroke" />
      )}
    </g>
  );
}

function Pin({ mark: m, onSelect }: { mark: Mark; onSelect?(key: string): void }) {
  const className = m.box ? "cmp-pin" : "cmp-pin is-line";
  const style = {
    transform: `translate(${m.badge.x}px, ${m.badge.y}px) scale(calc(var(--pin) / var(--rf-zoom-exact, 1))) translate(-10px, -14px)`,
  };
  if (!onSelect)
    return (
      <span className={className} style={style}>
        <StatusBadge status={m.status} />
      </span>
    );
  const label = t("compare.line", { setting: statusWord(m.status), change: m.name });
  return (
    <button
      type="button"
      // The list beside the canvas is the keyboard's and a screen reader's way to the same change.
      tabIndex={-1}
      className={className}
      style={style}
      aria-label={label}
      title={label}
      onClick={() => onSelect(m.key)}
      data-testid={`compare-pin-${m.id}`}
    >
      <StatusBadge status={m.status} />
    </button>
  );
}

const Outlines = ({ mark: m }: { mark: Mark }) => (
  <>
    {m.from && <span className="cmp-outline cmp-from" style={place(m.from)} />}
    {m.box && <span className="cmp-outline" style={place(m.box)} />}
  </>
);

/** Every change's mark. Which one is being looked at is drawn over them, so a step leaves these alone. */
const AllMarks = memo(function AllMarks({ marks, onSelect }: { marks: readonly Mark[]; onSelect(key: string): void }) {
  // Last is on top: what's removed goes under what is there now, its sign too.
  const ordered = [...marks].sort((a, b) => Number(b.status === "removed") - Number(a.status === "removed"));
  return (
    <div className="cmp-marks" data-testid="compare-marks">
      <svg className="cmp-lines" aria-hidden>
        {ordered.map((m) => (
          <Line key={m.key} mark={m} testId={`compare-line-${m.id}`} />
        ))}
      </svg>
      {ordered.map((m) => (
        <div key={m.key} className="cmp-mark" data-status={m.status} data-testid={`compare-mark-${m.id}`}>
          <Outlines mark={m} />
          <Pin mark={m} onSelect={onSelect} />
        </div>
      ))}
    </div>
  );
});

function Marks({
  marked,
  selected,
  onSelect,
}: {
  marked: ReadonlyMap<string, Marked>;
  selected?: string;
  onSelect(key: string): void;
}) {
  const routes = useAllRoutes(useRoutingOptions());
  const marks = useStore(
    useCallback((s: ReactFlowState) => findMarks(s, routes, marked), [routes, marked]),
    sameMarks,
  );
  const current = marks.find((m) => m.id === selected);
  return (
    <ViewportPortal>
      <AllMarks marks={marks} onSelect={onSelect} />
      {current && (
        <div className="cmp-marks is-current" aria-hidden data-testid="compare-current" data-id={current.id}>
          <svg className="cmp-lines">
            <Line mark={current} />
          </svg>
          <div className="cmp-mark" data-status={current.status}>
            <Outlines mark={current} />
            <Pin mark={current} />
          </div>
        </div>
      )}
    </ViewportPortal>
  );
}
