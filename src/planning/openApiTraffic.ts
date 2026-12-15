import {
  checkAddress,
  ROUTING_LIMITS,
  trafficMixCapable,
  type RequestRoute,
  type TrafficMix,
} from "../model/requestRouting";
import { revisionAtLeast } from "../model/revisions";
import { coversPath, pathPattern } from "../model/routeCoverage";
import { addRoute } from "../model/routingEdits";
import { SIM_LIMITS } from "../model/simLimits";
import type { DiagramFile } from "../model/types";
import { stencilRole } from "../stencils/roles";
import type { OpenApiOperation } from "./openApiOperations";

export interface TrafficSample {
  path?: string;
  amount?: string;
}

export function trafficSource(diagram: DiagramFile, nodeId: string) {
  const node = diagram.nodes.find((n) => n.id === nodeId);
  if (!node || !trafficMixCapable(stencilRole(node.stencil)) || !revisionAtLeast(diagram.planning?.revision, "p3-a1"))
    return;
  const mix = node.props?.trafficMix as TrafficMix | undefined;
  const routes = diagram.planning?.requestRoutes ?? [];
  let room = ROUTING_LIMITS.totalMixRows;
  const charge = (props?: Record<string, unknown>) => {
    room -= (props?.trafficMix as TrafficMix | undefined)?.entries.length ?? 0;
  };
  for (const n of diagram.nodes) charge(n.props);
  for (const run of diagram.simulations ?? []) {
    for (const patch of Object.values(run.setup?.props ?? {})) charge(patch);
    for (const { action } of run.timeline ?? []) if (action.do === "props") charge(action.props);
  }
  const remaining = Math.max(0, Math.min(room, ROUTING_LIMITS.mixRows - (mix?.entries.length ?? 0)));
  // Only plain addresses are interchangeable. A host, query or header may change routing.
  const byAddress = new Map<string, RequestRoute | null>();
  for (const route of routes) {
    const { method, path, host, headers, query } = route.address;
    if (host || Object.keys(headers ?? {}).length || Object.keys(query ?? {}).length) continue;
    const key = method + " " + path;
    byAddress.set(key, byAddress.has(key) ? null : route);
  }
  return { remaining, mix, routes, byAddress };
}

type Source = NonNullable<ReturnType<typeof trafficSource>>;
type Failure = "path" | "amount" | "duplicate" | "ambiguous" | "routes" | "rates" | "shares" | "room";

export function sampleTraffic(
  source: Source,
  operations: readonly OpenApiOperation[],
  samples: ReadonlyMap<string, TrafficSample>,
) {
  const { mix, routes, byAddress } = source;
  const fail = (error: Failure, operation?: OpenApiOperation) => ({ error, operation }) as const;
  if (!operations.length || operations.length > source.remaining) return fail("room");
  const used = new Set(mix?.entries.map((e) => e.routeId));
  const seen = new Set<string>();
  const rows = [];
  let created = 0;
  let sum = 0;
  for (const op of operations) {
    const sample = samples.get(op.key);
    const address = { method: op.method, path: sample?.path ?? op.path };
    try {
      checkAddress(address, "sample");
    } catch {
      return fail("path", op);
    }
    if (!coversPath(pathPattern(op.match.path), pathPattern({ kind: "exact", value: address.path })))
      return fail("path", op);
    const key = address.method + " " + address.path;
    const existing = byAddress.get(key);
    if (existing === null) return fail("ambiguous", op);
    if (seen.has(key) || (existing && used.has(existing.id))) return fail("duplicate", op);
    if (!existing && routes.length + ++created > ROUTING_LIMITS.routes) return fail("routes", op);
    seen.add(key);
    const amount = Number(sample?.amount);
    if (!Number.isFinite(amount) || amount <= 0) return fail("amount", op);
    sum += amount;
    rows.push({ address, amount, existing });
  }
  if (mix?.mode === "shares") {
    if (sum >= 100 || 1 - sum / 100 <= 0) return fail("shares");
  } else {
    sum += mix?.entries.reduce((s, e) => s + e.ratePerSec, 0) ?? 0;
    if (sum > SIM_LIMITS.ratePerSec) return fail("rates");
  }
  return { rows, sum, created } as const;
}

// Allocate IDs and appearances only on Apply. Previewing a draft never edits the graph.
export function withSampleTraffic(
  diagram: DiagramFile,
  nodeId: string,
  operations: readonly OpenApiOperation[],
  samples: ReadonlyMap<string, TrafficSample>,
) {
  const source = trafficSource(diagram, nodeId);
  if (!source || !diagram.planning) return;
  const preview = sampleTraffic(source, operations, samples);
  if ("error" in preview) return;
  let routes = source.routes;
  const additions = preview.rows.map(({ existing, address, amount }) => {
    if (existing) return { routeId: existing.id, amount };
    const added = addRoute(routes, address);
    routes = added.routes;
    return { routeId: added.id, amount };
  });
  const { mix } = source;
  const trafficMix: TrafficMix =
    mix?.mode === "shares"
      ? {
          mode: "shares",
          entries: [
            ...mix.entries.map((e) => ({ ...e, share: e.share * (1 - preview.sum / 100) })),
            ...additions.map(({ routeId, amount }) => ({ routeId, share: amount / 100 })),
          ],
        }
      : {
          mode: "rates",
          entries: [
            ...(mix?.entries ?? []),
            ...additions.map(({ routeId, amount }) => ({ routeId, ratePerSec: amount })),
          ],
        };
  const next: DiagramFile = {
    ...diagram,
    planning: { ...diagram.planning, requestRoutes: routes },
    nodes: diagram.nodes.map((n) => (n.id === nodeId ? { ...n, props: { ...n.props, trafficMix } } : n)),
  };
  return { next, focusRow: additions[0].routeId };
}
