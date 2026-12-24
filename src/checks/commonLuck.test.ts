import { describe, expect, it } from "vitest";
import { createLuck } from "./commonLuck";

const family = { alive: 1, parked: 0 };
const spread = (values: number[]) => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { mean, low: values.filter((v) => v < 0.1).length / values.length };
};

describe("common luck", () => {
  it("numbers messages in the order they're sent, and keeps their kind", () => {
    const luck = createLuck(1);
    expect([luck.born(family, "a", "T"), luck.born(family, "b", "T"), luck.born(family, "a", "T")]).toEqual([0, 1, 2]);
    const [a, b, again] = luck.messages.map((m) => m.kind);
    expect(again).toBe(a);
    expect(b).not.toBe(a);
    luck.born(family, "a", "T", "route");
    expect(luck.messages[3].kind).not.toBe(a);
  });

  it("gives a message the same luck whatever happens to others, and in whatever order places are reached", () => {
    const one = createLuck(7);
    const two = createLuck(7);
    for (let i = 0; i < 50; i++) two.draw(i, "elsewhere", "failure");
    for (let i = 9; i >= 0; i--) two.draw(i, "db", "time");
    const from = (luck: typeof one) => [3, 8].map((m) => luck.draw(m, "db", "failure"));
    expect(from(two)).toEqual(from(one));
  });

  it("gives a retry, another place, another decision, another message and another seed luck of their own", () => {
    const luck = createLuck(7);
    const values = [
      luck.draw(3, "db", "failure"),
      luck.draw(3, "db", "failure"),
      luck.draw(3, "api", "failure"),
      luck.draw(3, "db", "time"),
      luck.draw(4, "db", "failure"),
      luck.draw(undefined, "db", "failure"),
      createLuck(8).draw(3, "db", "failure"),
    ];
    expect(new Set(values).size).toBe(values.length);
  });

  it("is evenly spread over messages, retries and places", () => {
    const luck = createLuck(1);
    const n = 5000;
    const all = Array.from({ length: n }, (_, i) => i);
    for (const values of [
      all.map((i) => luck.draw(i, "x", "share")),
      all.map(() => luck.draw(1, "y", "share")),
      all.map((i) => luck.draw(1, `place ${i}`, "share")),
      all.map((i) => createLuck(i).draw(1, "z", "share")),
      all.map((i) => luck.draw(i, "lb", "turn")),
    ]) {
      expect(Math.abs(spread(values).mean - 0.5)).toBeLessThan(0.02);
      expect(Math.abs(spread(values).low - 0.1)).toBeLessThan(0.02);
      expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...values)).toBeLessThan(1);
    }
  });

  it("shares out a load balancer's turns evenly, also over a few messages and a second balancer", () => {
    const luck = createLuck(1);
    const pairs = new Map<string, number>();
    const counts = [0, 0, 0];
    for (let i = 0; i < 300; i++) {
      const first = Math.floor(luck.draw(i, "lb1", "turn") * 3);
      const second = Math.floor(luck.draw(i, "lb2", "turn") * 2);
      counts[first]++;
      pairs.set(`${first}${second}`, (pairs.get(`${first}${second}`) ?? 0) + 1);
    }
    for (const n of counts) expect(Math.abs(n - 100)).toBeLessThanOrEqual(3);
    expect(pairs.size).toBe(6);
    for (const n of pairs.values()) expect(Math.abs(n - 50)).toBeLessThanOrEqual(12);
  });
});
