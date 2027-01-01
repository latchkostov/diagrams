// The small id / message-type helpers and defaults that storms (./stormSimulation.ts), the authoring panel and others
// share.

import type { DiagramFile } from "../model/types";

/** The message type a storm uses when nothing better is known (the story from docs/SIMULATIONS.md). */
export const DEFAULT_STORM_TYPE = "MemberJoined";
export const DEFAULT_STORM_COUNT = 100;
export const DEFAULT_STORM_SPREAD_MS = 3000;
export const DEFAULT_SEED = 7;

/**
 * Best guess for what a node sends: an explicit `messageType` prop, else the type an existing
 * saved simulation already starts at this node with, else the storm default.
 */
export function suggestedMessageType(diagram: DiagramFile, nodeId: string): string {
  const node = diagram.nodes.find((n) => n.id === nodeId);
  const explicit = node?.props?.messageType;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  for (const sim of diagram.simulations ?? []) {
    const t = sim.traffic.find((p) => p.node === nodeId && p.messageType)?.messageType;
    if (t) return t;
  }
  return DEFAULT_STORM_TYPE;
}
