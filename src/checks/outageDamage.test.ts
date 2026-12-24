import { describe, expect, it } from "vitest";
import { damage, type Account } from "./outageDamage";

// Down from 5 s to 15 s, and 15 s to recover: what each message's two stories add up to.
const plan = { startMs: 5000, simulation: { id: "s", title: "", traffic: [], durationMs: 30_000 } };

/** What became of one message: when it arrived (at "db" unless said), when it was lost, when none was on its way. */
interface Story {
  kind?: string;
  choices?: string[];
  /** Sent while the component is down, unless said. */
  born?: number;
  /** Whether it would get to the component while that is down: it does, unless said. */
  meets?: boolean;
  arrived?: (number | [at: number, node: string, dots?: number])[];
  lost?: number[];
  done?: number;
  /** Where it is at the end, if it isn't done: in the queue before every end, unless said. */
  still?: string[];
}
const account = (stories: Story[]): Account => ({
  messages: stories.map(({ kind = "orders", choices = [], born = 8000 }) => ({ kind, choices, bornAt: born })),
  arrived: stories.map(({ arrived }) =>
    arrived?.map((a) => {
      const [at, node, dots = 1] = typeof a === "number" ? [a, "db"] : a;
      return { at, node, dots };
    }),
  ),
  lost: stories.map(({ lost }) => lost?.map((at) => ({ at, node: "db", dots: 1 }))),
  done: stories.map(({ done }) => done),
  still: stories.map(({ done, still = ["queue"] }) => (done === undefined ? new Set(still) : undefined)),
  visitors: new Map([["x", Uint8Array.from(stories, ({ meets = true }) => (meets ? 2 : 0))]]),
  answering: new Set(),
  totals: new Map(),
});
const leads = (from: string, to: string) => from === "queue" || from === to;
const harm = (normal: Story[], now: Story[]) => damage(account(normal), account(now), plan, "x", leads);
/** Ten messages that would get to the component while it's down, to be a share of: the first ones are the test's. */
const against = (...pairs: [normal: Story, now: Story][]) => {
  const fine: Story = { arrived: [10_000], done: 10_000 };
  const rest = Array.from({ length: 10 - pairs.length }, () => fine);
  return harm([...pairs.map((p) => p[0]), ...rest], [...pairs.map((p) => p[1]), ...rest]);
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

  it("isn't held up when it was dropped, though another copy still waits somewhere else in both runs", () => {
    // One copy goes to the database, one to a slow queue it can't get to the database from.
    const normal: Story = { arrived: [8000], still: ["elsewhere"] };
    expect(against([normal, { still: ["elsewhere"] }])).toEqual({ ...nothing, missing: 10 });
    expect(against([normal, { still: ["elsewhere", "queue"] }])).toEqual({
      missing: 10,
      waiting: 1,
      recoveredMs: null,
    });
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
      missing: 10,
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

  it("is another kind where a share or a weight sent it another way", () => {
    const way = (story: Story, choice: string): Story => ({ ...story, choices: [choice] });
    expect(
      against([way(at(8000), "a"), way(turnedAway, "a")], [way(turnedAway, "b"), way(at(8000), "b")]).missing,
    ).toBeGreaterThan(9);
    // A run in which it got further knows more of its way, and says it for both.
    expect(against([way(at(8000), "a"), turnedAway], [turnedAway, way(at(8000), "a")]).missing).toBe(0);
  });

  it("makes up for one message lost, not for every one lost at about that time", () => {
    const lostAt = (ms: number): Story => ({ lost: [ms], done: ms });
    const times = [20_000, 20_500, 21_000, 21_500, 22_000];
    const pairs = times.map((ms): [Story, Story] => [at(ms), lostAt(ms)]);
    expect(against(...pairs, [lostAt(21_000), at(21_000)])).toMatchObject({
      missing: expect.closeTo(100 * (4 / 9)),
      recoveredMs: 7000,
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
  it("is of the messages that would have got to the component while it was down, however slow the way on", () => {
    // They all arrive after the component is back.
    const late = Array.from({ length: 10 }, (_, i) => at(16_000 + i * 1000));
    const now = (lost: number) => late.map((s, i) => (i < lost ? { done: s.done } : s));
    expect(harm(late, now(2)).missing).toBeCloseTo(20);
    expect(harm(late, now(9)).missing).toBeCloseTo(90);
    // One in four of another kind of traffic gets there: it is a fourth of the traffic too.
    const others = Array.from({ length: 30 }, (_, i): Story => ({ ...at(27_000), born: 26_000 + i, meets: false }));
    const both = Array.from({ length: 3 }, (_, i): Story => ({ ...at(1000), born: i, meets: true }));
    expect(harm([...late, ...both], [...now(2), ...both]).missing).toBeCloseTo((100 * 2) / 13);
    expect(harm([...late, ...others], [...now(2), ...others]).missing).toBeCloseTo(20 / 4);
  });

  it("gives each way a share or a weight decides its own part", () => {
    const by = (choice: string): Story => ({ ...at(8000), choices: [choice], meets: choice === "a" });
    const normal = [...Array.from({ length: 3 }, () => by("a")), ...Array.from({ length: 7 }, () => by("b"))];
    const now = normal.map((s) => (s.meets ? { ...s, arrived: undefined } : s));
    expect(harm(normal, now).missing).toBeCloseTo(30);
  });

  it("adds what others lose in a cascade, up to all of a kind", () => {
    const first = Array.from({ length: 10 }, () => at(8000));
    const later = Array.from({ length: 10 }, (): Story => ({ ...at(20_000), born: 19_000, meets: false }));
    const gone = (all: Story[], count: number) => all.map((s, i) => (i < count ? { done: s.done } : s));
    const part = harm([...first, ...later], [...gone(first, 5), ...later]).missing!;
    expect(harm([...first, ...later], [...gone(first, 5), ...gone(later, 2)]).missing).toBeGreaterThan(part);
    expect(harm([...first, ...later], [...gone(first, 10), ...gone(later, 10)]).missing).toBeCloseTo(100);
  });

  it("counts a message that isn't done at the end for all that one of its kind delivers", () => {
    const done: Story = { arrived: [8000, [9000, "log"]], done: 9000 };
    const open: Story = { arrived: [8000], still: ["slow"] };
    // Both are short of the first of two arrivals.
    const now = [
      { ...done, arrived: [[9000, "log"]] as Story["arrived"] },
      { ...open, arrived: [] },
    ];
    expect(harm([done, open], now).missing).toBeCloseTo(50);
  });

  it("is none when nothing arrives anywhere", () => {
    expect(harm([{ done: 8000 }], [{}]).missing).toBeNull();
  });
});
