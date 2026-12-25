import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useStore,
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

export interface CompareStageProps {
  comparison: Comparison;
  /** The entries to mark (moves are left out until asked for). */
  entries: readonly Entry[];
  /** The canvas id of the entry being looked at. */
  selected?: string;
  onSelect(key: string): void;
  stageRef: RefObject<StageHandle | null>;
}

export function CompareStage(props: CompareStageProps) {
  return (
    <ReactFlowProvider>
      <Stage {...props} />
    </ReactFlowProvider>
  );
}

function Stage({ comparison, entries, selected, onSelect, stageRef }: CompareStageProps) {
  const { theme } = useSettings();
  const wrapper = useRef<HTMLDivElement>(null);
  const flow = useMemo(() => toFlow(drawnTogether(comparison)), [comparison]);
  const marked = useMemo(() => markedOnCanvas(comparison, entries), [comparison, entries]);
  const look = <T extends { id: string }>(items: T[]): T[] =>
    items.map((item) => {
      const status = marked.get(item.id)?.status;
      return { ...item, className: status === "removed" ? "cmp-ghost" : status ? "" : "cmp-plain" };
    });
  const [nodes, setNodes, applyNodesChange] = useNodesState<FlowNode>(look(flow.nodes));
  const [edges, setEdges, onEdgesChange] = useEdgesState<DiagramFlowEdge>(look(flow.edges));
  const [shown, setShown] = useState(marked);
  if (shown !== marked) {
    // The same drawing (CompareView remounts it for another comparison): only which things are marked changed.
    setShown(marked);
    setNodes(look);
    setEdges(look);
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
  }, [stageRef, controller]);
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
  // Stable, so stepping from change to change doesn't draw three hundred components again.
  const latest = useRef({ marked, onSelect });
  useLayoutEffect(() => {
    latest.current = { marked, onSelect };
  });
  const pick = useCallback((_: unknown, item: { id: string }) => {
    const entry = latest.current.marked.get(item.id)?.entry;
    if (entry) latest.current.onSelect(entry.key);
  }, []);

  return (
    <DiagramContext.Provider value={ui}>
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
          <Marks marked={marked} selected={selected} onSelect={onSelect} />
        </ReactFlow>
      </div>
    </DiagramContext.Provider>
  );
}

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
  const marks = useStore((s: ReactFlowState) => findMarks(s, routes, marked), sameMarks);
  // Last is on top: boundaries under what they hold, the one being looked at over everything.
  const ordered = useMemo(
    () => [...marks].sort((a, b) => Number(a.id === selected) - Number(b.id === selected)),
    [marks, selected],
  );
  return (
    <ViewportPortal>
      <div className="cmp-marks" data-testid="compare-marks">
        <svg className="cmp-lines" aria-hidden>
          {ordered.map((m) => (
            <g key={m.key} data-status={m.status} className={m.id === selected ? "is-current" : undefined}>
              {m.path && <path className="cmp-line" d={m.path} vectorEffect="non-scaling-stroke" />}
              {m.from && m.box && (
                <path
                  className="cmp-moved"
                  d={`M${m.from.x + m.from.width / 2} ${m.from.y + m.from.height / 2}L${m.box.x + m.box.width / 2} ${m.box.y + m.box.height / 2}`}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          ))}
        </svg>
        {ordered.map((m) => (
          <div
            key={m.key}
            className={`cmp-mark${m.id === selected ? " is-current" : ""}`}
            data-status={m.status}
            data-testid={`compare-mark-${m.id}`}
          >
            {m.from && <span className="cmp-outline cmp-from" style={place(m.from)} />}
            {m.box && <span className="cmp-outline" style={place(m.box)} />}
            <button
              type="button"
              // The list beside the canvas is the keyboard's and a screen reader's way to the same change.
              tabIndex={-1}
              className={m.box ? "cmp-pin" : "cmp-pin is-line"}
              style={{
                transform: `translate(${m.badge.x}px, ${m.badge.y}px) scale(calc(var(--pin) / var(--rf-zoom-exact, 1))) translate(-10px, -14px)`,
              }}
              aria-label={t("compare.line", { setting: statusWord(m.status), change: m.name })}
              title={t("compare.line", { setting: statusWord(m.status), change: m.name })}
              onClick={() => onSelect(m.key)}
              data-testid={`compare-pin-${m.id}`}
            >
              <StatusBadge status={m.status} />
            </button>
          </div>
        ))}
      </div>
    </ViewportPortal>
  );
}
