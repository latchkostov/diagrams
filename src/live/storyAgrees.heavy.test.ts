import { beforeAll, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import { jumpsAgree, storyAgrees } from "../test/storyAgrees";
import { playAs, storySystem } from "../test/storySystems";

// The wide version of ./storyAgrees.test.ts: two hundred made-up systems, and every simulation of every example on
// its own seed, some on another with somebody's hands on it. STORY_SEED plays one system again, and
// STORY_ALL plays every example twice.

beforeAll(() => loadScaling());

const one = Number(process.env.STORY_SEED ?? 0);
const from = Number(process.env.STORY_FROM ?? 1000);
const SEEDS = one ? [one] : Array.from({ length: Number(process.env.STORY_COUNT ?? 200) }, (_, i) => from + i);

describe("made-up systems", () => {
  it.each(SEEDS)("system %i", { timeout: 30_000 }, (seed) => {
    const { diagram, simulation } = storySystem(seed);
    const c = playAs(seed, diagram, simulation);
    storyAgrees(c);
    jumpsAgree(c);
    c.dispose();
  });
});

const files = import.meta.glob<DiagramFile>("../examples/*.json", { eager: true, import: "default" });
describe.skipIf(one)("the examples", () => {
  const runs = Object.entries(files).flatMap(([path, diagram]) =>
    (diagram.simulations ?? []).map((s) => [path.slice("../examples/".length, -5), s.id, diagram, s] as const),
  );
  it.each(runs)("%s: %s", { timeout: 120_000 }, (_, __, diagram, simulation) => {
    // The judge writes the whole state down a hundred times a second: twenty seconds have every fault and first time.
    const short = { ...simulation, durationMs: Math.min(20_000, simulation.durationMs ?? 20_000) };
    const own = playAs(1, diagram, short, false);
    expect(own.getState().run?.done).toBe(true);
    storyAgrees(own);
    own.dispose();
    // Another seed, and hands on it, for some of them: the made-up systems above have most of that.
    if (!process.env.STORY_ALL && simulation.id.length % 3) return;
    const other = playAs(3, diagram, { ...short, seed: (short.seed ?? 1) + 101 });
    storyAgrees(other);
    other.dispose();
  });
});
