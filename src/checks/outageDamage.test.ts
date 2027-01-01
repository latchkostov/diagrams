import { describe, expect, it } from "vitest";
import { damage, SAMPLE_MS, type Account } from "./outageDamage";

// Down from 5 s to 15 s, and 15 s to recover: what each message's two stories add up to.
const plan = { startMs: 5000, simulation: { id: "s", title: "", traffic: [], durationMs: 30_000 } };

/** What became of one message: when it arrived (at "db" unless said), when it was lost, when none was on its way. */
interface Story {
  kind?: string;
  choices?: string[];
  /** Sent while the component is down, unless said. */
  born?: number;
  /** Whether it would get to the component while that is down: it does as soon as it's sent, unless said. */
  meets?: boolean;
  /** When it gets there at another time. */
  visits?: number;
  arrived?: (number | [at: number, node: string, dots?: number])[];
  lost?: number[];
  done?: number;
  /** Where it is at the end, if it isn't done: in the queue before every end, unless said. */
  still?: string[];
}
/** When each message was at a component. */
const seen = (at: (number | undefined)[], stories: Story[] = []) => {
  const first = Uint16Array.from(at, (ms) => (ms === undefined ? 0 : Math.max(1, Math.ceil(ms / SAMPLE_MS))));
  return { first, last: first, met: Uint8Array.from(stories, ({ meets = true }) => (meets ? 1 : 0)) };
};
const account = (stories: Story[]): Account => ({
  messages: stories.map(({ kind = "orders", choices = [], born = 8000 }) => ({ kind, choices, bornAt: born })),
  arrived: stories.map(({ arrived }) =>
    arrived?.map((a) => {
      const [at, node, dots = 1] = typeof a === "number" ? [a, "db"] : a;
      return { at, node, dots };
    }),
  ),
  lost: stories.map(({ lost }) => lost?.map((at) => ({ at, node: "db", dots: 1 }))),
  hurt: [],
  done: stories.map(({ done }) => done),
  still: stories.map(({ done, still = ["queue"] }) => (done === undefined ? new Set(still) : undefined)),
  visits: new Map([
    // They all go through the queue.
    ["queue", seen(stories.map(({ born = 8000 }) => born))],
    [
      "x",
      seen(
        stories.map(({ meets = true, born = 8000, visits = meets ? born : undefined }) => visits),
        stories,
      ),
    ],
  ]),
  ways: new Map(),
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

  it("is on time up to a second late", () => {
    expect(against([at(20_000), at(20_900)])).toEqual(nothing);
    expect(against([at(20_000), at(22_000)])).toEqual({ ...nothing, recoveredMs: 6500 });
  });

  it("is held up for as long as it's behind, and back to normal is when none is", () => {
    expect(against([at(8000), at(18_000)])).toEqual({ ...nothing, recoveredMs: 2500 });
    expect(against([at(8000), {}])).toEqual({ missing: 10, waiting: 1, recoveredMs: null });
  });

  it("is held up at the end if it normally had arrived, however shortly before", () => {
    expect(against([at(29_990), {}])).toEqual({ missing: 10, waiting: 1, recoveredMs: null });
    expect(against([{}, {}])).toEqual(nothing);
    // Lost is lost.
    expect(against([at(29_990), { done: 30_000 }])).toMatchObject({ missing: 10, waiting: 0 });
  });

  it("is held up only if more are than normally", () => {
    const now = at(29_990);
    expect(against([now, {}], [{}, now])).toEqual(nothing);
    expect(against([now, {}], [now, {}], [{}, now])).toMatchObject({ missing: expect.closeTo(100 / 9), waiting: 1 });
    // On its way somewhere else: that doesn't make up for it.
    const log: Story = { arrived: [[29_990, "log"]], done: 30_000 };
    expect(against([now, {}], [{}, log])).toMatchObject({ waiting: 1 });
    expect(against([now, {}], [{}, log]).missing).toBeGreaterThan(9);
  });

  it("can be one of a few that don't keep the rest from being back to normal", () => {
    const many = (waiting: number, due: number) => {
      const normal = Array.from({ length: 200 }, (_, i) => (i < waiting ? at(due) : at(10_000)));
      return harm(
        normal,
        normal.map((s, i) => (i < waiting ? {} : s)),
      );
    };
    // The share and the count don't round them off.
    expect(many(1, 29_500)).toEqual({ missing: expect.closeTo(0.5), waiting: 1, recoveredMs: 0 });
    expect(many(3, 29_500)).toEqual({ missing: expect.closeTo(1.5), waiting: 3, recoveredMs: null });
    // At one per cent the share says so, and so does this.
    const exact = Array.from({ length: 100 }, (_, i) => at(i ? 10_000 : 29_500));
    expect(
      harm(
        exact,
        exact.map((s, i) => (i ? s : {})),
      ),
    ).toEqual({ missing: expect.closeTo(1), waiting: 1, recoveredMs: null });
    // Late is late.
    expect(many(1, 28_000)).toEqual({ missing: expect.closeTo(0.5), waiting: 1, recoveredMs: null });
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

  it("is back to normal when the last late one has arrived, however shortly before the end", () => {
    expect(against([at(25_000), at(29_930)])).toEqual({ missing: 0, waiting: 0, recoveredMs: 14_500 });
    expect(against([at(25_000), { lost: [29_930], done: 30_000 }]).recoveredMs).toBeNull();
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

  it("doesn't count when it was about to get through anyway", () => {
    const lost: Story = { lost: [8000], done: 8000 };
    expect(against([at(8000), lost], [{}, at(29_950)]).missing).toBeGreaterThan(9);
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

  it("is the same for equal targets however slow one is, and however many are still there at the end", () => {
    // With the last, the end comes before the first of them is done.
    for (const slowMs of [2000, 10_000, 20_000, 40_000]) {
      const sent = Array.from({ length: 300 }, (_, i): { slow: boolean; story: Story } => {
        const slow = i % 2 > 0;
        const born = i * 100;
        const end = born + (slow ? slowMs : 50);
        // The last two haven't got to either.
        const still = [i < 298 ? "slow" : "queue"];
        return { slow, story: end <= 30_000 && i < 298 ? { ...at(end), born } : { born, still } };
      });
      const share = (down: "slow" | "quick") => {
        const normal = sent.map(({ slow, story }): Story => {
          const { born = 0, done = Infinity, still } = story;
          const mine = slow === (down === "slow") && !still?.includes("queue");
          // In it at some time from 5 s to 15 s.
          return { ...story, visits: mine ? born : undefined, meets: mine && done >= 5000 && born < 15_000 };
        });
        const now = normal.map((s) => (s.meets ? { ...s, arrived: undefined } : s));
        return harm(normal, now).missing!;
      };
      expect(Math.abs(share("quick") - 50), `${slowMs} ms`).toBeLessThan(1);
      if (slowMs < 25_000) expect(Math.abs(share("slow") - 50), `${slowMs} ms`).toBeLessThan(1);
    }
  });

  it("weighs what gets to the component by what it delivers", () => {
    // Every other one goes to a target that writes to two places.
    const two: Story = { arrived: [8000, [8000, "log"]], done: 8000 };
    const one: Story = { ...at(8000), meets: false };
    const normal = Array.from({ length: 10 }, (_, i) => (i % 2 ? two : one));
    expect(
      harm(
        normal,
        normal.map((s) => (s === two ? { done: 8000 } : s)),
      ).missing,
    ).toBeCloseTo(200 / 3);
    const other = normal.map((s) => ({ ...s, meets: s === one }));
    expect(
      harm(
        other,
        other.map((s) => (s.meets ? { done: 8000 } : s)),
      ).missing,
    ).toBeCloseTo(100 / 3);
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

  it("weighs what others lose by the traffic, also where little of it arrives by the end", () => {
    const passing = (s: Story): Story => ({ ...s, kind: "others", meets: false });
    const open = Array.from({ length: 10 }, () => passing({}));
    // Two sent before, of whom one gets there then, on a second pass, and is lost: one for ten sent.
    const before = [passing({ ...at(20_000), born: 1000 }), passing({ ...at(20_000), born: 1000 })];
    expect(harm([...before, ...open], [passing({ born: 1000, done: 20_000 }), before[1], ...open]).missing).toBeCloseTo(
      10,
    );
    // Of ten sent then that are all lost, only five can be seen missing by the end.
    const sent = Array.from({ length: 5 }, () => passing(at(25_000)));
    const lost = Array.from({ length: 10 }, () => passing({ done: 9000 }));
    expect(harm([...sent, ...open.slice(5)], lost).missing).toBeCloseTo(100);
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

  it("stays a number where only a message that isn't done delivered anything", () => {
    const fails: Story = { kind: "others", lost: [8000], done: 8000 };
    const open: Story = { kind: "others", arrived: [9000], still: ["slow"] };
    const now: Story[] = [at(8000), fails, { kind: "others", lost: [9000], done: 9000 }];
    expect(harm([at(8000), fails, open], now).missing).toBe(0);
  });

  it("is none when nothing arrives anywhere", () => {
    expect(harm([{ done: 8000 }], [{}]).missing).toBeNull();
  });
});
