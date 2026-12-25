import type { DiagramEdge, DiagramFile, DiagramNode, TimelineStep, TrafficProfile } from "../../model/types";

// Small builders the six starting diagrams share.

const COLUMN = 260;
const ROW = 150;

/** A part of the starting diagram, by column and row. */
export const part = (
  id: string,
  stencil: string,
  label: string,
  [column, row = 0]: readonly [number, number?],
  props?: Record<string, unknown>,
): DiagramNode => ({ id, stencil, label, x: column * COLUMN, y: row * ROW, ...(props ? { props } : {}) });

const line =
  (kind: DiagramEdge["kind"]) =>
  (from: string, to: string, props?: Record<string, unknown>): DiagramEdge => ({
    id: `${from}-${to}`,
    from,
    to,
    kind,
    ...(props ? { props } : {}),
  });
export const request = line("sync");
export const message = line("async");

export const system = (title: string, nodes: DiagramNode[], edges: DiagramEdge[]): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p4-w2" },
  title,
  nodes,
  edges,
});

export const steady = (node: string, ratePerSec: number, durationMs: number): TrafficProfile[] => [
  { id: "traffic", node, shape: { kind: "constant", ratePerSec, durationMs } },
];

/** A part that becomes `factor` times slower for a while. */
export const slowFor = (node: string, factor: 5 | 10, from: number, to: number): TimelineStep[] => [
  { atMs: from, action: { do: "fault", fault: { kind: "slow", node, factor } } },
  { atMs: to, action: { do: "fault", fault: { kind: "slow", node, factor: 1 } } },
];
