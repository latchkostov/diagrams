import { expect, it } from "vitest";
import { followRandom, followRough, noSums } from "../test/callPathChecks";
import "./cache/cacheRuntime";

it.each([0, 1, 2, 3])("the parts of every call add up to its measured time on 100 random designs (%i)", (part) => {
  const sums = noSums();
  for (let i = 1; i <= 100; i++) followRandom(1000 + part * 100 + i, sums);
  expect(sums.calls).toBeGreaterThan(10_000);
  expect(sums.worstMs).toBeLessThan(1e-6);
  expect(sums.odd).toEqual([]);
  expect(sums.other.unknown ?? 0).toBe(0);
});

it.each([0, 1, 2, 3])("and on 100 where deliveries are refused and components pause (%i)", (part) => {
  const sums = noSums();
  for (let i = 1; i <= 100; i++) followRough(1000 + part * 100 + i, sums);
  expect(sums.calls).toBeGreaterThan(10_000);
  expect(sums.worstMs).toBeLessThan(1e-6);
  expect(sums.odd).toEqual([]);
  expect(sums.other.unknown ?? 0).toBe(0);
});
