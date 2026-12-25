import type { EditorApi, EditOptions } from "./types";
import { planningHost } from "../live/planningHost";
import { cacheEnabled, type CacheTable } from "../model/caching";
import { runOwner, type RunOwnerLive } from "./runOwner";
import { stencilRole } from "../stencils/roles";
import type { RouteTable } from "../model/requestRouting";
import type { DiagramFile } from "../model/types";

type CachePolicyDocument = {
  nodes: readonly Pick<DiagramFile["nodes"][number], "id" | "props">[];
  simulations?: DiagramFile["simulations"];
};

/** A node's settings as they play: the run's, or what they will be while the document's changes are on their way. */
function playedProps(
  live: RunOwnerLive | null,
  d: CachePolicyDocument,
  node: CachePolicyDocument["nodes"][number],
): Record<string, unknown> | undefined {
  const { state, waits, running } = runOwner(live, d.simulations);
  return (!waits && state?.configuration[node.id]) || { ...node.props, ...running?.setup?.props?.[node.id] };
}

/** One owner and writer for the inspector, origin menu and verified fix. */
export function nodeCachePolicy(
  editor: Pick<EditorApi, "getDiagram" | "setNodeProps" | "updateMeta">,
  nodeId: string,
  live: RunOwnerLive | null = planningHost.get(),
  rendered?: CachePolicyDocument,
) {
  const d = rendered ?? editor.getDiagram(),
    node = d.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  const table = playedProps(live, d, node)?.cache as CacheTable | undefined;
  if (!table) return;
  const { saved, editable } = runOwner(live, d.simulations);
  return {
    node: nodeId,
    table,
    editable,
    simulation: saved?.title,
    set(cache: CacheTable, options?: EditOptions) {
      if (!editable || JSON.stringify(cache) === JSON.stringify(table)) return false;
      if (saved) {
        const next = {
          ...saved,
          setup: {
            ...saved.setup,
            props: { ...saved.setup?.props, [nodeId]: { ...saved.setup?.props?.[nodeId], cache } },
          },
        };
        editor.updateMeta({ simulations: d.simulations!.map((s) => (s.id === saved.id ? next : s)) }, options);
        live?.controller.editBase(next);
      } else editor.setNodeProps(nodeId, { cache }, options);
      return true;
    },
  };
}

/** The node policy the current origin connection actually uses, with the same saved-run ownership as callers. */
export function effectiveCachePolicy(
  editor: Pick<EditorApi, "getDiagram" | "setNodeProps" | "updateMeta">,
  edgeId: string,
  live: RunOwnerLive | null = planningHost.get(),
  rendered?: DiagramFile,
) {
  const d = rendered ?? editor.getDiagram(),
    edge = d.edges.find((e) => e.id === edgeId);
  if (!edge || edge.kind !== "sync" || edge.props?.dlq || (edge.relation && edge.relation !== "flow")) return;
  const node = d.nodes.find((n) => n.id === edge.from);
  if (!node) return;
  const props = playedProps(live, d, node);
  const table = props?.cache as CacheTable | undefined;
  if (!cacheEnabled(d.planning, node.stencil, stencilRole(node.stencil), table)) return;
  const origins = d.edges.filter(
    (e) => e.from === node.id && e.kind === "sync" && !e.props?.dlq && (!e.relation || e.relation === "flow"),
  );
  if (origins.length > 1) {
    const routes = props?.routeTable as RouteTable | undefined;
    const targets = new Set(
      [...(routes?.rules ?? []), ...(routes?.default ? [routes.default] : [])].flatMap((r) =>
        r.targets.filter((target) => target.weight > 0).map((target) => target.edgeId),
      ),
    );
    // Different routed origins can own different cache rules. Their node's Properties
    // remains available; never present a node-wide policy edit as a change to an unrelated edge.
    if (targets.size !== 1 || !targets.has(edgeId)) return;
  }
  const policy = nodeCachePolicy(editor, node.id, live, d)!;
  const storing = [
    ...table.rules.filter((r) => !r.policy.noStore),
    ...(table.default && !table.default.noStore ? [{ id: "", policy: table.default }] : []),
  ];
  return {
    ...policy,
    storing,
  };
}
