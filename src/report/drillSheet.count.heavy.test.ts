import { expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { outageTargets, seeded } from "../test/outages";
import { disagreements } from "../test/plainCount";
import { random, randomSystem } from "../test/randomSystems";
import { troubledSystem, type Kind } from "../test/troubledSystems";

// drillSheet.count.test.ts for every example with its own rates and one of its simulations, and for many random systems,
// half of them with a lot that goes wrong anyway: some outages of each, with other seeds than their own.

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

const TROUBLED = Array.from({ length: 80 }, (_, i) => 1000 + i);
it.each(TROUBLED)(
  "troubled system %i",
  (system) => {
    const { file } = troubledSystem(system);
    for (const target of some(outageTargets(file, "s"), random(system)))
      expect(disagreements(file, target, "s"), target.id).toEqual([]);
  },
  120_000,
);

it("those systems have everything that goes wrong in them, and enough of it", () => {
  const count: Partial<Record<Kind, number>> = {};
  for (const system of TROUBLED) for (const kind of troubledSystem(system).kinds) count[kind] = (count[kind] ?? 0) + 1;
  const all: Kind[] = [
    "retries",
    "breaker",
    "fallback",
    "fails",
    "sheds",
    "setsAside",
    "injects",
    "overloaded",
    "topic",
  ];
  for (const kind of all) expect(count[kind], kind).toBeGreaterThanOrEqual(8);
});
