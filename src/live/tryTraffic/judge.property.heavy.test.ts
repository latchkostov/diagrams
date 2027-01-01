import { expect, it } from "vitest";
import { propertyRuns, propertyTimeout } from "../../test/fastCheck";
import {
  judge,
  miscountedOf,
  miswordedOf,
  overlooked,
  share,
  shares,
  unclear,
  wrongOf,
} from "../../test/judgedTraffic";
import { TAILED, TWISTED } from "../../test/randomTraffic";

// The judge of Try it in the simulation against a plain one (src/test/judgedTraffic.ts), over many random diagrams: the
// same ones every time, and more of them with FC_RUN_MULTIPLIER. Those that once went wrong are in
// judge.property.test.ts, where one that fails here belongs too.

/** At that traffic these get an answer, and the plain judge can follow them. */
const FOLLOWED = [13, 17, 22, 27, 29, 45, 63, 70, 100, 103, 125];

const numbers = (count: number, from = 1001) => Array.from({ length: propertyRuns(count) }, (_, i) => from + i);

it("never says the opposite of a plain count", { timeout: propertyTimeout(60_000) }, async ({ annotate }) => {
  const all = [
    ...numbers(60).flatMap((seed) => judge(seed, 1, 1)),
    ...numbers(12).flatMap((seed) => judge(seed, 6, 1)),
  ];
  await annotate(shares(all));
  expect([...wrongOf(all), ...miscountedOf(all), ...miswordedOf(all)]).toEqual([]);
  // It has to say something, too, and the plain one has to have followed it. An outage's own damage can't be told apart.
  expect(share(all, (j) => j.plain)).toBeGreaterThan(0.85);
  for (const says of ["holds", "fails"]) expect(share(all, (j) => j.says === says)).toBeGreaterThan(0.25);
  const usual = all.filter((j) => !j.outage);
  expect(share(usual, unclear), shares(usual)).toBeLessThan(0.2);
  expect(share(all, overlooked), shares(all)).toBeLessThan(0.05);
});

it(
  "nor where things fail by themselves, are planned for later, or are forgotten by an old revision",
  {
    timeout: propertyTimeout(60_000),
  },
  async ({ annotate }) => {
    const all = numbers(30, TWISTED + 1000).flatMap((seed) => judge(seed, 1, 1));
    await annotate(shares(all));
    expect([...wrongOf(all), ...miscountedOf(all), ...miswordedOf(all)]).toEqual([]);
    // Here it often has to say that it can't tell, but not most of the time.
    const usual = all.filter((j) => !j.outage);
    expect(share(usual, unclear), shares(usual)).toBeLessThan(0.4);
    expect(share(all, overlooked), shares(all)).toBeLessThan(0.1);
  },
);

it("nor where some answers are late by chance", { timeout: propertyTimeout(60_000) }, async ({ annotate }) => {
  const all = numbers(10, TAILED + 1000).flatMap((seed) => judge(seed, 1, 1));
  await annotate(shares(all));
  expect([...wrongOf(all), ...miscountedOf(all), ...miswordedOf(all)]).toEqual([]);
});

it("nor where a dot is several messages", { timeout: propertyTimeout(60_000) }, async ({ annotate }) => {
  const all = FOLLOWED.flatMap((seed) => [...judge(seed, 8, 6), ...judge(seed, 8, 2, 1)]);
  await annotate(shares(all));
  expect([...wrongOf(all), ...miscountedOf(all), ...miswordedOf(all)]).toEqual([]);
  expect(all.filter((j) => j.plain && !unclear(j)).length).toBeGreaterThan(20);
});
