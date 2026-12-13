import type { ApiEndpoint } from "../model/admission";
import { validAdmissionData } from "../model/admissionSchema";
import { isDlqEdge } from "../model/brokerRoutes";
import { cacheEnabled } from "../model/caching";
import { isDependency } from "../model/relations";
import { revisionAtLeast } from "../model/revisions";
import { invalidEndpointReference } from "../model/simProps";
import type { DiagramFile } from "../model/types";
import { callEligible } from "../sim/topology";
import { isDenyRule } from "../stencils/netDevices";
import { stencilRole } from "../stencils/roles";

export interface EndpointChoice {
  edgeId: string;
  targetId: string;
  endpointId: string | undefined;
  stale: boolean;
  endpoints: (ApiEndpoint & { label: string })[];
}

/** Only base calls whose target has one endpoint list across all saved runs. */
export function endpointChoice(diagram: DiagramFile, edgeId: string): EndpointChoice | undefined {
  if (!revisionAtLeast(diagram.planning?.revision, "p3")) return;
  const edge = diagram.edges.find((e) => e.id === edgeId);
  if (!edge || edge.kind !== "sync" || isDependency(edge) || isDenyRule(edge.props)) return;
  const source = diagram.nodes.find((n) => n.id === edge.from);
  const target = diagram.nodes.find((n) => n.id === edge.to);
  if (!source || !target) return;
  const from = stencilRole(source.stencil);
  const to = stencilRole(target.stencil);
  if (to !== "processor" && to !== "gateway" && to !== "store" && to !== "sink") return;
  const caching = cacheEnabled(diagram.planning, source.stencil, from, source.props?.cache);
  if (!callEligible(from, { sync: true, dlq: from === "processor" && isDlqEdge(edge, from, target, to) }, caching))
    return;

  const records = target.props?.endpoints;
  if (!validAdmissionData(target.props?.api, records) || invalidEndpointReference(edge.props)) return;
  const endpoints = (records ?? []) as ApiEndpoint[];
  const endpointId = edge.props?.endpointId as string | undefined;
  // Keep a broken reference repairable even when the last endpoint was removed.
  if (!endpoints.length && endpointId === undefined) return;
  if (
    diagram.simulations?.some(
      (sim) =>
        sim.setup?.props?.[target.id]?.endpoints !== undefined ||
        sim.timeline?.some(
          ({ action }) => action.do === "props" && action.node === target.id && action.props.endpoints !== undefined,
        ),
    )
  )
    return;

  const counts = new Map<string, number>();
  const labels = endpoints.map(({ method, path }) => `${method} ${path}`);
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return {
    edgeId,
    targetId: target.id,
    endpointId,
    stale: endpointId !== undefined && !endpoints.some((e) => e.id === endpointId),
    endpoints: endpoints.map((endpoint, i) => ({
      ...endpoint,
      label: counts.get(labels[i]) === 1 ? labels[i] : `${labels[i]} · ${JSON.stringify(endpoint.id)}`,
    })),
  };
}

/** Recheck the rendered choice against the current document before calling setEdgeProps. */
export function endpointChoicePatch(diagram: DiagramFile, rendered: EndpointChoice, endpointId: string | undefined) {
  const current = endpointChoice(diagram, rendered.edgeId);
  if (!current || current.targetId !== rendered.targetId || current.endpointId === endpointId) return;
  if (endpointId !== undefined && !current.endpoints.some((e) => e.id === endpointId)) return;
  return { endpointId };
}
