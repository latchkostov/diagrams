import type { DiagramFile, SimRole } from "./types";

export function endpointTargetRole(role: SimRole) {
  return role === "processor" || role === "gateway" || role === "store" || role === "sink";
}

// A saved run can replace the entire endpoint list, including the meaning of an ID.
export function hasEndpointOverrides(diagram: DiagramFile, nodeId: string) {
  return (
    diagram.simulations?.some(
      (sim) =>
        sim.setup?.props?.[nodeId]?.endpoints !== undefined ||
        sim.timeline?.some(
          ({ action }) => action.do === "props" && action.node === nodeId && action.props.endpoints !== undefined,
        ),
    ) ?? false
  );
}
