// "Start a storm here…": build a ready-to-run simulation from a right-click on a node.

import type { DiagramFile, DiagramNode, Simulation, TrafficProfile } from "../model/types";
import { DEFAULT_SEED, DEFAULT_STORM_COUNT, DEFAULT_STORM_SPREAD_MS, suggestedMessageType } from "./storm";
import { uniqueSimId } from "./simIds";

export interface StormOptions {
  count?: number;
  spreadMs?: number;
  messageType?: string;
  title?: string;
}

/** A burst of `count` messages at `nodeId`, spread over `spreadMs`. Not yet saved anywhere. */
export function createStormSimulation(diagram: DiagramFile, nodeId: string, opts: StormOptions = {}): Simulation {
  const node: DiagramNode | undefined = diagram.nodes.find((n) => n.id === nodeId);
  const count = Math.max(1, Math.floor(opts.count ?? DEFAULT_STORM_COUNT));
  const messageType = opts.messageType?.trim() || suggestedMessageType(diagram, nodeId);
  const where = node?.label || nodeId;
  const title = opts.title ?? `${count} ${messageType} at ${where}`;
  const traffic: TrafficProfile = {
    id: "storm",
    node: nodeId,
    messageType,
    label: `${count} × ${messageType}`,
    shape: { kind: "burst", count, spreadMs: Math.max(0, opts.spreadMs ?? DEFAULT_STORM_SPREAD_MS) },
  };
  return {
    id: uniqueSimId(
      `storm-${where}`,
      (diagram.simulations ?? []).map((s) => s.id),
    ),
    title,
    seed: DEFAULT_SEED,
    traffic: [traffic],
    // No focus: the point of a storm is watching it fan out across the whole diagram.
    // eslint-disable-next-line local/no-literal-ui-text -- a simulation's note, saved in the diagram
    timeline: [{ atMs: 0, action: { do: "note", text: `${count} ${messageType} messages arrive at ${where}.` } }],
    expectations: [],
  };
}
