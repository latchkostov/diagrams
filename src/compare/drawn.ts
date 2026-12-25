import { foregroundLayerOrder } from "../model/layers";
import { GROUP_PREFIX } from "../canvas/types";
import type { DiagramFile } from "../model/types";
import type { Comparison, Entry, Status } from "./compare";

// Both versions as one drawing: the newer one, plus what it no longer has where the older one had it.

/** An entry's id on the canvas, or undefined for what isn't drawn (simulations, the diagram's own settings). */
export function canvasId(e: Pick<Entry, "kind" | "id">): string | undefined {
  return e.kind === "groups"
    ? GROUP_PREFIX + e.id
    : e.kind === "diagram" || e.kind === "simulations"
      ? undefined
      : e.id;
}

export function drawnTogether(c: Comparison): DiagramFile {
  const removed = new Set(c.entries.filter((e) => e.status === "removed").map((e) => e.key));
  const gone = <T extends { id: string }>(kind: "nodes" | "edges" | "groups" | "annotations", items: T[] = []) =>
    items.filter((item) => removed.has(`${kind}:${item.id}`));
  const { after, before } = c;
  const ghosts = { nodes: gone("nodes", before.nodes), annotations: gone("annotations", before.annotations) };
  return {
    ...after,
    // Nothing runs or is checked here.
    simulations: undefined,
    checks: undefined,
    // Ghosts first, whatever order the newer version draws in: what's there now is drawn over them.
    layerOrder: [...foregroundLayerOrder(ghosts), ...foregroundLayerOrder(after)],
    nodes: [...ghosts.nodes, ...after.nodes],
    edges: [...gone("edges", before.edges), ...after.edges],
    groups: [...gone("groups", before.groups), ...(after.groups ?? [])],
    annotations: [...ghosts.annotations, ...(after.annotations ?? [])],
  };
}

export interface MovedFrom {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

/** What is marked on the canvas: canvas id → its entry, and where it was if it only moved. */
export interface Marked {
  entry: Entry;
  status: Status;
  from?: MovedFrom;
}
export function markedOnCanvas(c: Comparison, entries: readonly Entry[]): Map<string, Marked> {
  const places = new Map<string, MovedFrom>(
    (["nodes", "groups", "annotations"] as const).flatMap((kind) =>
      (c.before[kind] ?? []).map((item): [string, MovedFrom] => [`${kind}:${item.id}`, item]),
    ),
  );
  const out = new Map<string, Marked>();
  for (const entry of entries) {
    const id = canvasId(entry);
    if (id)
      out.set(id, {
        entry,
        status: entry.status,
        from: entry.status === "moved" ? places.get(entry.key) : undefined,
      });
  }
  return out;
}
