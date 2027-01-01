import { expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { outageTargets, seeded } from "../test/outages";
import { disagreements } from "../test/plainCount";
import { random, randomSystem } from "../test/randomSystems";

// drillSheet.count.test.ts for every example with its own rates and one of its simulations, and for many random systems: some outages of
// each, with other seeds than their own.

const OUTAGES = 3;
const examples = import.meta.glob<DiagramFile>("../examples/*.json", { eager: true, import: "default" });
const some = <T>(all: readonly T[], next: () => number) =>
  all
    .map((value) => ({ value, at: next() }))
    .sort((a, b) => a.at - b.at)
    .slice(0, OUTAGES)
    .map(({ value }) => value);

it.each(Object.entries(examples))(
  "%s",
  (_, file) => {
    const next = random(file.nodes.length);
    const saved = file.simulations ?? [];
    for (const id of [
      undefined,
      ...some(saved, next)
        .slice(0, 1)
        .map((s) => s.id),
    ]) {
      const seed = 1 + Math.floor(next() * 1000);
      const d = { ...file, simulations: file.simulations?.map((s) => ({ ...s, seed })) };
      for (const target of some(outageTargets(d, id), next))
        expect(disagreements(d, target, id), `${id} ${target.id}, seed ${seed}`).toEqual([]);
    }
  },
  300_000,
);

it.each(Array.from({ length: 40 }, (_, i) => 500 + i))(
  "random system %i",
  (system) => {
    const d = seeded(randomSystem(system), system);
    for (const target of some(outageTargets(d, "s"), random(system)))
      expect(disagreements(d, target, "s"), target.id).toEqual([]);
  },
  120_000,
);
