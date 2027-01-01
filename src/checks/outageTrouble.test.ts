import { describe, expect, it } from "vitest";
import { edge, node } from "../test/outages";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import type { Account } from "./outageDamage";
import { troubleOf, waitsMore } from "./outageTrouble";

// Each definition of outageTrouble.ts by itself, on made-up accounts. Whether they say the same as a second count in
// whole simulations is for drillSheet.count.test.ts.

const ctx = buildContext({
  format: "diagrams/v1",
  title: "T",
  nodes: [
    node("web", "client.browser", { ratePerSec: 1 }),
    node("api", "service.node"),
    node("worker", "service.node"),
    node("db", "postgres"),
    node("queue", "aws.sqs"),
    node("dead", "aws.sqs"),
  ],
  edges: [
    edge("web", "api"),
    edge("api", "db"),
    edge("api", "queue", "async"),
    edge("queue", "worker", "async"),
    edge("queue", "dead", "async", { dlq: true }),
  ],
});
const ends = arrivalsOf(ctx, { traffic: [] });
/** Down from 5 to 15 s, in a run of 30 s. Everything here is in seconds. */
const [START, BACK, END] = [5, 15, 30];
const ms = (seconds: number) => Math.round(seconds * 1000);

type At = Record<number, number>;
interface Story {
  /** By component, when how many go wrong, and how many wait from then to the next one given. */
  harm?: Record<string, At>;
  waiting?: Record<string, At>;
  losses?: { at: number; node: string; origin?: number; told?: number; dots?: number; via?: string; out?: boolean }[];
  done?: (number | undefined)[];
  /** By component, when it handled which messages, and by message, where it still is at the end. */
  handled?: Record<string, (number | undefined)[]>;
  still?: (string | undefined)[];
}
const account = ({ harm = {}, waiting = {}, losses = [], done = [], handled = {}, still = [] }: Story): Account => {
  const each = <T>(value: (id: string) => T) => new Map([...ctx.nodes.keys()].map((id) => [id, value(id)]));
  const events = (at: At = {}) => Object.entries(at).map(([s, dots]) => ({ at: ms(Number(s)), dots }));
  return {
    harm: each((id) => events(harm[id]).sort((a, b) => a.at - b.at)),
    waiting: each((id) => {
      const by = new Map(events(waiting[id]).map(({ at, dots }) => [at / 10, dots]));
      let now = 0;
      return Float64Array.from({ length: END * 100 + 1 }, (_, i) => (now = by.get(i) ?? now));
    }),
    losses: losses.map((l) => ({ origin: 1, dots: 1, out: false, ...l, at: ms(l.at), told: ms(l.told ?? l.at) })),
    done: done.map((s) => (s === undefined ? undefined : ms(s))),
    handled: each((id) => handled[id]?.map((s) => (s === undefined ? undefined : ms(s))) ?? []),
    still: still.map((at) => at && new Set([at])),
  } as unknown as Account;
};
const db = { node: "db" };
const trouble = (now: Story, normal: Story = {}, outage: Parameters<typeof troubleOf>[4] = db) => {
  const all = troubleOf(ctx, START * 1000, account(normal), account(now), outage, ends.leads);
  const { since, last, recoveredMs } = all;
  // First, last, recovery, whatever the story.
  for (const first of since.values()) expect(first).toBeLessThanOrEqual(last!);
  if (typeof recoveredMs === "number" && last) expect(last).toBeLessThanOrEqual(BACK * 1000 + recoveredMs);
  return {
    since: Object.fromEntries([...since].map(([id, at]) => [id, at / 1000])),
    back: typeof recoveredMs === "number" ? recoveredMs / 1000 : recoveredMs,
  };
};
/** When it's back to normal after going wrong at these times. */
const over = (at: readonly number[], normally: readonly number[] = []) => {
  const wrong = (of: readonly number[]) => ({ harm: { api: Object.fromEntries(of.map((i) => [i, 1])) } });
  return trouble(wrong(at), wrong(normally)).back;
};

it("is none when nothing is different", () => {
  const some: Story = { harm: { api: { 6: 1, 20: 2 } }, waiting: { queue: { 2: 50 } }, done: [10, undefined] };
  expect(trouble({}, {})).toEqual({ since: {}, back: 0 });
  expect(trouble(some, some)).toEqual({ since: {}, back: 0 });
});

describe("what is beyond normal", () => {
  const since = (now: At, normal: At) => trouble({ harm: { api: now } }, { harm: { api: normal } }).since.api;

  it("isn't what is at most a second sooner or later", () => {
    for (const normally of [9, 9.5, 10, 10.5, 11]) expect(since({ 10: 1 }, { [normally]: 1 })).toBeUndefined();
    for (const normally of [8.99, 11.01]) expect(since({ 10: 1 }, { [normally]: 1 })).toBe(10);
  });

  it("is what is left once each made up for one, in order of time", () => {
    expect(since({ 9.5: 1, 10.5: 1 }, { 10: 2 })).toBeUndefined();
    expect(since({ 9.5: 1, 10.5: 1, 11: 1 }, { 10: 2 })).toBe(11);
    expect(since({ 10: 2.5 }, { 10: 2 })).toBe(10);
    // As many as there can be: the first takes the one that only it can.
    expect(since({ 10: 1, 11: 1 }, { 9: 1, 10.5: 1 })).toBeUndefined();
  });

  it("is where it is, though the same goes wrong all the time", () => {
    const always = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [5.05 + i / 5, 1]));
    expect(since({ ...always, 16.1: 1 }, always)).toBe(16.1);
    expect(trouble({ harm: { api: { ...always, 16.1: 1 } } }, { harm: { api: always } }).back).toBe(1.1);
  });

  it("isn't less than normally, and what goes well in one place makes up for nothing in another", () => {
    expect(trouble({}, { harm: { api: { 10: 5 } } })).toEqual({ since: {}, back: 0 });
    expect(trouble({ harm: { api: { 10: 1 } } }, { harm: { worker: { 10: 1 } } }).since).toEqual({ api: 10 });
  });

  it("isn't rounding", () => {
    expect(since({ 10: 1 + 1e-9 }, { 10: 1 })).toBeUndefined();
  });
});

describe("whose it is", () => {
  const lost = (loss: Partial<NonNullable<Story["losses"]>[number]>, outage?: Parameters<typeof troubleOf>[4]) =>
    trouble({ losses: [{ at: 10, node: "db", ...loss }] }, {}, outage).since;

  it("is the sender's when it's lost at something that is down, or the component's own", () => {
    expect(lost({ via: "api-db", out: true })).toEqual({ api: 10 });
    expect(lost({ via: "web-api", node: "api" })).toEqual({ api: 10 });
    expect(lost({ via: "api-db", out: true, at: START })).toEqual({ api: START });
    // It sets a message aside for good, say: that is down as well.
    expect(lost({ via: "api-db" })).toEqual({ api: 10 });
    expect(lost({ via: "api-db", at: BACK })).toEqual({ api: BACK });
    expect(lost({ via: "api-db", at: BACK + 0.01 })).toEqual({ db: BACK + 0.01 });
  });

  it("is nobody's when nobody sent it, or the sender is down too", () => {
    expect(lost({ out: true })).toEqual({});
    const zone = { node: "zone", boundary: { down: ["api", "db"], keeps: [] } };
    expect(lost({ via: "api-db", out: true }, zone)).toEqual({});
    expect(lost({ via: "web-api", node: "api", out: true }, zone)).toEqual({ web: 10 });
  });

  it("is the sender's along a cut, but the component's when it had got there", () => {
    const cut = { node: "api-db", connection: { from: "api", to: "db" } };
    expect(lost({ via: "api-db", out: true }, cut)).toEqual({ api: 10 });
    expect(lost({ via: "api-db" }, cut)).toEqual({ db: 10 });
  });

  it("is from when it was lost, when what failed before the outage is only lost because of it", () => {
    const early = { at: 1.8, node: "worker", via: "queue-worker" };
    expect(lost({ ...early, told: 7 })).toEqual({ worker: 7 });
    expect(lost({ ...early, told: START })).toEqual({ worker: START });
    const same = { losses: [{ ...early, told: 7 }] };
    expect(trouble(same, { losses: [{ ...early, told: 2 }] }).since).toEqual({});
    // Another message's doesn't make up for it.
    expect(trouble(same, { losses: [{ ...early, origin: 2, told: 2 }] }).since).toEqual({ worker: 7 });
  });
});

describe("when everything is back to normal", () => {
  it("is when it comes back, if nothing goes wrong after that", () => {
    expect(over([5.5, 10, 14.5, 15])).toBe(0);
  });

  it("is at the last that goes wrong beyond normal, not at the last that does", () => {
    expect(over([15.01])).toBe(0.01);
    expect(over([16.5, 20])).toBe(5);
    expect(over([16.5, 18, 25], [25])).toBe(3);
    // One too many, and one that is a second late: in order of time, the later one is left.
    expect(over([17.5, 18.5], [18.5])).toBe(2.5);
    expect(over([17.6, 18.5], [18.4])).toBe(3.5);
  });

  it("can't be told where it goes around: when calm lasts no longer than it did before", () => {
    expect(over([15.5, 22.8])).toBe("unknown");
    expect(over([15.5, 22.7])).toBe(7.7);
    expect(over([22.5])).toBe(7.5);
    expect(over([22.6])).toBe("unknown");
  });

  it("isn't, when there is trouble in each of the last two seconds", () => {
    const until = (last: number) => over(Array.from({ length: Math.round((last - BACK) * 2) }, (_, i) => 15.5 + i / 2));
    expect(until(29)).toBe(14);
    expect(until(29.5)).toBeNull();
    expect(until(30)).toBeNull();
    // Only in the last: what would make up for it can be after the end.
    expect(over([29.5])).toBe("unknown");
    expect(over([28, 29.5])).toBe("unknown");
    expect(over([28.5, 29.5])).toBeNull();
  });

  it("waits for each message that is more than a second behind", () => {
    const done = (now: (number | undefined)[], normally: (number | undefined)[]) =>
      trouble({ done: now }, { done: normally }).back;
    expect(done([19], [18])).toBe(0);
    expect(done([19.5], [18])).toBe(4.5);
    expect(done([20], [4])).toBe(5);
    expect(done([14.5], [4])).toBe(0);
    expect(done([undefined], [4])).toBeNull();
    expect(done([undefined], [undefined])).toBe(0);
    // Too soon before the end to tell that it's late.
    expect(done([undefined], [29])).toBe(0);
    expect(done([undefined], [28.9])).toBeNull();
    // As many that are early: others get through, and nobody can say that it's worse.
    expect(done([undefined, 20], [20, undefined])).toBe("unknown");
    expect(done([undefined, 20], [20])).toBe("unknown");
    expect(done([undefined, undefined, 20], [20, 20, undefined])).toBeNull();
  });

  it("waits for every queue, and not for a dead-letter queue, which keeps what it gets", () => {
    const waits = (at: At, normally: At = {}, id = "queue") =>
      trouble({ waiting: { [id]: at } }, { waiting: { [id]: normally } }).back;
    expect(waits({ 10: 9, 17.5: 3 })).toBe(2.49);
    expect(waits({ 10: 9, 15: 3 })).toBe(0);
    expect(waits({ 10: 9 })).toBeNull();
    expect(waits({ 10: 9 }, {}, "dead")).toBe(0);
    expect(waits({ 10: 9 }, {}, "worker")).toBeNull();
    // A wave that comes a second sooner or later is the same wave.
    expect(waits({ 20: 50, 21: 0 }, { 21: 50, 22: 0 })).toBe(0);
    expect(waits({ 20: 50, 21: 0 }, { 19: 50, 20: 0 })).toBe(0);
    expect(waits({ 20: 50, 21: 0 }, { 21.5: 50, 22.5: 0 })).toBe(5.49);
  });

  it("isn't while over three messages are held up at the end that normally aren't", () => {
    /** So many that are still in the queue in one run, and were handled by the worker in the other. */
    const late = (now: number, normally = 0, at = "queue", then = 20) => {
      const all = Array.from({ length: now + normally }, (_, i) => i < now);
      const story = (here: (isNow: boolean) => boolean) => ({
        handled: { worker: all.map((isNow) => (here(isNow) ? undefined : then)) },
        still: all.map((isNow) => (here(isNow) ? at : undefined)),
      });
      return trouble(
        story((isNow) => isNow),
        story((isNow) => !isNow),
      ).back;
    };
    expect([late(3), late(4)]).toEqual([0, null]);
    expect([late(8, 5), late(9, 5)]).toEqual([0, null]);
    // One copy was lost, and another is somewhere it can't get to the worker from.
    expect(late(9, 0, "dead")).toBe(0);
    // Handled just before the end: it may be a little later now.
    expect([late(9, 0, "queue", 29), late(9, 0, "queue", 29.1)]).toEqual([null, 0]);
  });

  it("is when over three more wait, and over a tenth", () => {
    expect([3, 4].map((now) => waitsMore(now, 0))).toEqual([false, true]);
    expect([33, 34].map((now) => waitsMore(now, 30))).toEqual([false, true]);
    expect([110, 111].map((now) => waitsMore(now, 100))).toEqual([false, true]);
    expect(waitsMore(1, 50)).toBe(false);
  });
});
