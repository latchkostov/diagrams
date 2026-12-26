import { relationOf } from "../model/relations";
import type { DiagramEdge } from "../model/types";
import { stencilRelation } from "../stencils/relations";
import { stencilRole } from "../stencils/roles";

/** Keep explicit questions in the menu and agent tool within the sweep's scope. */
export const isMonitoring = (stencil: string) => stencilRelation(stencil).in === "telemetry";

export const canProbeNode = (stencil?: string) =>
  !!stencil && !isMonitoring(stencil) && !["source", "none"].includes(stencilRole(stencil));

export const canProbeEdge = (edge: DiagramEdge | undefined, destination?: string) =>
  !!edge &&
  !!destination &&
  relationOf(edge) === "flow" &&
  !edge.props?.dlq &&
  !edge.props?.deny &&
  !isMonitoring(destination);
