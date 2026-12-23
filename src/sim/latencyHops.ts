import { flowEdges } from "../model/relations";
import type { DiagramFile } from "../model/types";
import type { NodeSimState } from "./types";

const MAX_HOPS = 32;

export interface LatencyHop {
  node: string;
  addedMs: number;
}

export interface LatencyAttribution {
  hops: LatencyHop[];
  meanMs: number;
}

function pathLatency(state: NodeSimState | undefined) {
  // Limit: sources only record round-trip (sync call) latency, never root-to-here path latency,
  // so upstream hop subtraction cannot attribute a source target.
  if (!state || state.role === "source") return undefined;
  const { latency } = state;
  return latency && latency.samples > 0 ? latency : undefined;
}

function meanOf(state: NodeSimState | undefined): number | undefined {
  const latency = pathLatency(state);
  return latency ? (latency.waitMs + latency.workMs) / latency.samples : undefined;
}

/**
 * Estimates which hop along an asynchronous path added the most mean latency to `target`.
 *
 * Uses per-node mean (wait + work, excluding animation travel) and walks upstream over non-sync
 * flow edges into the current node, picking the predecessor with the most latency samples at each
 * step. Stops at a node without samples, a visited node, or after 32 hops.
 *
 * Returns undefined when `target` has no path latency samples or only has round-trip (source)
 * latency.
 */
export function latencyHops(
  diagram: Pick<DiagramFile, "edges">,
  nodes: Record<string, NodeSimState>,
  target: string,
): LatencyAttribution | undefined {
  const meanMs = meanOf(nodes[target]);
  if (meanMs === undefined) return undefined;

  // Exclude dependency edges (via flowEdges) and call/request edges (kind === "sync"), since
  // requested messages do not record root-to-here path latency.
  const incoming = new Map<string, string[]>();
  for (const edge of flowEdges(diagram.edges)) {
    if (edge.kind === "sync") continue;
    const list = incoming.get(edge.to);
    if (list) list.push(edge.from);
    else incoming.set(edge.to, [edge.from]);
  }

  // Built downstream-to-upstream starting at `target`.
  const reversePath: { node: string; mean: number }[] = [{ node: target, mean: meanMs }];
  const visited = new Set<string>([target]);
  let current = target;

  while (reversePath.length < MAX_HOPS) {
    const predecessors = incoming.get(current);
    if (!predecessors) break;
    let best: { node: string; samples: number; mean: number } | undefined;
    for (const from of predecessors) {
      if (visited.has(from)) continue;
      const latency = pathLatency(nodes[from]);
      if (!latency) continue;
      if (!best || latency.samples > best.samples) {
        best = { node: from, samples: latency.samples, mean: (latency.waitMs + latency.workMs) / latency.samples };
      }
    }
    if (!best) break;
    visited.add(best.node);
    reversePath.push({ node: best.node, mean: best.mean });
    current = best.node;
  }

  const hops: LatencyHop[] = [];
  for (let i = 0; i < reversePath.length; i++) {
    const upstream = reversePath[i + 1];
    const addedMs = upstream ? Math.max(0, reversePath[i].mean - upstream.mean) : reversePath[i].mean;
    hops.push({ node: reversePath[i].node, addedMs });
  }
  hops.sort((a, b) => b.addedMs - a.addedMs);
  return { hops, meanMs };
}
