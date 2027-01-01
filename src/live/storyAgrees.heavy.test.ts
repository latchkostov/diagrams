import { beforeAll, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import { jumpsAgree, storyAgrees } from "../test/storyAgrees";
import { playAs, storySystem } from "../test/storySystems";

// The wide version of ./storyAgrees.test.ts, in about a minute: made-up systems, and a quarter of the examples. They are
// always the same, so no change turns red for what it didn't do. Only the nightly run has others every time
// (STORY_ROUND in .github/workflows/nightly.yml): four rounds in a row have every example. A failing test has its round
// and its system in its name:
//
//   STORY_ROUND=2973 npx vitest run --project heavy src/live/storyAgrees.heavy.test.ts   the same round again
//   STORY_SEED=2973007 …                                                                 one system
//   STORY_ALL=1 STORY_COUNT=300 …                                                        every example, and more systems

beforeAll(() => loadScaling());

const round = Number(process.env.STORY_ROUND ?? 1);
const one = Number(process.env.STORY_SEED ?? 0);
const count = Number(process.env.STORY_COUNT ?? 50);
const SEEDS = one ? [one] : Array.from({ length: count }, (_, i) => round * 1000 + i);

describe(`made-up systems of round ${round}`, () => {
  it.each(SEEDS)("STORY_SEED=%i", { timeout: 30_000 }, (seed) => {
    const { diagram, simulation } = storySystem(seed);
    const c = playAs(seed, diagram, simulation);
    storyAgrees(c);
    jumpsAgree(c);
    c.dispose();
  });
});

const files = import.meta.glob<DiagramFile>("../examples/*.json", { eager: true, import: "default" });
describe.skipIf(one)(`the examples of round ${round}`, () => {
  const runs = Object.entries(files)
    .flatMap(([path, diagram]) =>
      (diagram.simulations ?? []).map((s) => [path.slice("../examples/".length, -5), s.id, diagram, s] as const),
    )
    .filter((_, i) => process.env.STORY_ALL || i % 4 === round % 4);
  it.each(runs)("%s: %s", { timeout: 120_000 }, (_, __, diagram, simulation) => {
    // The judge writes the whole state down a hundred times a second: twenty seconds have every fault and first time.
    const short = { ...simulation, durationMs: Math.min(20_000, simulation.durationMs ?? 20_000) };
    const own = playAs(1, diagram, short, false);
    expect(own.getState().run?.done).toBe(true);
    storyAgrees(own);
    own.dispose();
    // Another seed, and hands on it, for some of them: the made-up systems above have most of that.
    if (!process.env.STORY_ALL && simulation.id.length % 3) return;
    const other = playAs(round, diagram, { ...short, seed: (short.seed ?? 1) + round });
    storyAgrees(other);
    other.dispose();
  });
});
