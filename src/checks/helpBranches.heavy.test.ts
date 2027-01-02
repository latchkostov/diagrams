import { expect, it } from "vitest";
import "../sim/cache/cacheRuntime";
import { expectBranches } from "../test/helpBranches";

// One message that makes two or three, which meet again in one place (src/test/randomBranches.ts). helpPlaces.test.ts has
// the cases this found. Each of these is ten designs.

it.each(Array.from({ length: 12 }, (_, i) => 1 + 10 * i))(
  "designs %i and the 9 after it: what each place got is what the engine handled in each branch",
  { timeout: 120_000 },
  (first) => {
    let compared = 0;
    for (let seed = first; seed < first + 10; seed++) compared += expectBranches(seed);
    expect(compared).toBeGreaterThan(3);
  },
);
