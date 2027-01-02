import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import "../sim/cache/cacheRuntime";
import { expectHonest, expectNoDifference, outages, play, together } from "../test/helpMeasures";
import { helpDifference } from "./helpPlan";

// helpTrouble.test.ts has a few of these. Each case is a handful of random designs.

const from = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i);

it.each(from(0, 5).map((i) => 1 + 8 * i))(
  "designs %i and the 7 after it: answers are the engine's own count, and no percentage hides one that is missing",
  { timeout: 60_000 },
  (first) => {
    expect(from(first, 8).reduce((sum, seed) => sum + expectHonest(seed), 0)).toBeGreaterThan(4);
  },
);

it.each(from(1, 12))("design %i by other names is never better or worse", { timeout: 60_000 }, (seed) => {
  expectNoDifference(seed);
});

describe("Black Friday commerce", () => {
  const shop = JSON.parse(readFileSync("src/examples/black-friday-commerce.json", "utf8")) as DiagramFile;
  it("two senders that take each other's messages lose none of them", { timeout: 60_000 }, () => {
    // An order makes two notifications, and with one sender down the other rightly gets both.
    for (const of of outages(shop, ["push", "email"], null)) {
      const [usually, now] = together(of, ["push", "email"]);
      expect(now).toBeCloseTo(usually, 5);
      expect(of.outcome).toMatchObject({ lost: 0, deadLettered: 0, waiting: 0 });
      expect(of.share).toBe(0);
      // And as one place they're no place that got less.
      expect(Object.values(of.places).every((n) => Math.abs(n) < 1e-6)).toBe(true);
    }
  });
  it(
    "a change that costs more answers after the outage says so, though the share has no room for it",
    { timeout: 60_000 },
    () => {
      const pairs = play(shop, "down", "checkout-api", "breaker", [0], null).pairs;
      const [{ before, after }] = pairs;
      expect(after.places.web).toBeLessThan(before.places.web - 90);
      expect(after.places.app).toBeLessThan(before.places.app - 60);
      expect(Math.abs(after.share! - before.share!)).toBeLessThan(2);
      // One run stands in for the eight here, which all show the same.
      expect(helpDifference(pairs)).toMatchObject({ share: 0, arrives: "less" });
    },
  );
});
