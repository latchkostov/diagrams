import { defaultColor } from "../canvas/annotations";
import { BOUNDARY_RADIUS, ZONE_RADIUS } from "../model/borderRadius";
import type { AnnotationKind, DiagramEdge, DiagramNode } from "../model/types";
import { BREAKER_DEFAULTS } from "../sim/breaker";
import { callPolicy } from "../sim/callPolicy";
import { resolveNodeProps } from "../sim/defaults";
import { DEFAULT_TRAVEL_MS } from "../sim/topology";
import { resolveMultiplier } from "../sim/units";
import type { At } from "./settingWords";

// What a setting is when a file leaves it out: written out, it's no difference. The values come from the code that
// applies them. The few it only has inline are listed under BY_HAND, and standards.test.ts holds those against what
// the app does with a file that leaves them out.
//
// A simulation without a dot scale isn't here: Live then picks one from the traffic, so 1 is another setting.

export type Standards = Record<string, (at: At) => unknown>;

export const BY_HAND = {
  direction: "LR",
  shape: "rect",
  textSize: "m",
  /** When an expectation is checked. */
  when: "end",
  /** A traffic profile's start, spread and first rate; a timeline step's spread. */
  trafficStart: 0,
} as const;

export const DIAGRAM_STANDARDS: Standards = {
  direction: () => BY_HAND.direction,
  "checks.off": () => [],
};
export const GROUP_STANDARDS: Standards = { borderRadius: () => BOUNDARY_RADIUS };
export const ANNOTATION_STANDARDS: Standards = {
  shape: () => BY_HAND.shape,
  textSize: () => BY_HAND.textSize,
  color: ({ root }) => defaultColor[root.kind as AnnotationKind],
  borderRadius: () => ZONE_RADIUS,
};
export const EDGE_STANDARDS: Standards = { waypoints: () => [] };

const start = () => BY_HAND.trafficStart;
export const SIMULATION_STANDARDS: Standards = {
  "multipliers.traffic": () => resolveMultiplier(undefined),
  "multipliers.capacity": () => resolveMultiplier(undefined),
  "expectations[].when": () => BY_HAND.when,
  "traffic[].shape.atMs": start,
  "traffic[].shape.spreadMs": start,
  "traffic[].shape.fromMs": start,
  "traffic[].shape.startRate": start,
  "timeline[].action.spreadMs": start,
};

/** What Live runs a component with when a setting is missing: it depends on its stencil and the planning model. */
export const nodeStandards =
  (node: (at: At) => DiagramNode | undefined) =>
  (path: string, at: At): unknown => {
    const own = node(at);
    if (path.includes(".") || !own) return undefined;
    const resolved = resolveNodeProps(at.names.diagram, own) as unknown as Record<string, unknown>;
    const value = resolved[path] ?? (resolved.device as Record<string, unknown> | undefined)?.[path];
    return typeof value === "object" ? undefined : value;
  };

export const edgeStandards =
  (edge: (at: At) => DiagramEdge | undefined) =>
  (path: string, at: At): unknown => {
    const own = edge(at);
    if (!own) return undefined;
    if (path === "travelMs") return DEFAULT_TRAVEL_MS[own.kind === "sync" ? "sync" : "async"];
    if (path === "caller.replyMs") {
      const from = at.names.diagram.nodes.find((n) => n.id === own.from);
      return callPolicy(from?.stencil ?? "", { wait: "non-blocking" }).replyMs;
    }
    const breaker = /^caller\.breaker\.(\w+)$/.exec(path)?.[1];
    return breaker && Object.hasOwn(BREAKER_DEFAULTS, breaker)
      ? BREAKER_DEFAULTS[breaker as keyof typeof BREAKER_DEFAULTS]
      : undefined;
  };
