import type { Quota } from "../model/admission";
import { newPlanningProps } from "../model/planning";
import type { DiagramEdge, DiagramFile, PlanningModel } from "../model/types";
import { createEngine } from "../sim/engine";
import { assertLedgerInvariants, assertOutcomeInvariants, assertResourceInvariants } from "../sim/resourceInvariants";
import type { SimEngine } from "../sim/types";
import { realSnapshot } from "../sim/units";
import { stencilRole } from "../stencils/roles";

// Small designs of queues, logs and the managed components they feed (planning p4-w3), for the tests of who waits.

export type Props = Record<string, unknown>;
export const quota = (amount: number, over: Partial<Quota> = {}): Quota => ({
  id: "rate",
  unit: "requests",
  amount,
  burst: amount,
  windowMs: 1000,
  algorithm: "token-bucket",
  ...over,
});

export function design(
  nodes: Record<string, [stencil: string, props?: Props]>,
  edges: [from: string, to: string, props?: Props][],
  shared: Partial<PlanningModel> = {},
): DiagramFile {
  const planning: PlanningModel = { revision: "p4-w3", ...shared };
  return {
    format: "diagrams/v2",
    title: "Waiting",
    planning,
    nodes: Object.entries(nodes).map(([id, [stencil, props]]) => ({
      id,
      stencil,
      label: id,
      x: 0,
      y: 0,
      props: { ...newPlanningProps(stencilRole(stencil), planning, stencil), jitter: 0, ...props } as Props,
    })),
    edges: edges.map(
      ([from, to, props]) =>
        // A connection names an endpoint when it's a Request.
        ({ id: `${from}-${to}`, from, to, ...(props?.endpointId ? { kind: "sync" } : {}), props }) as DiagramEdge,
    ),
  };
}

export function engine(d: DiagramFile, scale = 1, injectRepresented?: number, seed = 7): SimEngine {
  const sim = createEngine({
    injectRepresented,
    seed,
    scale,
    maxParticles: 0,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
    verifyResources: assertResourceInvariants,
  });
  sim.load(d);
  return sim;
}
export const real = (sim: SimEngine) => realSnapshot(sim.snapshot()).nodes;
