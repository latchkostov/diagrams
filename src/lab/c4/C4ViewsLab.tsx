import "./c4.css";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  Handle,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useStoreApi,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import { Icon } from "../../components/Icon";
import { StencilIcon } from "../../components/StencilIcon";
import { getStencil } from "../../stencils/registry";
import { DiagramContext } from "../../canvas/DiagramContext";
import { EdgeMarkers, FlowEdge } from "../../canvas/edges/FlowEdge";
import { SIDES, sidePosition } from "../../canvas/edges/routing";
import { edgeToFlow, groupToFlow, nodeToFlow } from "../../canvas/convert";
import { canvasNodeTypes } from "../../canvas/nodes/nodeTypes";
import { resolveGroupTone } from "../../canvas/groupTones";
import { useSettings } from "../../harness/settings";
import { formatCount, formatRate } from "../../live/format";
import type { DiagramFile } from "../../model/types";
import type { Particle, SimEngine, SimSnapshot } from "../../sim/types";
import { loadCreateEngine } from "../scenarioRunner";
import { C4_DIAGRAMS, C4_OUTAGE } from "./c4Fixture";
import { CARD_ID, collapseAll, summarize, type Summary, type SummaryLayout, type SystemCard } from "./rollup";

// Prototype for docs/design-review/2026-12-24-c4-views-plan.md. Rough on purpose, and only in the Lab.

/** What a card says while Live runs: what crosses its border, and what's wrong inside. */
interface CardLive {
  in: number;
  out: number;
  trouble: { text: string; down: boolean }[];
}

type SystemNode = Node<{ card: SystemCard; live?: CardLive; toggle: (id: string) => void }, "system">;

const SystemCardNode = memo(function SystemCardNode({ data: { card, live, toggle } }: NodeProps<SystemNode>) {
  const { group, members } = card;
  const kinds = [...new Set(members.map((n) => n.stencil))];
  const worst = live?.trouble[0];
  return (
    <div
      className="c4-card"
      data-testid={`system-${group.id}`}
      data-trouble={worst ? (worst.down ? "down" : "waiting") : undefined}
      style={{ "--tone": resolveGroupTone(group.tone) } as React.CSSProperties}
    >
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={sidePosition[side]} isConnectable={false} />
      ))}
      <div className="c4-name">{group.label}</div>
      <div className="c4-inside">
        {kinds.slice(0, 4).map((stencil) => (
          <StencilIcon key={stencil} stencil={getStencil(stencil)} size={18} />
        ))}
        <span>{members.length === 1 ? "1 component" : `${members.length} components`}</span>
      </div>
      {live && (
        <div className="c4-live" data-testid={`system-live-${group.id}`}>
          {worst ? (
            <strong>
              {worst.text}
              {live.trouble.length > 1 ? ` +${live.trouble.length - 1}` : ""}
            </strong>
          ) : (
            <span>
              {[live.in && `${formatRate(live.in)} in`, live.out && `${formatRate(live.out)} out`]
                .filter(Boolean)
                .join(" · ") || "Quiet"}
            </span>
          )}
        </div>
      )}
      <button
        type="button"
        className="c4-toggle nodrag nopan"
        title="Expand"
        aria-label={`Expand ${group.label}`}
        data-testid={`system-expand-${group.id}`}
        onClick={() => toggle(group.id)}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
});

const nodeTypes: NodeTypes = { ...canvasNodeTypes, system: SystemCardNode };
const edgeTypes: EdgeTypes = { flow: FlowEdge };

export interface C4LabProps {
  diagram: string;
  layout: SummaryLayout;
  /** Boundaries open at the start; "all" collapses nothing. */
  open: string;
  live: boolean;
  outage: boolean;
}

export function C4ViewsLab(props: C4LabProps) {
  return (
    <ReactFlowProvider key={JSON.stringify(props)}>
      <Stage {...props} />
    </ReactFlowProvider>
  );
}

/** Screen pixels kept clear around a boundary that was just opened. */
const EDGE = 24;

const placeOf = (s: Summary, id: string) => s.cards.find((c) => c.group.id === id) ?? s.frames.find((g) => g.id === id);

function moved(s: Summary, by: { x: number; y: number }): Summary {
  if (!by.x && !by.y) return s;
  const at = <T extends { x: number; y: number }>(v: T): T => ({ ...v, x: v.x + by.x, y: v.y + by.y });
  return { ...s, cards: s.cards.map(at), frames: s.frames.map(at), nodes: s.nodes.map(at) };
}

function startCollapsed(d: DiagramFile, open: string): Set<string> {
  if (open === "all") return new Set();
  const all = collapseAll(d);
  return new Set(open === "first" ? all.slice(1) : all);
}

function Stage({ diagram: key, layout, open, live, outage }: C4LabProps) {
  const diagram = C4_DIAGRAMS[key];
  const { theme } = useSettings();
  const [collapsed, setCollapsed] = useState(() => startCollapsed(diagram, open));
  // What was clicked stays where it is on screen; everything else moves around it. (The Lab shifts the drawing;
  // the canvas would dispatch a camera event, because only its controller moves the viewport.)
  const store = useStoreApi();
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const plain = useMemo(() => summarize(diagram, collapsed, layout), [diagram, collapsed, layout]);
  const summary = useMemo(() => moved(plain, shift), [plain, shift]);
  const { cards: liveCards, snapshot } = useRun(diagram, summary, live, outage ? C4_OUTAGE[key] : undefined);

  const toggle = useCallback(
    (id: string) => {
      const next = new Set(collapsed);
      if (!next.delete(id)) next.add(id);
      const was = placeOf(summary, id);
      const now = placeOf(summarize(diagram, next, layout), id);
      if (was && now) {
        // Opened past the edge of the screen: move it in, as far as it goes without hiding where it starts.
        const { transform, width, height } = store.getState();
        const into = (start: number, size: number, pan: number, room: number) => {
          const [from, to] = [(EDGE - pan) / transform[2], (room - EDGE - pan) / transform[2]];
          return Math.max(from, Math.min(start, to - size));
        };
        setShift({
          x: into(was.x, now.width, transform[0], width) - now.x,
          y: into(was.y, now.height, transform[1], height) - now.y,
        });
      }
      setCollapsed(next);
    },
    [collapsed, diagram, layout, store, summary],
  );

  const nodes = useMemo<Node[]>(
    () => [
      ...summary.frames.map(groupToFlow),
      ...summary.nodes.map(nodeToFlow),
      ...summary.cards.map((card): SystemNode => ({
        id: CARD_ID + card.group.id,
        type: "system",
        position: { x: card.x, y: card.y },
        width: card.width,
        height: card.height,
        ariaLabel: `${card.group.label}, collapsed boundary, ${card.members.length} components`,
        data: { card, live: liveCards?.get(card.group.id), toggle },
      })),
    ],
    [summary, liveCards, toggle],
  );
  const edges = useMemo<Edge[]>(
    () =>
      summary.edges.map((e) => ({
        ...edgeToFlow(e),
        ...("members" in e && e.members.length > 1 ? { className: "c4-many" } : {}),
      })),
    [summary],
  );
  const base = useContext(DiagramContext);
  const ui = useMemo(() => ({ ...base, theme, direction: diagram.direction ?? "LR" }), [base, theme, diagram]);
  const every = useMemo(() => collapseAll(diagram), [diagram]);
  // A new key mounts the canvas again, which fits it.
  const [shown, setShown] = useState(0);
  const show = (next: Set<string>) => {
    setShift({ x: 0, y: 0 });
    setCollapsed(next);
    setShown(shown + 1);
  };

  return (
    <DiagramContext.Provider value={ui}>
      <div className="lab-canvas-wrap c4-stage">
        <div className="lab-canvas" data-testid="lab-c4">
          <EdgeMarkers />
          <ReactFlow
            key={shown}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            colorMode={theme}
            fitView
            fitViewOptions={{ padding: 0.12, maxZoom: 1.25 }}
            minZoom={0.05}
            maxZoom={2.5}
            zoomOnDoubleClick={false}
            nodesConnectable={false}
            nodesDraggable={false}
            connectionMode={ConnectionMode.Loose}
            attributionPosition="bottom-center"
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.3} color="var(--dot)" />
            <Controls showInteractive={false} position="bottom-left" />
            <ViewportPortal>
              {summary.frames
                .filter((g) => every.includes(g.id))
                .map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="c4-toggle c4-close nodrag nopan"
                    style={{ transform: `translate(${g.x + g.width - 44}px, ${g.y + 12}px)` }}
                    title="Collapse"
                    aria-label={`Collapse ${g.label}`}
                    data-testid={`system-collapse-${g.id}`}
                    onClick={() => toggle(g.id)}
                  >
                    <span aria-hidden>–</span>
                  </button>
                ))}
              {live && <Dots particles={snapshot} drawnAs={summary.drawnAs} />}
            </ViewportPortal>
          </ReactFlow>
        </div>
        <div className="c4-bar">
          <button type="button" className="btn" data-testid="c4-collapse-all" onClick={() => show(new Set(every))}>
            Collapse all
          </button>
          <button type="button" className="btn" data-testid="c4-expand-all" onClick={() => show(new Set())}>
            Expand all
          </button>
          <span className="mono" data-testid="c4-stats">
            {summary.cards.length} systems · {summary.nodes.length} components · {summary.edges.length} lines
          </span>
        </div>
      </div>
    </DiagramContext.Provider>
  );
}

type Latest = { current: SimSnapshot | null };

/** One engine over the whole diagram, whatever is collapsed: collapsing must not restart or change the run. */
function useRun(diagram: DiagramFile, summary: Summary, live: boolean, down: string | undefined) {
  const [cards, setCards] = useState<Map<string, CardLive>>();
  const snapshot = useRef<SimSnapshot | null>(null);
  const shown = useRef(summary);
  useEffect(() => {
    shown.current = summary;
  }, [summary]);
  useEffect(() => {
    if (!live) return;
    let frame = 0;
    let stopped = false;
    void loadCreateEngine().then((create) => {
      if (!create || stopped) return;
      const engine: SimEngine = create({ seed: 1 });
      engine.load(diagram);
      engine.setTraffic(true);
      for (let i = 0; i < 300; i++) engine.step(20);
      if (down) engine.setNodeStatus(down, "down");
      let last = performance.now();
      let before = engine.snapshot();
      const tick = (now: number) => {
        engine.step(Math.min(50, now - last));
        last = now;
        const snap = engine.snapshot();
        snapshot.current = snap;
        if (snap.time - before.time >= 1000) {
          setCards(readCards(diagram, shown.current, before, snap));
          before = snap;
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, [diagram, live, down]);
  return { cards, snapshot };
}

function readCards(d: DiagramFile, s: Summary, before: SimSnapshot, now: SimSnapshot): Map<string, CardLive> {
  const seconds = (now.time - before.time) / 1000;
  return new Map(
    s.cards.map(({ group, members }) => {
      const inside = new Set(members.map((n) => n.id));
      const rate = (crosses: (from: boolean, to: boolean) => boolean) =>
        d.edges
          .filter((e) => crosses(inside.has(e.from), inside.has(e.to)))
          .reduce((sum, e) => sum + (now.edges[e.id]?.delivered ?? 0) - (before.edges[e.id]?.delivered ?? 0), 0) /
        seconds;
      const trouble = members.flatMap((n) => {
        const state = now.nodes[n.id];
        if (!state) return [];
        if (state.status === "down") return [{ text: `${n.label} is down`, down: true }];
        if (state.backlog >= 10) return [{ text: `${n.label}: ${formatCount(state.backlog)} waiting`, down: false }];
        return [];
      });
      trouble.sort((a, b) => Number(b.down) - Number(a.down));
      return [group.id, { in: rate((from, to) => !from && to), out: rate((from, to) => from && !to), trouble }];
    }),
  );
}

/** Particles on the lines that are drawn; one travelling inside a collapsed boundary isn't shown. */
function Dots({ particles, drawnAs }: { particles: Latest; drawnAs: Map<string, string> }) {
  const canvas = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const svg = canvas.current;
      if (!svg) return;
      const dots: string[] = [];
      for (const p of particles.current?.particles ?? []) {
        const at = pointOf(p, drawnAs.get(p.edgeId));
        if (at)
          dots.push(`<circle cx="${at.x}" cy="${at.y}" r="5" fill="${CSS.escape(p.color).replace("\\#", "#")}"/>`);
      }
      svg.innerHTML = dots.join("");
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [particles, drawnAs]);
  return <svg ref={canvas} className="c4-dots" aria-hidden />;
}

function pointOf(p: Particle, line: string | undefined): DOMPoint | null {
  if (line === undefined) return null;
  const path = document.querySelector<SVGPathElement>(
    `[data-testid="lab-c4"] .react-flow__edge[data-id="${CSS.escape(line)}"] .react-flow__edge-path`,
  );
  if (!path) return null;
  const back = p.kind === "reply" || p.kind === "retry";
  return path.getPointAtLength(path.getTotalLength() * (back ? 1 - p.progress : p.progress));
}
