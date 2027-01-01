import { brokerRole } from "../model/brokerRoutes";
import { cacheEnabled } from "../model/caching";
import type { DiagramFile } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { simulationProjection } from "./simulationContent";
import { compileTopology } from "./topology";

/** What joins a run while it goes on: first readers of a topic or queue, with their connections. */
export type Addition = Pick<DiagramFile, "nodes" | "edges">;

const key = (d: DiagramFile) => JSON.stringify(simulationProjection(d, true));

/**
 * What `next` has that `was` hasn't, when something was added. `joins`: that is all that differs, and it can join a run.
 * Each new component is the first and only reader of a topic or queue, and nothing that was there sends or calls more
 * than it did, but for those brokers. `reads`: each new component is such a reader, whether or not it can join.
 */
export function additionOf(
  was: DiagramFile,
  next: DiagramFile,
  roleOf = stencilRole,
): { joins?: Addition; reads: boolean } | undefined {
  const there = new Set(was.nodes.map((n) => n.id));
  const drawn = new Set(was.edges.map((e) => e.id));
  const nodes = next.nodes.filter((n) => !there.has(n.id));
  if (!nodes.length) return;
  const edges = next.edges.filter((e) => !drawn.has(e.id));
  const roles = new Map(next.nodes.map((n) => [n.id, roleOf(n.stencil)]));
  let fits =
    key({
      ...next,
      nodes: next.nodes.filter((n) => there.has(n.id)),
      edges: next.edges.filter((e) => drawn.has(e.id)),
    }) === key(was) &&
    !edges.some(
      ({ from, to, props }) =>
        (there.has(from) && there.has(to)) ||
        // A lookup that another connection follows would change the cache it asks.
        (props?.caller as { onMiss?: string } | undefined)?.onMiss,
    ) &&
    // The limits of caches are shared out between all of them.
    !nodes.some((n) => cacheEnabled(next.planning, n.stencil, roles.get(n.id)!, n.props?.cache));
  /** Who reads each topic and queue. */
  const readers = new Map<string, string[]>();
  for (const { id, from, to, dlq, deny } of compileTopology(next, roleOf).edges)
    if (brokerRole(roles.get(from)!) && !dlq && !deny) readers.set(from, [...(readers.get(from) ?? []), to]);
    else if (!drawn.has(id) && there.has(from)) fits = false;
  const read = [...readers.values()].filter((by) => by.some((id) => !there.has(id)));
  const reads =
    read.every((by) => by.length === 1) &&
    nodes.every((n) => read.some(([by]) => by === n.id) && roles.get(n.id) !== "source");
  return { reads, ...(fits && reads && { joins: { nodes, edges } }) };
}

/**
 * Whether `next` only calls some components of `of` by other names. Not a topic, queue or store: its name can make it a
 * dead-letter queue, and its connections other ones (isDlqEdge).
 */
export function onlyRenames(was: DiagramFile, next: DiagramFile, of: (id: string) => boolean): boolean {
  const names = new Map(was.nodes.map((n) => [n.id, n]));
  const nodes = next.nodes.map((n) => {
    const role = stencilRole(n.stencil);
    const { label, sublabel } = (!brokerRole(role) && role !== "store" && of(n.id) && names.get(n.id)) || n;
    return { ...n, label, sublabel };
  });
  return key({ ...next, nodes }) === key(was);
}
