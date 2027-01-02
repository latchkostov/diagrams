import { expect } from "vitest";
import { ENOUGH, type HelpKind } from "../checks/helpPlan";
import { messagesIn, play } from "./helpMeasures";
import { randomBranches, randomWorkers } from "./randomBranches";

const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

/** What a change does to one design, by place and by branch. Undefined: there's nothing to compare. */
export function branchesOf(seed: number) {
  const { diagram, last, meet, shared } = randomBranches(seed);
  const kind = (["retry", "timeout", "breaker"] as const satisfies HelpKind[])[seed % 3];
  const trouble = seed % 4 ? "slow" : "down";
  let played: ReturnType<typeof play>;
  try {
    played = play(diagram, trouble, shared, kind);
  } catch {
    return undefined; // This change isn't for this design.
  }
  const { pairs, did, change } = played;
  if (!change || !pairs?.length || pairs[0].before.there < ENOUGH) return undefined;
  const runs = messagesIn(
    diagram,
    { node: shared, ...(trouble === "slow" && { slow: true }) },
    change,
    pairs.map((_, run) => run),
  );
  return {
    kind,
    trouble,
    did,
    pairs,
    runs: runs.map((run, i) => {
      const [before, after] = [run.before(last), run.after(last)];
      const at = ({ places }: (typeof pairs)[number]["after"]) => sum(meet.map((id) => places[id] ?? 0));
      return {
        least: after[0] - before[1],
        most: after[1] - before[0],
        says: at(pairs[i].after) - at(pairs[i].before),
        // Few enough to go by: more of them, and nothing is said.
        twice: (pairs[i].before.twice ?? 0) + (pairs[i].after.twice ?? 0),
      };
    }),
  };
}

/** Says 1 if it compared something. */
export function expectBranches(seed: number): number {
  const of = branchesOf(seed);
  if (!of) return 0;
  const { did, runs } = of;
  if (did.unsure) return 1;
  for (const { least, most, says, twice } of runs) {
    expect(says, `${seed}`).toBeGreaterThan(least - twice - 1);
    expect(says, `${seed}`).toBeLessThan(most + twice + 1);
  }
  if (did.share === -1 || did.arrives === "more")
    expect(Math.min(...runs.map(({ most }) => most)), `${seed}`).toBeGreaterThan(0);
  if (did.share === 1 || did.arrives === "less")
    expect(Math.max(...runs.map(({ least }) => least)), `${seed}`).toBeLessThan(0);
  return 1;
}

/** The same for consumers of one queue, by place: what each got is what the engine handled on the way there, once each. */
export function workersOf(seed: number) {
  const { diagram, places, shared } = randomWorkers(seed);
  const kind = (["breaker", "fallback", "retry", "timeout"] as const satisfies HelpKind[])[seed % 4];
  let played: ReturnType<typeof play>;
  try {
    played = play(diagram, "slow", shared, kind);
  } catch {
    return undefined;
  }
  const { pairs, did, change } = played;
  if (!change || !pairs?.length || pairs[0].before.there < ENOUGH) return undefined;
  const runs = messagesIn(
    diagram,
    { node: shared, slow: true },
    change,
    pairs.map((_, run) => run),
  );
  return {
    kind,
    did,
    pairs,
    places: places.map(({ at, by }) => ({
      at,
      runs: runs.map((run, i) => {
        const [usualLeast, usualMost] = run.normal(by);
        const [before, after] = (["before", "after"] as const).map((of) => {
          const [least, most] = run[of](by);
          const says = sum(at.map((id) => pairs[i][of].places[id] ?? 0));
          const twice = pairs[i][of].twice ?? 0;
          return { says, twice, least: least - usualMost, most: most - usualLeast };
        });
        return { before, after };
      }),
    })),
  };
}

/** Says 1 if it compared something. */
export function expectWorkers(seed: number): number {
  const of = workersOf(seed);
  if (!of) return 0;
  const { did, places } = of;
  if (did.unsure) return 1;
  for (const { at, runs } of places)
    for (const { says, twice, least, most } of runs.flatMap(({ before, after }) => [before, after])) {
      expect(says, `${seed}: ${at.join()}`).toBeGreaterThan(least - twice - 1);
      expect(says, `${seed}: ${at.join()}`).toBeLessThan(most + twice + 1);
    }
  /** Whether every run leaves room for more, or for less, in one of the places. */
  const can = (way: 1 | -1) =>
    places.some(({ runs }) =>
      runs.every(({ before, after }) => (way > 0 ? after.most - before.least > 0 : after.least - before.most < 0)),
    );
  if (did.share === -1 || did.arrives === "more" || did.mixed) expect(can(1), `${seed}`).toBe(true);
  if (did.share === 1 || did.arrives === "less" || did.mixed) expect(can(-1), `${seed}`).toBe(true);
  return 1;
}
