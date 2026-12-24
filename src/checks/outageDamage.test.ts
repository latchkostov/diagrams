import { describe, expect, it } from "vitest";
import { damage, type Account } from "./outageDamage";

// Down from 5 s to 15 s, and 15 s to recover: what each message's two stories add up to.
const plan = { startMs: 5000, simulation: { id: "s", title: "", traffic: [], durationMs: 30_000 } };

/** What became of one message: when it arrived (at "db" unless said), when it was lost, when none was on its way. */
interface Story {
  kind?: string;
  arrived?: (number | [at: number, node: string, dots?: number])[];
  lost?: number[];
  done?: number;
}
const account = (stories: Story[]): Account => ({
  messages: stories.map(({ kind = "orders" }) => ({ kind })),
  arrived: stories.map(({ arrived }) =>
    arrived?.map((a) => {
      const [at, node, dots = 1] = typeof a === "number" ? [a, "db"] : a;
      return { at, node, dots };
    }),
  ),
  lost: stories.map(({ lost }) => lost?.map((at) => ({ at, node: "db", dots: 1 }))),
  done: stories.map(({ done }) => done),
  answering: new Set(),
  total: () => 0,
  lostAt: () => 0,
});
/** Ten messages that arrive while the component is down, to be a share of: the first ones are the test's. */
const against = (...pairs: [normal: Story, now: Story][]) => {
  const fine: Story = { arrived: [10_000], done: 10_000 };
  const rest = Array.from({ length: 10 - pairs.length }, () => fine);
  return damage(account([...pairs.map((p) => p[0]), ...rest]), account([...pairs.map((p) => p[1]), ...rest]), plan);
};
const at = (ms: number): Story => ({ arrived: [ms], done: Math.ceil(ms / 500) * 500 });
const nothing = { missing: 0, waiting: 0, recoveredMs: 0 };

describe("one message against itself", () => {
  it("is no harm when nothing changed", () => {
    expect(against([at(8000), at(8000)])).toEqual(nothing);
  });

  it("is missing when it's lost, dead-lettered or turned away, and not held up by that", () => {
    expect(against([at(8000), { lost: [8000], done: 8000 }])).toEqual({ ...nothing, missing: 10 });
    expect(against([at(8000), { done: 8000 }])).toEqual({ ...nothing, missing: 10 });
  });

  it("is on time up to a second late, and at the end of the run", () => {
    expect(against([at(20_000), at(20_900)])).toEqual(nothing);
    expect(against([at(20_000), at(22_000)])).toEqual({ ...nothing, recoveredMs: 6500 });
    expect(against([at(29_500), {}])).toEqual(nothing);
  });

  it("is held up for as long as it's behind, and back to normal is when none is", () => {
    expect(against([at(8000), at(18_000)])).toEqual({ ...nothing, recoveredMs: 2500 });
    expect(against([at(8000), {}])).toEqual({ missing: 10, waiting: 1, recoveredMs: null });
  });

  it("is held up too where it doesn't end anywhere", () => {
    expect(against([{ done: 8000 }, {}])).toEqual({ missing: 0, waiting: 1, recoveredMs: null });
  });

  it("is held up by one copy, while another is always on its way", () => {
    expect(against([{ arrived: [8000] }, { arrived: [18_000] }])).toEqual({ ...nothing, recoveredMs: 2500 });
    expect(against([{ arrived: [8000] }, {}])).toEqual({ missing: 10, waiting: 1, recoveredMs: null });
    // The other place's arrival isn't this one's, only late: this one was lost.
    const both: Story = { arrived: [8000, [17_000, "log"]], done: 17_000 };
    expect(against([both, { arrived: [[17_000, "log"]], done: 17_000 }])).toMatchObject({ recoveredMs: 0 });
  });

  it("can arrive in parts", () => {
    const parts: Story = {
      arrived: [
        [8000, "db", 0.7],
        [8100, "db", 0.1],
        [8200, "db", 0.2],
      ],
    };
    expect(against([at(8000), { ...parts, done: 8500 }])).toEqual(nothing);
    expect(against([{ arrived: [8000] }, parts])).toEqual(nothing);
    expect(against([parts, { arrived: [8000] }])).toEqual(nothing);
  });

  it("isn't back to normal while the outage still loses messages", () => {
    expect(against([at(20_000), { lost: [20_000], done: 20_000 }])).toEqual({
      ...nothing,
      missing: expect.closeTo(100 / 9),
      recoveredMs: 5000,
    });
    expect(against([at(29_600), { lost: [29_600], done: 30_000 }]).recoveredMs).toBeNull();
    // It would have been lost anyway.
    const lost = { lost: [20_000], done: 20_000 };
    expect(against([lost, lost])).toEqual(nothing);
  });
});

describe("one message in the place of another", () => {
  const turnedAway: Story = { done: 8000 };

  it("is no harm, among messages of a kind", () => {
    expect(against([at(8000), turnedAway], [turnedAway, at(8000)])).toEqual(nothing);
    expect(
      against(
        [at(8000), turnedAway],
        [
          { ...turnedAway, kind: "refunds" },
          { ...at(8000), kind: "refunds" },
        ],
      ),
    ).toMatchObject({
      missing: expect.closeTo(100 / 9),
    });
  });

  it("doesn't count when it got through anyway and only arrived twice", () => {
    expect(against([at(8000), turnedAway], [at(9000), { arrived: [9000, 9100], done: 9500 }])).toEqual({
      ...nothing,
      missing: 10,
    });
  });

  it("isn't held up when another of its kind isn't any more", () => {
    expect(against([at(16_000), {}], [{}, at(16_000)])).toEqual(nothing);
    // Done, but short: that isn't getting through sooner.
    expect(against([at(16_000), {}], [{ arrived: [16_000] }, { done: 16_000 }])).toMatchObject({ waiting: 1 });
  });

  it("is lost no later than normal when another was lost at about the same moment", () => {
    const lost: Story = { lost: [20_000], done: 20_000 };
    const spared = at(20_600);
    expect(against([spared, lost], [{ ...lost, lost: [20_700] }, spared])).toEqual(nothing);
  });
});

describe("the share", () => {
  it("is at most an outage's length of a kind, and of what usually arrives when a path is a slow one", () => {
    // Ten arrive after the component is back, 4 in 10 s on average.
    const late = Array.from({ length: 10 }, (_, i) => at(16_000 + i * 1000));
    const now = (lost: number) => late.map((s, i) => (i < lost ? { done: s.done } : s));
    expect(damage(account(late), account(now(2)), plan).missing).toBe(50);
    expect(damage(account(late), account(now(9)), plan).missing).toBe(100);
  });
  it("is none when nothing arrives anywhere", () => {
    expect(damage(account([{ done: 8000 }]), account([{}]), plan).missing).toBeNull();
  });
});
