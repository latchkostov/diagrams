// What the simulation panel starts from: an empty simulation, a shape of each kind, the message types to pick from
// ("Inject ▸ Custom…" offers those too). It downloads with them, not with the live view.

import { flowEdges } from "../model/relations";
import { emitsMapping } from "../model/emitsMapping";
import type { DiagramFile, Simulation, TrafficShape } from "../model/types";
import { DEFAULT_SEED, DEFAULT_STORM_COUNT, DEFAULT_STORM_SPREAD_MS } from "./storm";
import { uniqueSimId } from "./simIds";

/** Every message type the diagram mentions, for pickers: props, emits maps, edge filters, simulations. */
export function knownMessageTypes(diagram: DiagramFile): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string" && v.trim() && !v.includes("*")) out.add(v.trim());
  };
  for (const n of diagram.nodes) {
    add(n.props?.messageType);
    const emits = emitsMapping(n.props?.emits);
    if (typeof emits === "string") add(emits);
    else if (emits && typeof emits === "object") {
      for (const [k, v] of Object.entries(emits)) {
        add(k);
        add(v);
      }
    }
  }
  for (const e of flowEdges(diagram.edges)) {
    add(e.props?.emits);
    if (Array.isArray(e.props?.filter)) e.props.filter.forEach(add);
  }
  for (const s of diagram.simulations ?? []) {
    for (const p of s.traffic) add(p.messageType);
    for (const step of s.timeline ?? []) if (step.action.do === "inject") add(step.action.messageType);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

/** A fresh, empty simulation for "New simulation". */
export function blankSimulation(diagram: DiagramFile): Simulation {
  return {
    id: uniqueSimId(
      "simulation",
      (diagram.simulations ?? []).map((s) => s.id),
    ),
    // eslint-disable-next-line local/no-literal-ui-text -- a simulation's title, saved in the diagram
    title: "New simulation",
    seed: DEFAULT_SEED,
    traffic: [],
    timeline: [],
    expectations: [],
  };
}

/** Default shapes for the shape editor's kind switch, keeping whatever timing carries over. */
export function defaultShape(kind: TrafficShape["kind"], from?: TrafficShape): TrafficShape {
  const at = from && "atMs" in from && typeof from.atMs === "number" ? from.atMs : 0;
  switch (kind) {
    case "burst":
      return { kind, count: DEFAULT_STORM_COUNT, atMs: at, spreadMs: DEFAULT_STORM_SPREAD_MS };
    case "constant":
      return { kind, ratePerSec: 20, fromMs: at, durationMs: 5000 };
    case "ramp":
      return {
        kind,
        fromMs: at,
        startRate: 5,
        stages: [
          { durationMs: 4000, targetRate: 40 },
          { durationMs: 3000, targetRate: 10 },
        ],
      };
    case "spike":
      return { kind, baseRate: 5, peakRate: 60, atMs: Math.max(at, 2000), peakMs: 1500, durationMs: 8000 };
  }
}
