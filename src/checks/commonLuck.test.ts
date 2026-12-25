import { describe, expect, it } from "vitest";
import { cacheRuntime } from "../sim/cache/cacheRuntime";
import { createLuck } from "./commonLuck";

const family = { alive: 1, parked: 0 };
/** A message, or (with a lane) one of its copies. */
const of = (origin?: number, lane?: number) => ({ family: { origin }, lane });
const spread = (values: number[]) => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { mean, low: values.filter((v) => v < 0.1).length / values.length };
};

describe("common luck", () => {
  it("numbers messages in the order they're sent, and keeps their kind", () => {
    const luck = createLuck(1);
    expect([luck.born(family, "a", "T", 0), luck.born(family, "b", "T", 5), luck.born(family, "a", "T", 9)]).toEqual([
      0, 1, 2,
    ]);
    const [a, b, again] = luck.messages.map((m) => m.kind);
    expect(again).toBe(a);
    expect(b).not.toBe(a);
    luck.born(family, "a", "T", 9, "route");
    expect(luck.messages[3].kind).not.toBe(a);
    expect(luck.messages.map((m) => m.bornAt)).toEqual([0, 5, 9, 9]);
  });

  it("gives a message the same luck whatever happens to others, and in whatever order places are reached", () => {
    const one = createLuck(7);
    const two = createLuck(7);
    for (let i = 0; i < 50; i++) two.draw(of(i), "elsewhere", "failure");
    for (let i = 9; i >= 0; i--) two.draw(of(i), "db", "time");
    const from = (luck: typeof one) => [3, 8].map((m) => luck.draw(of(m), "db", "failure"));
    expect(from(two)).toEqual(from(one));
  });

  it("gives a retry, another place, another decision, another message and another seed luck of their own", () => {
    const luck = createLuck(7);
    const values = [
      luck.draw(of(3), "db", "failure"),
      luck.draw(of(3), "db", "failure"),
      luck.draw(of(3), "api", "failure"),
      luck.draw(of(3), "db", "time"),
      luck.draw(of(4), "db", "failure"),
      luck.draw(of(), "db", "failure"),
      createLuck(8).draw(of(3), "db", "failure"),
    ];
    expect(new Set(values).size).toBe(values.length);
  });

  it("gives copies of a message luck of their own, by the way they took", () => {
    const luck = createLuck(7);
    const lanes = [luck.lane(undefined, "a"), luck.lane(undefined, "b"), luck.lane(luck.lane(undefined, "a"), "b")];
    const values = [undefined, ...lanes].map((lane) => luck.draw(of(3, lane), "join", "failure"));
    expect(new Set(values).size).toBe(4);
    // Whichever of the others is missing.
    const alone = createLuck(7);
    expect(alone.draw(of(3, alone.lane(undefined, "b")), "join", "failure")).toBe(values[2]);
  });

  it("tells a delivery's turn by its number, whatever was asked before", () => {
    const luck = createLuck(7);
    const turns = [0, 1, 2].map((visit) => luck.draw(of(3), "queue", "turn", visit));
    expect([2, 0, 1].map((visit) => luck.draw(of(3), "queue", "turn", visit))).toEqual([turns[2], turns[0], turns[1]]);
    expect(new Set(turns).size).toBe(3);
  });

  it("keeps what shares and weights decided, the first time each did", () => {
    const luck = createLuck(1);
    luck.born(family, "a", "T", 0);
    luck.chose(of(0), "x", true);
    luck.chose(of(0), "y", false);
    luck.chose(of(0), "x", false);
    luck.chose(of(0), "y", true);
    luck.chose(of(), "z", true);
    expect(luck.messages[0].choices).toEqual(["x", "!y"]);
  });

  it("is evenly spread over messages, retries and places", () => {
    const luck = createLuck(1);
    const n = 5000;
    const all = Array.from({ length: n }, (_, i) => i);
    for (const values of [
      all.map((i) => luck.draw(of(i), "x", "share")),
      all.map(() => luck.draw(of(1), "y", "share")),
      all.map((i) => luck.draw(of(1), `place ${i}`, "share")),
      all.map((i) => createLuck(i).draw(of(1), "z", "share")),
      all.map((i) => luck.draw(of(i), "lb", "turn")),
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
      const first = Math.floor(luck.draw(of(i), "lb1", "turn") * 3);
      const second = Math.floor(luck.draw(of(i), "lb2", "turn") * 2);
      counts[first]++;
      pairs.set(`${first}${second}`, (pairs.get(`${first}${second}`) ?? 0) + 1);
    }
    for (const n of counts) expect(Math.abs(n - 100)).toBeLessThanOrEqual(3);
    expect(pairs.size).toBe(6);
    for (const n of pairs.values()) expect(Math.abs(n - 50)).toBeLessThanOrEqual(12);
  });

  it("shares them out exactly, block by block, over any number of targets", () => {
    const luck = createLuck(1);
    for (const targets of [2, 3, 7, 11, 13, 60, 61, 300]) {
      const counts = Array.from({ length: targets }, () => 0);
      const block = Math.ceil(60 / targets) * targets;
      for (let i = 0; i < 3 * block; i++)
        counts[Math.floor(luck.draw(of(i), `lb of ${targets}`, "turn", undefined, targets) * targets)]++;
      expect(new Set(counts), `${targets} targets`).toEqual(new Set([(3 * block) / targets]));
    }
  });

  it("picks a request's item, and whether it hits, whoever asked before", () => {
    const planned = { "": { rate: 100, fetchMs: 10 } };
    // Few items, which are told apart, and a rule that expires too soon for that.
    for (const policy of [
      { ttlMs: 1000, keys: 50 },
      { ttlMs: 100, keys: 20, popularity: "even" },
    ]) {
      /** What one message gets after 50 others, from a cache of its own. */
      const answer = (message: number, others: number) => {
        const luck = createLuck(7);
        const cache = cacheRuntime.compile({ rules: [], default: policy }, "cache", 7, 1, { value: 4096 }, planned);
        const ask = (i: number) =>
          cacheRuntime.lookup(cache, "Page", undefined, true, 5000, 1, (what, rule) => luck.draw(of(i), rule, what));
        for (let i = 0; i < 50; i++) ask(others + i);
        const { item, outcome } = ask(message);
        return `${item} ${outcome}`;
      };
      const messages = Array.from({ length: 60 }, (_, i) => i);
      const answers = messages.map((i) => answer(i, 1000));
      expect(messages.map((i) => answer(i, 2000))).toEqual(answers);
      // It is the message that decides, not how many came before.
      expect(new Set(answers).size).toBeGreaterThan(1);
    }
  });
});
