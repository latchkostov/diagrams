import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadScaling } from "../sim/scalingBridge";
import { jumpsAgree, storyAgrees } from "../test/storyAgrees";
import { playAs, storySystem } from "../test/storySystems";

// Made-up systems against a second judge that reads the engine's state (src/test/storyJudge.ts). Many more of them,
// and every example, in ./storyAgrees.heavy.test.ts.

beforeAll(() => loadScaling());
const kinds = new Map<string, number>();
const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);

describe("every line is true, at the first moment it is, and in order", () => {
  it.each(SEEDS)("system %i", (seed) => {
    const { diagram, simulation } = storySystem(seed);
    const c = playAs(seed, diagram, simulation);
    for (const line of storyAgrees(c)) {
      const kind = line.split(" ")[1];
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    if (seed % 3 === 0) jumpsAgree(c);
    c.dispose();
  });
});

afterAll(() => {
  // A judge that never saw a fact has proved nothing about it.
  for (const kind of ["status", "boundary", "slow", "fail", "link", "threads", "queue", "retries"])
    expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(0);
});
