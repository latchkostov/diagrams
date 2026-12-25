import type { DiagramFile } from "../model/types";
import { type Fault } from "../model/faults";
import { nodeOutage, outageMembership } from "../model/faultRuntime";
import { nodeFaultLabel } from "../model/faultWords";
import { flowEdges } from "../model/relations";
import { stencilRole } from "../stencils/roles";
import { t } from "../i18n";
import type { LiveState } from "./controller";
import type { Trouble } from "./observedTrouble";
import type { RolloutReadout } from "../sim/rollout";
import type { EdgeSimState } from "../sim/types";
import { currentHealth } from "./healthWindow";
import type { CacheDetails } from "../sim/cache/cacheState";
import { formatNumber } from "../i18n/number";
import { isolate } from "./bidi";

/** The callout's trouble: what playback shows, or else the plan's bottleneck when a fault slows it or makes it fail. */
export function explainTrouble(
  observed: Trouble | undefined,
  capacity: { headline: string; detail: string; top?: { id: string } } | null | undefined,
  diagram: DiagramFile,
  { generation, snapshot: { faults, nodes, edges, time } }: LiveState,
): Trouble | undefined {
  const node = capacity?.top?.id;
  return faultTrouble(
    observed ??
      (node && nodeFaultLabel(node, faults)
        ? {
            // The fault itself, never its words: dismissing it must survive a language change.
            key: `fault:${generation}:${node}:${JSON.stringify(faults!.filter((f) => (f.kind === "slow" || f.kind === "fail") && f.node === node))}`,
            kind: "lag",
            node,
            headline: capacity.headline,
            announce: capacity.headline,
            detail: capacity.detail,
            action: { kind: "inputs" },
          }
        : undefined),
    diagram,
    faults,
    nodes,
    time,
    edges,
  );
}

/**
 * Where the messages that failed at `node` come from, nearest first: it, and what failed them: what it called, or for a
 * broker what it delivers to. A plain message to something that fails is no loss of its sender's.
 */
function failing(
  node: string,
  diagram: DiagramFile,
  nodes: Record<string, object>,
  edges: Record<string, Pick<EdgeSimState, "calls">>,
): string[] {
  const found = new Set([node]);
  const flow = flowEdges(diagram.edges);
  for (const id of found)
    for (const e of flow) {
      if (e.from !== id) continue;
      const calls = edges[e.id]?.calls;
      const from = !calls && stencilRole(diagram.nodes.find((n) => n.id === id)?.stencil ?? "");
      if (from && from !== "queue" && from !== "topic" && from !== "stream") continue;
      const { failed, timedOut } = currentHealth(calls ?? nodes[e.to]);
      if (failed > 0 || timedOut > 0) found.add(e.to);
    }
  return [...found];
}

export function faultTrouble(
  trouble: Trouble | undefined,
  diagram: DiagramFile,
  faults: readonly Fault[] = [],
  nodes: Record<string, { dropped: number; cacheDetails?: CacheDetails; rollout?: RolloutReadout }> = {},
  now?: number,
  edges: Record<string, Pick<EdgeSimState, "calls">> = {},
): Trouble | undefined {
  if (!trouble) return;
  const members = trouble.kind === "down" ? outageMembership(diagram, faults) : undefined;
  const boundary = members?.get(trouble.node);
  if (boundary) {
    const label = boundary.label || boundary.id;
    let dropped = 0;
    for (const [id, outage] of members!) {
      if (outage.id === boundary.id) dropped += nodes[id]?.dropped ?? 0;
    }
    return {
      ...trouble,
      headline: t("fault.boundaryDown", { label }),
      detail: dropped ? t("fault.droppedCount", { count: dropped }) : t("fault.routedElsewhere"),
      action: { kind: "restore-boundary", boundary: boundary.id, label },
    };
  }
  // A deployment under way, or a bad version that stayed, has its own way out. A component that is down with instances
  // in place went down for another reason.
  const near = [trouble.node, ...(trouble.related ?? [])];
  const deployed = (
    trouble.kind === "dropping" ? [...near, ...failing(trouble.node, diagram, nodes, edges)] : near
  ).find((id) => {
    const r = nodes[id]?.rollout;
    return r && (r.bad || r.endedAt === undefined) && (trouble.kind !== "down" || !(r.old + r.fresh));
  });
  // In a gap nothing else brings it back, whatever else is wrong with it.
  if (
    deployed &&
    (nodes[deployed].rollout!.gap || (!nodeOutage(faults, deployed) && !nodeFaultLabel(deployed, faults)))
  )
    return {
      ...trouble,
      action:
        // Nothing to press while the old version is on its way back.
        nodes[deployed].rollout!.phase === "undoing"
          ? { kind: "events", node: deployed }
          : {
              kind: "clear-fault",
              node: deployed,
              version: diagram.nodes.find((n) => n.id === deployed)?.label || deployed,
            },
    };
  if (trouble.kind === "down") {
    if (!nodeOutage(faults, trouble.node)) return trouble;
    // A drill's node outage: say what it actually cost, as a boundary outage does (Revive clears the outage).
    const dropped = nodes[trouble.node]?.dropped ?? 0;
    return { ...trouble, detail: dropped ? t("fault.droppedCount", { count: dropped }) : t("fault.routedElsewhere") };
  }
  const node = [trouble.node, ...(trouble.related ?? [])].find((id) => nodeFaultLabel(id, faults));
  if (!node) {
    if (now !== undefined && (trouble.kind === "threads-exhausted" || trouble.kind === "lag"))
      for (const [id, state] of Object.entries(nodes)) {
        const purge = state.cacheDetails?.purge;
        if (!purge || diagram.edges.find((e) => e.id === purge.edge)?.to !== trouble.node) continue;
        return {
          ...trouble,
          detail: t("cache.afterPurge", {
            detail: trouble.detail,
            node: isolate(diagram.nodes.find((n) => n.id === id)?.label ?? id),
            seconds: isolate(formatNumber(Math.max(0, now - purge.atMs) / 1000, { maximumFractionDigits: 1 })),
          }),
        };
      }
    return trouble;
  }
  const label = diagram.nodes.find((n) => n.id === node)?.label || node;
  return {
    ...trouble,
    detail: t("fault.cause", { label, fault: nodeFaultLabel(node, faults) }),
    action: { kind: "clear-fault", node },
  };
}
