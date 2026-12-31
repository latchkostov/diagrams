import { beforeAll, describe, expect, it } from "vitest";
import type { DeployFault } from "../model/faults";
import type { DiagramFile } from "../model/types";
import { resourceLesson } from "../model/autoscalingLessons";
import { createEngine } from "./engine";
import type { RolloutReadout } from "./rollout";
import { percentile, slice, timed, tooSlow, type Pace } from "./rolloutPace";
import { loadScaling } from "./scalingBridge";

beforeAll(() => loadScaling());

// A made-up shop: shoppers call Checkout, which asks a database.
const shop = (props: Record<string, unknown> = {}, over: { rate?: number; db?: number; stencil?: string } = {}) =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p4-w3" },
    nodes: [
      { id: "web", stencil: "client.browser", label: "Shoppers", x: 0, y: 0, props: { ratePerSec: over.rate ?? 60 } },
      {
        id: "api",
        stencil: over.stencil ?? "generic.service",
        label: "Checkout",
        x: 300,
        y: 0,
        props: { replicas: 4, concurrency: 40, latencyMs: 40, ...props },
      },
      { id: "db", stencil: "generic.database", label: "Orders", x: 600, y: 0, props: { latencyMs: over.db ?? 10 } },
    ],
    edges: [
      { id: "place", from: "web", to: "api", kind: "sync", props: { travelMs: 50 } },
      { id: "save", from: "api", to: "db", kind: "sync", props: { travelMs: 20 } },
    ],
  }) as unknown as DiagramFile;

const emails = (props: Record<string, unknown> = {}) => {
  const d = shop({ concurrency: 10, ...props });
  d.nodes.push({ id: "q", stencil: "aws.sqs", label: "Emails", x: 150, y: 0 });
  d.edges = [
    { id: "in", from: "web", to: "q", kind: "async" },
    { id: "out", from: "q", to: "api", kind: "async" },
  ] as DiagramFile["edges"];
  return d;
};

type Seen = RolloutReadout & { time: number; replicas: number; status: string };
function play(
  fault: Partial<DeployFault>,
  { diagram = shop(), ms = 40_000, before = 3000, scale = 1, at = {} as Record<number, () => void> } = {},
) {
  const engine = createEngine({ seed: 3, scale });
  engine.load(diagram);
  engine.setTraffic(true);
  engine.step(before);
  engine.setFault({ kind: "deploy", node: "api", strategy: "canary", ...fault });
  const seen: Seen[] = [];
  for (let t = 0; t < ms; t += 100) {
    at[t]?.();
    engine.step(100);
    const { nodes, time } = engine.frame();
    seen.push({ ...nodes.api.rollout!, time, replicas: nodes.api.replicas!, status: nodes.api.status });
  }
  return { engine, seen, last: seen.at(-1)! };
}
const phases = (seen: readonly { phase: string }[]) => seen.map((s) => s.phase).filter((p, i, all) => p !== all[i - 1]);

describe("a version that is only slow", () => {
  it("is rolled back after the watch time, with both times and the reason", () => {
    for (const strategy of ["canary", "blue-green", "rolling", "all-at-once"] as const) {
      const { last, seen } = play({ strategy, factor: 5, rollbackSlower: 1.5 });
      expect(last, strategy).toMatchObject({ phase: "undone", cause: "slow", failed: 0 });
      // By hand: 40 ms of its own, five times that in the new version, and 50 ms at the database. Give or take two ticks.
      expect(Math.abs(last.slower!.fresh - (5 * 40 + 50)), strategy).toBeLessThanOrEqual(20);
      if (strategy !== "all-at-once") expect(Math.abs(last.slower!.old - (40 + 50)), strategy).toBeLessThanOrEqual(20);
      const served = seen.find((s) => s.served)!.time;
      expect(last.noticedAt! - served, strategy).toBeGreaterThanOrEqual(4500);
    }
    const [canary] = [play({ factor: 5, rollbackSlower: 1.5 })];
    // Three seconds to start one instance, five to watch it.
    expect(canary.last.noticedAt! - canary.last.startedAt - 8000).toBeLessThanOrEqual(10);
  });

  it("stays without the limit, whatever the errors say, and below it", () => {
    for (const fault of [
      { factor: 5, rollbackAt: 5 },
      { factor: 2, rollbackSlower: 3 },
      { rollbackSlower: 1.5 },
    ] as const) {
      const { last } = play(fault);
      expect(last.phase).toBe("done");
      expect(last.cause).toBeUndefined();
      expect(last.unjudged).toBeUndefined();
    }
  });

  it("names the errors when it is slow and fails", () => {
    const { last } = play({ factor: 5, rate: 0.5, rollbackAt: 5, rollbackSlower: 1.5 });
    expect(last.phase).toBe("undone");
    expect(last.cause).toBeUndefined();
    // Its errors decided, not a lack of requests.
    expect(last.unjudged).toBeUndefined();
  });

  it("isn't blamed for a dependency that slows both versions down", () => {
    const slowDb = (strategy: DeployFault["strategy"]) => {
      const engine = createEngine({ seed: 3 });
      engine.load(shop());
      engine.setTraffic(true);
      engine.step(3000);
      engine.setFault({ kind: "deploy", node: "api", strategy, rollbackSlower: 1.5, watchMs: 10_000 });
      engine.step(4000);
      engine.setFault({ kind: "slow", node: "db", factor: 10 });
      engine.step(9500);
      return engine.deployment("api")!;
    };
    // Side by side both are slow.
    expect(slowDb("canary")).toMatchObject({ phase: "rolling" });
    // Nothing old runs beside it any more, so nothing can tell: the blind spot real tools have too.
    expect(slowDb("blue-green")).toMatchObject({ phase: "undone", cause: "slow" });
  });

  it("isn't judged by too few requests, and says so", () => {
    const { last, seen } = play({ factor: 10, rollbackSlower: 1.5 }, { diagram: shop({}, { rate: 1 }) });
    expect(phases(seen)).toEqual(["canary", "rolling", "watching", "done"]);
    expect(last.unjudged).toBe(true);
    // Too few for the canary alone, and enough once it has everything.
    const later = play({ factor: 10, rollbackSlower: 1.5 }, { diagram: shop({}, { rate: 10 }) });
    expect(phases(later.seen)).toContain("rolling");
    expect(later.last).toMatchObject({ phase: "undone", cause: "slow" });
    expect(later.last.unjudged).toBeUndefined();
  });

  it("is caught while its requests hang", () => {
    // 10 × 3 s: not one of them is finished within the watch time.
    const hang = (watchMs: number) =>
      play(
        { factor: 10, rollbackSlower: 2, strategy: "blue-green", watchMs },
        { diagram: shop({ latencyMs: 3000, concurrency: 1000 }), before: 10_000 },
      ).last;
    const last = hang(15_000);
    expect(last).toMatchObject({ phase: "undone", cause: "slow" });
    expect(last.noticedAt! - last.startedAt).toBeLessThan(25_000);
    // Watching for less than twice the usual three seconds can't tell, and says so.
    expect(hang(5000)).toMatchObject({ phase: "done", unjudged: true });
  });

  it("counts a call its caller gave up on as slow, and its own call that timed out as an error", () => {
    const impatient = shop();
    impatient.edges[0].props!.caller = { wait: "blocking", deadlineMs: 150 };
    const slow = play({ factor: 5, rollbackAt: 5, rollbackSlower: 1.5 }, { diagram: impatient });
    expect(slow.last).toMatchObject({ phase: "undone", cause: "slow", failed: 0 });
    expect(slow.engine.snapshot().edges.place.calls!.timedOut).toBeGreaterThan(10);

    const waiting = shop({}, { db: 300 });
    waiting.edges[1].props!.caller = { wait: "blocking", deadlineMs: 100 };
    const failing = play({ rollbackAt: 5, rollbackSlower: 1.5 }, { diagram: waiting });
    expect(failing.last.phase).toBe("undone");
    expect(failing.last.cause).toBeUndefined();
  });

  it("is measured by the time a message is in progress where nobody waits for an answer", () => {
    const { last } = play({ factor: 5, rollbackSlower: 1.5 }, { diagram: emails() });
    expect(last).toMatchObject({ phase: "undone", cause: "slow" });
    // All at once stops the old readers before one of them was measured, and nobody waits for their answers either.
    const all = play({ strategy: "all-at-once", factor: 5, rollbackSlower: 1.5 }, { diagram: emails() });
    expect(all.last).toMatchObject({ phase: "done", bad: true, unjudged: true });
  });

  it("is judged on a function too, by its response times before", () => {
    const lambda = shop({ replicas: undefined, concurrency: 100 }, { stencil: "aws.lambda" });
    const { last } = play({ strategy: "all-at-once", factor: 5, rollbackSlower: 1.5 }, { diagram: lambda });
    expect(last).toMatchObject({ phase: "undone", cause: "slow" });
  });

  it("is noticed at the same moment when one dot stands for ten requests", () => {
    const big = shop({ replicas: 40, concurrency: 40 }, { rate: 600 });
    const [one, ten] = [1, 10].map((scale) => play({ factor: 5, rollbackSlower: 1.5 }, { diagram: big, scale }).last);
    expect(ten).toMatchObject({ phase: "undone", cause: "slow" });
    expect(ten.noticedAt).toBe(one.noticedAt);
  });
});

describe("the measurement", () => {
  /** `old` and `fresh`: how long a request took that ended at each moment, ten a second over ten seconds. */
  const judge = (old: number, fresh: (at: number) => number, limit = 1.5) => {
    const pace: Pace = { slices: [{ from: 0, times: [{}, {}] }] };
    for (let at = 0; at < 10_000; at += 100) {
      slice(pace, at, 10_000);
      timed(pace, 0, old, 1);
      timed(pace, 1, fresh(at), 1);
    }
    slice(pace, 10_000, 10_000);
    return tooSlow(pace, 10_000, 10_000, limit, []);
  };
  it("takes the nearest rank", () => {
    expect(percentile([{ 10: 19, 500: 1 }])).toEqual({ n: 20, p95: 10 });
    expect(percentile([{ 10: 18 }, { 500: 2 }])).toEqual({ n: 20, p95: 500 });
    expect(percentile([])).toEqual({ n: 0, p95: 0 });
  });
  it("ranks parts of dots by their weight, as the component's own times are", () => {
    // 98% of it took 50 ms.
    expect(percentile([{ 50: 4.95, 500: 0.1 }]).p95).toBe(50);
    expect(percentile([{ 50: 19.8 }, { 500: 0.3 }]).p95).toBe(50);
    expect(percentile([{ 50: 9, 500: 0.5 }]).p95).toBe(500);
  });

  it("wants both halves slow: neither a slow start nor a hiccup at the end counts", () => {
    expect(judge(100, () => 200)).toEqual({ fresh: 200, old: 100 });
    expect(judge(100, (at) => (at < 4500 ? 900 : 100))).toBeUndefined();
    expect(judge(100, (at) => (at > 9000 ? 900 : 100))).toBeUndefined();
  });
  it("is over the limit only above it, and by more than the simulation's ticks", () => {
    expect(judge(100, () => 150)).toBeUndefined();
    expect(judge(100, () => 160)).toEqual({ fresh: 160, old: 100 });
    expect(judge(10, () => 30)).toBeUndefined();
    expect(judge(10, () => 40)).toEqual({ fresh: 40, old: 10 });
  });
  it("stays small, however long it goes on", () => {
    const pace: Pace = { slices: [{ from: 0, times: [{}, {}] }] };
    for (let at = 0; at < 600_000; at += 10) {
      slice(pace, at, 1000);
      if (at < 300) timed(pace, 0, 50 + (at % 40), 1);
      timed(pace, 1, at % 5000, 1);
    }
    expect(pace.slices.length).toBeLessThan(40);
    // What the old version last took is still there.
    expect(percentile(pace.slices.map((s) => s.times[0])).n).toBeGreaterThanOrEqual(20);
  });
});

describe("a canary in steps", () => {
  it("gives each step its exact share for the watch time, and then lets the rest follow", () => {
    const { seen, last } = play({ steps: [5, 25, 50], watchMs: 4000 });
    expect(phases(seen)).toEqual(["canary", "rolling", "done"]);
    const at = (n: number) => seen.filter((s) => s.phase === "canary" && s.step?.at === n);
    const shares = (n: number) => [...new Set(at(n).map((s) => s.share))];
    // While the next step's instances start, the share stays what it was.
    expect([shares(1), shares(2), shares(3)]).toEqual([[0, 0.05], [0.25], [0.25, 0.5]]);
    // 5% of four is one instance, and so is 25%; half is two. The old set stays whole.
    expect(at(1).at(-1)).toMatchObject({ old: 4, fresh: 1, step: { at: 1, of: 3 } });
    expect(at(2).at(-1)).toMatchObject({ old: 4, fresh: 1 });
    expect(at(3).at(-1)).toMatchObject({ old: 4, fresh: 2 });
    expect(last).toMatchObject({ phase: "done", fresh: 4, old: 0, share: 1 });
    expect(last.step).toBeUndefined();
  });

  it("shifts a function ten percent more each second, which can be counted by hand", () => {
    const lambda = shop({ replicas: undefined, concurrency: 100 }, { stencil: "aws.lambda", rate: 100 });
    const { seen, last } = play(
      { steps: [10, 20, 30, 40, 50, 60, 70, 80, 90], watchMs: 1000 },
      { diagram: lambda, ms: 12_000 },
    );
    const shares = seen.filter((_, i) => i % 10 === 4).map((s) => Math.round(s.share * 100));
    expect(shares.slice(0, 11)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 100]);
    expect(last.phase).toBe("done");
    // 100 a second: 10 + 20 + … + 90 = 450 in the nine steps. A look every 100 ms may add ten.
    const atEnd = seen.find((s) => s.share === 1)!;
    expect(atEnd.served).toBeGreaterThan(430);
    expect(atEnd.served).toBeLessThanOrEqual(460);
  });

  it("is undone at once from any step", () => {
    const { last } = play({ steps: [5, 25, 50], rollbackSlower: 1.5, factor: 5 }, { diagram: shop({}, { rate: 30 }) });
    // One in twenty of 30 a second is too few to judge at the first step; a quarter is enough.
    expect(last).toMatchObject({ phase: "undone", cause: "slow", old: 4, fresh: 0 });
    expect(last.undoneAt).toBe(last.noticedAt);
  });

  it("says the share a queue's readers really get", () => {
    const { seen } = play({ steps: [5, 50], watchMs: 10_000 }, { diagram: emails(), ms: 35_000 });
    const first = seen.filter((s) => s.step?.at === 1 && s.served).at(-1)!;
    expect(first.share).toBeCloseTo(0.2, 5);
    expect(first.served / (60 * 10)).toBeCloseTo(0.2, 1);
    expect(seen.filter((s) => s.step?.at === 2).at(-1)).toMatchObject({ fresh: 2, share: 2 / 6 });
  });

  it("shows one steady share when only some of the work comes from a queue", () => {
    const both = emails();
    both.edges.push({ id: "place", from: "web", to: "api", kind: "sync", props: { travelMs: 50 } });
    const { seen } = play({ share: 5, watchMs: 10_000 }, { diagram: both, ms: 12_000 });
    const shares = seen.filter((s) => s.phase === "canary" && s.served > 5).map((s) => s.share);
    expect(shares.length).toBeGreaterThan(50);
    expect(new Set(shares)).toEqual(new Set([0.05]));
  });

  it("plays one step in a list as the share it is", () => {
    const strip = ({ seen }: ReturnType<typeof play>) => seen.map(({ step: _, ...rest }) => rest);
    for (const watchMs of [0, 3000])
      expect(strip(play({ steps: [20], watchMs }))).toEqual(strip(play({ share: 20, watchMs })));
  });
});

describe("a version that never gets ready", () => {
  it("stops where its strategy stops, and stays there without a deadline", () => {
    const rolling = play({ strategy: "rolling", neverReady: true }).last;
    expect(rolling).toMatchObject({ phase: "rolling", old: 3, fresh: 0, starting: 2, served: 0 });
    expect(play({ neverReady: true }).last).toMatchObject({ phase: "canary", old: 4, fresh: 0, starting: 1, share: 0 });
    expect(play({ strategy: "all-at-once", neverReady: true }).last).toMatchObject({ status: "down", gap: true });
  });
  it("is rolled back at the deadline", () => {
    for (const strategy of ["rolling", "canary", "blue-green", "all-at-once"] as const) {
      const { last } = play({ strategy, neverReady: true, deadlineMs: 6000 });
      expect(last, strategy).toMatchObject({ phase: "undone", cause: "stuck", served: 0, status: "up", replicas: 4 });
      // Counted from the start of the instance, which some strategies make one tick later.
      expect([6000, 6010], strategy).toContain(last.noticedAt! - last.startedAt);
    }
  });
  it("gets no request on a function, which has no instances to wait for", () => {
    const lambda = shop({ replicas: undefined, concurrency: 100 }, { stencil: "aws.lambda" });
    for (const strategy of ["canary", "all-at-once"] as const) {
      expect(play({ strategy, neverReady: true }, { diagram: lambda }).last, strategy).toMatchObject({
        served: 0,
        share: 0,
        status: "up",
      });
      const { last } = play({ strategy, neverReady: true, deadlineMs: 6000 }, { diagram: lambda });
      expect(last, strategy).toMatchObject({ phase: "undone", cause: "stuck", served: 0 });
      expect(last.noticedAt! - last.startedAt, strategy).toBe(6000);
    }
  });
  it("leaves a version alone that is ready in time, however long all of it takes", () => {
    const { last } = play({ strategy: "rolling", startMs: 5000, deadlineMs: 6000 });
    expect(last).toMatchObject({ phase: "done" });
    expect(last.endedAt! - last.startedAt).toBeGreaterThan(6000);
  });
});

it("plays the same after a seek, with every new setting", () => {
  const fleet = shop({
    resources: { ...resourceLesson(), cpuMsPerMessage: 5, startup: { delayMs: 2000, jitterFraction: 0 } },
  });
  for (const [fault, diagram] of [
    [{ factor: 2, rollbackSlower: 1.5, steps: [5, 25, 50], watchMs: 3000 }, shop()],
    [{ strategy: "blue-green", factor: 5, rollbackSlower: 2 }, fleet],
    [{ factor: 2, rollbackSlower: 3, steps: [30, 60] }, emails()],
    [{ strategy: "rolling", neverReady: true, deadlineMs: 9000, rollbackSlower: 2 }, shop()],
  ] as const) {
    const engine = createEngine({ seed: 5 });
    engine.load(diagram);
    engine.setTraffic(true);
    engine.setFault({ kind: "deploy", node: "api", strategy: "canary", ...fault } as unknown as DeployFault);
    const saved = [];
    for (let i = 0; i < 24; i++) {
      saved.push(engine.checkpoint());
      engine.step(1000);
    }
    const end = JSON.stringify(engine.snapshot());
    for (const [i, checkpoint] of saved.entries()) {
      engine.restore(checkpoint);
      engine.step((24 - i) * 1000);
      expect(JSON.stringify(engine.snapshot())).toBe(end);
    }
  }
});

it("measures only: a run that isn't rolled back plays the same with the limit and without it", () => {
  const [plain, limited] = [{}, { rollbackSlower: 50, rollbackAt: 100 }].map(
    (more) => play({ strategy: "blue-green", factor: 2, ...more }).engine,
  );
  expect(limited.snapshot().nodes).toEqual(plain.snapshot().nodes);
});
