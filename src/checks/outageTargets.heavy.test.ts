import { expect, it } from "vitest";
import { createSimulationRun } from "../sim/simulation";
import { seeded, sweep } from "../test/outages";
import { randomSystem } from "../test/randomSystems";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import { outageSimulation, type OutageOutcome } from "./outagePlan";

// What breaks first for boundaries and connections against ordinary runs with the same fault, on random systems: as
// outageSweep.heavy.test.ts does for components. Each run has a seed of its own, and only what arrives is counted.

const RUNS = 20;
const SWEEPS = 3;
/** Points a share may be off besides chance. */
const OFF = 1.5;
const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const error = (values: readonly number[]) =>
  Math.sqrt(values.reduce((sum, v) => sum + (v - mean(values)) ** 2, 0) / (values.length - 1) / values.length);

it.each(Array.from({ length: 6 }, (_, i) => 300 + i))(
  "random system %i: a boundary's and a connection's share is what ordinary runs lose",
  (system) => {
    const file = randomSystem(system);
    const sweeps = Array.from({ length: SWEEPS }, (_, i) =>
      sweep(seeded(file, 1 + i), { simulation: "s", componentsOnly: false }),
    );
    const { plan, outcomes } = sweeps[0];
    const ctx = buildContext(file);
    const ends = arrivalsOf(ctx, plan.simulation);
    let seed = 1000;
    const play = (outage?: OutageOutcome) => {
      const counted = ends.counter();
      const got = { all: 0, steady: 0 };
      const run = createSimulationRun(
        file,
        { ...(outage ? outageSimulation(plan, outage) : plan.simulation), seed: seed++ },
        {
          onHandled(h) {
            const dots = h.dots * counted(h);
            got.all += dots;
            if (h.at >= 15_000 && h.at < 25_000) got.steady += dots;
          },
        },
      );
      run.setTraceActions(false);
      run.step(plan.simulation.durationMs!);
      return got;
    };
    const runs = (outage?: OutageOutcome) => Array.from({ length: RUNS }, () => play(outage));
    const normal = runs();
    const steady = mean(normal.map((of) => of.steady));
    const share = (of: ReturnType<typeof runs>) => of.map(({ all }) => (100 * all) / steady);
    const extras = outcomes.filter((o) => o.boundary || o.connection);
    expect(extras.length).toBeGreaterThan(0);
    const off = extras.map((o) => {
      const [before, after] = [share(normal), share(runs(o))];
      // An outage can make more arrive: a queue delivers a job that failed again, and what it had done is done twice.
      const expected = Math.max(0, Math.min(100, mean(before) - mean(after)));
      const shown = sweeps.map((s) => s.by(o.node)?.missing ?? 0);
      return {
        id: o.node,
        expected: expected.toFixed(1),
        shown: mean(shown).toFixed(1),
        within: OFF + 4 * Math.hypot(error(before), error(after), error(shown)),
        by: Math.abs(mean(shown) - expected),
      };
    });
    expect(off.filter(({ by, within }) => by > within)).toEqual([]);
    // Chance alone could hide an error only if it were large.
    expect(Math.max(...off.map(({ within }) => within))).toBeLessThan(8);
  },
  60_000,
);
