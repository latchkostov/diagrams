import { expect, it, vi } from "vitest";
import { world } from "../test/hotKeyWorld";
import { HELP_KINDS, helpDifference, type HelpPair } from "./helpPlan";
import { playHelp } from "./helpPlay";

/** By play (each has a topic of its own) and by the number a message has in it: the partition it went to. */
const plays = vi.hoisted(() => new Map<object, Map<number, number>>());
vi.mock("../sim/keyedLines", async (original) => {
  const lines = await original<typeof import("../sim/keyedLines")>();
  return {
    ...lines,
    seat(...args: Parameters<typeof lines.seat>) {
      lines.seat(...args);
      const [topic, { order, partition }] = args;
      if (!plays.has(topic)) plays.set(topic, new Map());
      plays.get(topic)!.set(order!, partition!);
    },
  };
});

// What would help? behind a hot partition (docs/research/hot-keys.md): both sides of a comparison have the same luck, so
// a difference is the setting's. One more replica changes nothing there, and that's what it says.
it("plays the same messages in the same partitions, and sees no clear difference from one more replica", () => {
  // The key's reader takes 10/s and gets 12/s. The five others have room.
  const d = world(
    { partitions: 6, hotKeyShare: 0.4 },
    [{ props: { latencyMs: 100, concurrency: 1, replicas: 6 } }],
    24,
  );
  const pairs: HelpPair[] = [];
  const done = HELP_KINDS.filter((kind) => kind !== "replicas");
  const by: Record<string, Map<number, number>> = {};
  for (const run of [0, 1]) {
    const pair: Partial<HelpPair> = {};
    for (const step of playHelp(d, { node: "reader", wallMs: Infinity, done, runs: [run] })) {
      if (step.kind === "before") pair.before = step.outcome;
      else if (step.kind === "after") pair.after = step.outcome!;
      else continue;
      by[`${step.kind} ${run}`] = [...plays.values()].at(-1)!;
    }
    pairs.push(pair as HelpPair);
  }
  for (const run of [0, 1]) {
    const [before, after] = [by[`before ${run}`], by[`after ${run}`]];
    expect(before).not.toBe(after);
    expect(before.size).toBeGreaterThan(300);
    expect([...after]).toEqual([...before]);
    const hot = [...before.values()].filter((partition) => partition === 0).length / before.size;
    expect(Math.abs(hot - 0.5)).toBeLessThan(0.1);
  }
  // Another run has other luck.
  expect([...by["before 1"]]).not.toEqual([...by["before 0"]]);
  expect(helpDifference(pairs)).toMatchObject({ share: 0, recovery: 0 });
});
