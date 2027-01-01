import type { Simulation } from "../model/types";

/** The seed a simulation is played with: its own, or the engine's for one that has none. */
export const seedOf = ({ seed }: Pick<Simulation, "seed">) => seed ?? 1;

/** Each run's own seed. Counted in the 32 bits the engine takes of one: past 2^53, a seed plus 1 can be itself. */
export const runSeed = (simulation: Pick<Simulation, "seed">, run: number) =>
  run ? ((seedOf(simulation) >>> 0) + run) >>> 0 : seedOf(simulation);
