// Pure TypeScript contract shared by the editor, tool adapters and Node consumers.
import type { DiagramEdge, DiagramFile, DiagramGroup, EdgeRelation, MetricField, Side } from "../model/types";
import type { RelationChange } from "../stencils/relations";
import type { PatternId } from "../patterns/catalog";

export type Ref = string;
export type LayoutMode = "auto" | "full" | "none";
export type NodeProps = Record<string, unknown>;
export type DiagramOp =
  | { op: "add_node"; kind: string; label: string; sublabel?: string; key?: string; in?: Ref; props?: NodeProps }
  | {
      op: "connect";
      from: Ref;
      to: Ref;
      label?: string;
      kind?: "async" | "sync";
      /** Absent: infer from the stencils, as in the editor. An explicit flow carries traffic. */
      relation?: EdgeRelation;
      fromSide?: Side;
      toSide?: Side;
      key?: string;
    }
  | {
      op: "update";
      target: Ref;
      label?: string;
      sublabel?: string | null;
      kind?: string;
      in?: Ref | null;
      props?: NodeProps;
      members?: Ref[];
      tone?: DiagramGroup["tone"];
      /** Boundaries: shown as one card. How this person sees the diagram, not a change to it. */
      collapsed?: boolean;
      fromSide?: Side | null;
      toSide?: Side | null;
      route?: "auto";
    }
  | { op: "remove"; targets: Ref[] }
  | { op: "insert_between"; from: Ref; to: Ref; kind: string; label: string; sublabel?: string; key?: string }
  /** `from` alone: it follows that node. With `to`: it goes on their connection. Neither: it stands by itself. */
  | { op: "add_pattern"; pattern: PatternId; from?: Ref; to?: Ref; key?: string }
  | {
      op: "add_boundary";
      label: string;
      members: Ref[];
      tone?: DiagramGroup["tone"];
      collapsed?: boolean;
      key?: string;
    }
  | { op: "add_note"; text: string; style?: "note" | "text"; near?: Ref; key?: string }
  | {
      op: "set_meta";
      title?: string;
      description?: string;
      direction?: "LR" | "TB";
      /** Request routing: the diagram's complete request routes (a replacement, validated against the whole batch). */
      requestRoutes?: import("../model/requestRouting").RequestRoute[];
      /** Prices the person gave, for the monthly cost hints; null removes them all. */
      prices?: import("../model/prices").DiagramPrices | null;
    };
export interface ApplyOpsOptions {
  layout?: LayoutMode;
  dryRun?: boolean;
}
export interface Candidate {
  id: string;
  label: string;
  stencil?: string;
}
export interface AiError {
  ref?: string;
  i: number;
  error: string;
  candidates?: Candidate[];
  hint?: string;
}
export interface StencilResolution {
  id: string;
  label: string;
  confidence: "high" | "medium" | "low";
  alternatives: string[];
}
export interface OpResult {
  i: number;
  op: DiagramOp["op"];
  id?: string;
  ids?: string[];
  label?: string;
  from?: string;
  to?: string;
  stencil?: StencilResolution;
  /** A pattern's nodes, in order. */
  added?: { id: string; label: string }[];
  /** The nodes that were there and the part of the pattern each one took, by that part's name in the pattern. */
  yours?: { id: string; part: string }[];
  /** The connection a pattern was added on, as it is now. */
  connection?: DiagramEdge;
  /** A node's new stencil re-inferred these connections' relationships (an `update` with `kind`). */
  relations?: RelationChange[];
  /** Re-inferred connections left out of `relations` (it lists at most 50 per op, 200 per batch). */
  relationsOmitted?: number;
  /** What changed besides the op itself, in a sentence ("1 connection is now Config: no messages flow over it"). */
  note?: string;
}
export interface ApplyOpsResult {
  ok: boolean;
  diagram: DiagramFile;
  results: OpResult[];
  errors: AiError[];
  warnings: string[];
  summary: string;
  /** The boundaries the ops named as collapsed (true) or expanded (false). `diagram` holds it too. */
  collapsed?: Record<string, boolean>;
  dryRun?: boolean;
}
export interface DescribeOptions {
  format?: "text" | "json";
  focus?: Ref[];
  limit?: number;
  /** Monthly quantities for the bill (src/cost/): at the diagram's own rates, or a saved simulation's. */
  cost?: boolean | Ref;
}
export interface SimulationSpec {
  title: string;
  /** The agent's note for the person (shown in the AI panel); not part of the simulation. */
  summary?: string;
  replace?: Ref;
  durationSec?: number;
  traffic: {
    from: Ref;
    pattern: "constant" | "burst" | "ramp" | "spike";
    ratePerSec?: number;
    toRatePerSec?: number;
    count?: number;
    startSec?: number;
    durationSec?: number;
    peakSec?: number;
    messageType?: string;
    label?: string;
  }[];
  /** Timeline fault overlays; targets accept the same element references as other tools. */
  faults?: {
    atSec: number;
    fault: import("../model/faults").Fault;
    drill?: import("../model/faults").DrillPreset;
    note?: string;
  }[];
  events?: {
    atSec: number;
    node: Ref;
    do: "down" | "up" | "pause" | "slow" | "set" | "purge";
    mode?: "hard" | "soft";
    rule?: string;
    reason?: "purge" | "deploy";
    latencyMs?: number;
    props?: NodeProps;
    note?: string;
  }[];
  expectations?: {
    label: string;
    node?: Ref;
    metric: MetricField | "inSystem";
    op: "<" | "<=" | "==" | ">=" | ">";
    value: number;
    when?: "always" | "eventually" | "end";
  }[];
}

export { applyOps } from "./ops";
export { describeDiagram } from "./describe";
export { buildSimulation } from "./simulate";
export { resolveKind, findStencils } from "./stencils";
export { resolveRef, ReferenceError } from "./refs";
export { placeNew, fitGroupToContents, fitGroups } from "./place";
export * from "./schemas";
