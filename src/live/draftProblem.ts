import { simulationProblem, validateDiagram } from "../interop/native";
import { faultTimelineProblem } from "../model/faultRuntime";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, Simulation } from "../model/types";

/** Why Live can't run a simulation on this diagram, beside those it already has; nothing when it can. */
export function draftProblem(diagram: DiagramFile, sim: Simulation): string | undefined {
  const problem = simulationProblem(sim) ?? faultTimelineProblem(diagram, sim);
  if (problem || !revisionAtLeast(diagram.planning?.revision, "p3-a1")) return problem;
  const validated = validateDiagram({
    ...diagram,
    simulations: [...(diagram.simulations ?? []).filter((s) => s.id !== sim.id), sim],
  });
  return validated.ok ? undefined : validated.error;
}
