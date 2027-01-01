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
/** Down from 5 to 15 s, in a run of 30 s, read every half second. */
const [START, BACK, END] = [10, 30, 60];

type At = Record<number, number>;
interface Story {
  /** By component, at which reading how many more went wrong, and how many wait from there to the next one given. */
  harm?: Record<string, At>;
  waiting?: Record<string, At>;
  losses?: (Partial<Account["losses"][number]> & { reading: number; node: string })[];
  done?: (number | undefined)[];
  /** By component, which messages it has handled, and by message, where it still is at the end. */
  handled?: Record<string, boolean[]>;
  still?: (string | undefined)[];
}
const account = ({ harm = {}, waiting = {}, losses = [], done = [], handled = {}, still = [] }: Story): Account => {
  const all = (by: Record<string, At>, last: boolean) =>
    new Map(
      [...ctx.nodes.keys()].map((id) => {
        let now = 0;
        return [id, Array.from({ length: END + 1 }, (_, i) => (now = by[id]?.[i] ?? (last ? now : 0)))] as const;
      }),
    );
  return {
    harm: all(harm, false),
    waiting: all(waiting, true),
    losses: losses.map((l) => ({ origin: 1, at: l.reading * 500, told: l.reading, dots: 1, out: false, ...l })),
    done: done.map((reading) => (reading === undefined ? undefined : reading * 500)),
    handled: new Map([...ctx.nodes.keys()].map((id) => [id, handled[id]?.map((is) => is || undefined) ?? []])),
    still: still.map((at) => at && new Set([at])),
  } as unknown as Account;
};
const db = { node: "db" };
const trouble = (now: Story, normal: Story = {}, outage: Parameters<typeof troubleOf>[4] = db) => {
  const { since, recoveredMs } = troubleOf(ctx, START * 500, account(normal), account(now), outage, ends.leads);
  return { since: Object.fromEntries(since), recoveredMs };
};
/** When it's back to normal after going wrong at these readings. */
const over = (at: readonly number[], normally: readonly number[] = []) => {
  const wrong = (of: readonly number[]) => ({ harm: { api: Object.fromEntries(of.map((i) => [i, 1])) } });
  return trouble(wrong(at), wrong(normally)).recoveredMs;
};

it("is none when nothing is different", () => {
  const some: Story = { harm: { api: { 12: 1, 40: 2 } }, waiting: { queue: { 5: 50 } }, done: [20, undefined] };
  expect(trouble({}, {})).toEqual({ since: {}, recoveredMs: 0 });
  expect(trouble(some, some)).toEqual({ since: {}, recoveredMs: 0 });
});

describe("what is beyond normal", () => {
  it("isn't what is at most a second sooner or later", () => {
    for (const normally of [18, 19, 20, 21, 22]) expect(over([20], [normally]), String(normally)).toBe(0);
    for (const normally of [17, 23])
      expect(trouble({ harm: { api: { 20: 1 } } }, { harm: { api: { [normally]: 1 } } }).since).toEqual({ api: 20 });
  });

  it("is what is left once each made up for one", () => {
    const normally = { harm: { api: { 20: 2 } } };
    expect(trouble({ harm: { api: { 19: 1, 21: 1 } } }, normally).since).toEqual({});
    expect(trouble({ harm: { api: { 19: 1, 21: 1, 22: 1 } } }, normally).since).toEqual({ api: 22 });
    expect(trouble({ harm: { api: { 20: 2.5 } } }, normally).since).toEqual({ api: 20 });
    // As many as there can be: the first takes the one that only it can.
    expect(trouble({ harm: { api: { 20: 1, 22: 1 } } }, { harm: { api: { 18: 1, 21: 1 } } }).since).toEqual({});
  });

  it("isn't less than normally, and what goes well in one place makes up for nothing in another", () => {
    expect(trouble({}, { harm: { api: { 20: 5 } } })).toEqual({ since: {}, recoveredMs: 0 });
    expect(trouble({ harm: { api: { 20: 1 } } }, { harm: { worker: { 20: 1 } } }).since).toEqual({ api: 20 });
  });

  it("isn't rounding", () => {
    expect(trouble({ harm: { api: { 20: 1 + 1e-9 } } }, { harm: { api: { 20: 1 } } }).since).toEqual({});
  });
});

describe("whose it is", () => {
  const lost = (loss: Partial<Account["losses"][number]>, outage?: Parameters<typeof troubleOf>[4]) =>
    trouble({ losses: [{ reading: 20, node: "db", ...loss }] }, {}, outage).since;

  it("is the sender's when it's lost at something that is down, or the component's own", () => {
    expect(lost({ via: "api-db", out: true })).toEqual({ api: 20 });
    expect(lost({ via: "web-api", node: "api" })).toEqual({ api: 20 });
    expect(lost({ via: "api-db", out: true, reading: START, at: 5000 })).toEqual({ api: START });
    // It sets a message aside for good, say: that is down as well.
    expect(lost({ via: "api-db" })).toEqual({ api: 20 });
    expect(lost({ via: "api-db", reading: BACK })).toEqual({ api: BACK });
    expect(lost({ via: "api-db", reading: BACK + 1 })).toEqual({ db: BACK + 1 });
  });

  it("is nobody's when nobody sent it, or the sender is down too", () => {
    expect(lost({ out: true })).toEqual({});
    const zone = { node: "zone", boundary: { down: ["api", "db"], keeps: [] } };
    expect(lost({ via: "api-db", out: true }, zone)).toEqual({});
    expect(lost({ via: "web-api", node: "api", out: true }, zone)).toEqual({ web: 20 });
  });

  it("is the sender's along a cut, but the component's when it had got there", () => {
    const cut = { node: "api-db", connection: { from: "api", to: "db" } };
    expect(lost({ via: "api-db", out: true }, cut)).toEqual({ api: 20 });
    expect(lost({ via: "api-db" }, cut)).toEqual({ db: 20 });
  });

  it("is from when it was lost, when what failed before the outage is only lost because of it", () => {
    const early = { reading: 4, at: 1800, node: "worker", via: "queue-worker" };
    expect(lost({ ...early, told: 14 })).toEqual({ worker: 14 });
    expect(lost({ ...early, told: START })).toEqual({ worker: START });
    const same = { losses: [{ ...early, told: 14 }] };
    expect(trouble(same, { losses: [{ ...early, told: 5 }] }).since).toEqual({});
    // Another message's doesn't make up for it.
    expect(trouble(same, { losses: [{ ...early, origin: 2, told: 5 }] }).since).toEqual({ worker: 14 });
  });
});

describe("when everything is back to normal", () => {
  it("is when it comes back, if nothing goes wrong after that", () => {
    expect(over([11, 20, 29, 30])).toBe(0);
  });

  it("is after the last that goes wrong beyond normal, not after the last that does", () => {
    expect(over([31])).toBe(500);
    expect(over([33, 40])).toBe(5000);
    expect(over([33, 36, 50], [50])).toBe(3000);
    // One too many, and one that is a second late: the sooner one is over.
    expect(over([35, 37], [37])).toBe(2500);
  });

  it("isn't known where it goes around: when calm lasts no longer than it did before", () => {
    // 8 s of calm, trouble again at 47, then 6.5 s to the end.
    expect(over([31, 47])).toBeNull();
    expect(over([31, 46])).toBe(8000);
    expect(over([45])).toBe(7500);
    expect(over([46])).toBeNull();
  });

  it("isn't known from less than a second", () => {
    const until = (last: number) => over(Array.from({ length: last - BACK }, (_, i) => BACK + 1 + i));
    expect(until(END - 2)).toBe(14_000);
    expect(until(END - 1)).toBeNull();
    expect(until(END)).toBeNull();
  });

  it("waits for each message that is more than a second behind", () => {
    const done = (now: number | undefined, normally: number | undefined) =>
      trouble({ done: [now] }, { done: [normally] }).recoveredMs;
    expect(done(38, 36)).toBe(0);
    expect(done(39, 36)).toBe(4500);
    expect(done(40, 8)).toBe(5000);
    expect(done(29, 8)).toBe(0);
    expect(done(undefined, 8)).toBeNull();
    expect(done(undefined, undefined)).toBe(0);
    // Too soon before the end to tell that it's late.
    expect(done(undefined, END - 1)).toBe(0);
    expect(done(undefined, END - 2)).toBeNull();
  });

  it("waits for every queue, and not for a dead-letter queue, which keeps what it gets", () => {
    const waits = (at: At, normally: At = {}, id = "queue") =>
      trouble({ waiting: { [id]: at } }, { waiting: { [id]: normally } }).recoveredMs;
    expect(waits({ 20: 9, 35: 3 })).toBe(2500);
    expect(waits({ 20: 9, 30: 3 })).toBe(0);
    expect(waits({ 20: 9 })).toBeNull();
    expect(waits({ 20: 9 }, {}, "dead")).toBe(0);
    expect(waits({ 20: 9 }, {}, "worker")).toBeNull();
    // A wave that comes a second sooner or later is the same wave.
    expect(waits({ 40: 50, 42: 0 }, { 42: 50, 44: 0 })).toBe(0);
    expect(waits({ 40: 50, 42: 0 }, { 38: 50, 40: 0 })).toBe(0);
    expect(waits({ 40: 50, 42: 0 }, { 43: 50, 45: 0 })).toBe(5500);
  });

  it("isn't known while over three messages are held up at the end that normally aren't", () => {
    /** So many that are still in the queue in one run, and were handled by the worker in the other. */
    const late = (now: number, normally = 0, at = "queue") => {
      const all = Array.from({ length: now + normally }, (_, i) => i < now);
      const story = (here: (isNow: boolean) => boolean) => ({
        handled: { worker: all.map((isNow) => !here(isNow)) },
        still: all.map((isNow) => (here(isNow) ? at : undefined)),
      });
      return trouble(
        story((isNow) => isNow),
        story((isNow) => !isNow),
      ).recoveredMs;
    };
    expect([late(3), late(4)]).toEqual([0, null]);
    expect([late(8, 5), late(9, 5)]).toEqual([0, null]);
    // One copy was lost, and another is somewhere it can't get to the worker from.
    expect(late(9, 0, "dead")).toBe(0);
  });

  it("is when over three more wait, and over a tenth", () => {
    expect([3, 4].map((now) => waitsMore(now, 0))).toEqual([false, true]);
    expect([33, 34].map((now) => waitsMore(now, 30))).toEqual([false, true]);
    expect([110, 111].map((now) => waitsMore(now, 100))).toEqual([false, true]);
    expect(waitsMore(1, 50)).toBe(false);
  });
});
