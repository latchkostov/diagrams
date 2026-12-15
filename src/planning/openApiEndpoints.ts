import type { ApiEndpoint } from "../model/admission";
import { managedKind } from "../model/admissionPresets";
import { MAX_ENDPOINTS, validAdmissionData } from "../model/admissionSchema";
import { endpointTargetRole, hasEndpointOverrides } from "../model/endpointTargets";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { keyFor } from "./openApiKey";

export function endpointImportTarget(diagram: DiagramFile, nodeId: string) {
  const node = diagram.nodes.find((n) => n.id === nodeId);
  if (!node || !revisionAtLeast(diagram.planning?.revision, "p3") || managedKind(node.stencil) !== "api") return;
  const role = stencilRole(node.stencil);
  if (!endpointTargetRole(role)) return;
  if (hasEndpointOverrides(diagram, nodeId) || !validAdmissionData(node.props?.api, node.props?.endpoints)) return;
  return (node.props?.endpoints ?? []) as ApiEndpoint[];
}

/** Append one batch. An operation name is neither a stable ID nor a measured policy. */
export function appendOpenApiEndpoints(
  diagram: DiagramFile,
  nodeId: string,
  selected: readonly Pick<ApiEndpoint, "method" | "path">[],
) {
  const current = endpointImportTarget(diagram, nodeId);
  if (!current || !selected.length || current.length + selected.length > MAX_ENDPOINTS) return;
  const ids = new Set(current.map((e) => e.id));
  // A dangling request must stay dangling until someone explicitly retargets it.
  for (const edge of diagram.edges)
    if (edge.to === nodeId && typeof edge.props?.endpointId === "string") ids.add(edge.props.endpointId);
  const keys = new Set(current.map((e) => keyFor(e.method, e.path)));
  const next = [...current];
  let serial = 1;
  for (const { method, path } of selected) {
    const key = keyFor(method, path);
    if (keys.has(key)) return;
    keys.add(key);
    while (ids.has("endpoint-" + serial)) serial++;
    next.push({ id: "endpoint-" + serial++, method, path });
  }
  return validAdmissionData(undefined, next) ? next : undefined;
}
