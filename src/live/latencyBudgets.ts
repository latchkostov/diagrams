import type { DiagramFile, Expectation, Simulation } from "../model/types";
import { sourceTraffic } from "../sim/capacityInputs";
import { emptyInputs, freePlaySimulation, type LiveInputs } from "./playbackInputs";
import { DEFAULT_SEED } from "./storm";
import { uniqueSimId } from "./simIds";

// "p95 must stay under … ms" as a saved simulation's expectation: what the dialog (./LatencyBudgetDialog.tsx) finds,
// suggests and writes. docs/SIMULATIONS.md, "Latency budgets".

export type BudgetField = "p50" | "p95";

/** The budget a simulation has for this already, whoever made it. */
export function findBudget(sim: Simulation | undefined, node: string, field: BudgetField): Expectation | undefined {
  return sim?.expectations?.find(
    ({ metric, op }) => "node" in metric && metric.node === node && metric.field === field && op.startsWith("<"),
  );
}

/** A limit with some room above what was measured: a tenth more, rounded up to a number a person would pick. */
export function suggestBudget(measuredMs: number): number | undefined {
  if (!(measuredMs > 0 && Number.isFinite(measuredMs))) return undefined;
  const least = Math.max(1, measuredMs * 1.1);
  let unit = 1;
  while (least / unit > 40) unit *= least / unit > 100 ? 10 : 5;
  return Math.ceil(least / unit - 1e-9) * unit;
}

/** The simulation with this budget: its own one changed, or a new one. */
export function withBudget(
  sim: Simulation,
  node: string,
  field: BudgetField,
  value: number,
  label: string,
): Simulation {
  const own = findBudget(sim, node, field);
  const list = sim.expectations ?? [];
  return {
    ...sim,
    expectations: own
      ? list.map((e) => (e === own ? { ...e, value } : e))
      : [
          ...list,
          {
            id: uniqueSimId(
              "budget",
              list.map((e) => e.id),
            ),
            label,
            metric: { node, field },
            op: "<",
            value,
            when: "end",
          },
        ],
  };
}

const PLAYED_MS = 30_000;

/** The diagram's own traffic, or free play's as it is now, for half a minute. Undefined: nothing sends anything. */
export function ownTraffic(diagram: DiagramFile, title: string, inputs?: LiveInputs): Simulation | undefined {
  const play = freePlaySimulation(diagram, inputs ?? emptyInputs());
  const traffic = (inputs ? play.traffic : sourceTraffic(diagram))
    .map((profile) => ({ ...profile, shape: { ...profile.shape, durationMs: PLAYED_MS } }) as typeof profile)
    .filter(({ shape }) => shape.kind !== "constant" || shape.ratePerSec > 0);
  if (!traffic.length) return undefined;
  const props = Object.keys(play.setup?.props ?? {}).length > 0;
  const { traffic: rate, capacity } = play.multipliers ?? {};
  return {
    id: uniqueSimId(
      "latency-budget",
      (diagram.simulations ?? []).map((s) => s.id),
    ),
    title,
    seed: DEFAULT_SEED,
    durationMs: PLAYED_MS,
    traffic,
    ...(props ? { setup: play.setup } : {}),
    ...(rate !== 1 || capacity !== 1 ? { multipliers: play.multipliers } : {}),
    ...(play.scale !== undefined ? { scale: play.scale } : {}),
  };
}
