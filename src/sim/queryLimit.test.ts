import { describe, expect, it } from "vitest";
import { analyzePlanningCapacity, sizingFix } from "./capacityPlanning";
import type { DiagramFile, DiagramNode, Simulation } from "../model/types";
import { cohortArrivals, drive, expectScaleEquivalent, sameArrivals } from "../test/scaleEquivalence";
import { createEngine } from "./engine";
import { assertLedgerInvariants, assertOutcomeInvariants, assertResourceInvariants } from "./resourceInvariants";
import { THREAD_FIX_LIMITS } from "../live/threadFixPlan";
import { createHeadlessRun } from "./headless";
import { autoScale } from "./scale";
import type { EdgeSimProps, NodeSimProps, SimEngine } from "./types";

// A database's queries at once (docs/research/database-limits.md), against queues worked out without the engine.

type Revision = NonNullable<DiagramFile["planning"]>["revision"];
type Caller = NonNullable<EdgeSimProps["caller"]>;
const LATENCY = 40;

const node = (id: string, stencil: string, props: NodeSimProps = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  props: { ...props },
});

/** A client that waits for each answer, straight at the database. */
const direct = (querySlots?: number, revision: Revision = "p4-w5", caller?: Caller): DiagramFile => ({
  format: "diagrams/v2",
  title: "Direct",
  planning: { revision },
  nodes: [
    node("source", "client.user", { ratePerSec: 0 }),
    node("db", "postgres", { latencyMs: LATENCY, jitter: 0, ...(querySlots && { querySlots }) }),
  ],
  edges: [{ id: "query", from: "source", to: "db", kind: "sync", props: { travelMs: 10, ...(caller && { caller }) } }],
});

/** A service with threads of its own in between. */
const behind = (querySlots: number | undefined, app: NodeSimProps, caller: Caller = {}): DiagramFile => ({
  ...direct(),
  nodes: [
    node("source", "client.user", { ratePerSec: 0 }),
    node("app", "generic.service", { latencyMs: 0, jitter: 0, ...app }),
    node("db", "postgres", { latencyMs: LATENCY, jitter: 0, ...(querySlots && { querySlots }) }),
  ],
  edges: [
    { id: "in", from: "source", to: "app", kind: "sync", props: { travelMs: 10 } },
    { id: "query", from: "app", to: "db", kind: "sync", props: { travelMs: 10, caller } },
  ],
});

const verified = () =>
  createEngine({
    scale: 1,
    seed: 7,
    maxParticles: 0,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
    verifyResources: assertResourceInvariants,
  });

function play(
  diagram: DiagramFile,
  {
    rate,
    ms,
    script,
    engine = verified(),
  }: { rate: number; ms: number; script?: (e: SimEngine, time: number) => void; engine?: SimEngine },
) {
  engine.load(diagram);
  cohortArrivals(1, rate, ms).forEach((count, tick) => {
    script?.(engine, tick * 10);
    if (count) engine.inject("source", count);
    engine.step(10);
  });
  return engine;
}
const dbOf = (engine: SimEngine) => engine.frame().nodes.db;
/** Nobody has anything of it any more: no query, no thread, no connection. */
function expectEmpty(engine: SimEngine) {
  engine.step(5_000);
  const snapshot = engine.snapshot();
  expect(snapshot.inSystem).toBe(0);
  expect(snapshot.nodes.db).toMatchObject({ inFlight: 0, backlog: 0 });
  for (const edge of Object.values(snapshot.edges)) expect(edge.calls?.inFlight ?? 0).toBe(0);
}

/** First come, first served, by `limit` at a time: when each query is done, from when each arrives. */
function byHand(arrivals: number[], limit: number): number[] {
  const free = Array<number>(limit).fill(0);
  return arrivals.map((at) => {
    const next = free.indexOf(Math.min(...free));
    return (free[next] = Math.max(at, free[next]) + LATENCY);
  });
}

describe("queries at once", () => {
  it.each([
    [4, 80],
    [4, 100],
    [4, 200],
    [1, 60],
    [3, 500],
  ])("%i at once, %i a second: done as many as a queue worked out by hand, at any moment", (limit, rate) => {
    const arrivals: number[] = [];
    const done: number[] = [];
    play(direct(limit), {
      rate,
      ms: 4_000,
      script(engine, time) {
        const db = dbOf(engine);
        const arrived = db.processed + db.inFlight + db.backlog;
        while (arrivals.length < arrived) arrivals.push(time);
        expect(db.inFlight).toBeLessThanOrEqual(limit);
        // A place is never free while a query waits.
        if (db.backlog) expect(db.inFlight).toBe(limit);
        done.push(db.processed);
      },
    });
    const expected = byHand(arrivals, limit);
    expect(arrivals.length).toBeGreaterThan(rate * 3.5);
    done.forEach((count, tick) => expect(count).toBe(expected.filter((end) => end <= tick * 10).length));
  });

  it("gets through limit ÷ query time over the limit, whatever arrives", () => {
    const processed = [150, 300, 900].map((rate) => {
      // The checks of every tick visit every waiting query, and there are thousands.
      const engine = createEngine({ scale: 1, seed: 7, maxParticles: 0 });
      return dbOf(play(direct(4), { rate, ms: 20_000, engine })).processed;
    });
    // 4 × 1000 ÷ 40 = 100 a second, less the first query's way there and its work.
    for (const count of processed) expect(Math.abs(count - 2000)).toBeLessThanOrEqual(8);
  });

  it("changes nothing below the limit, nor in an older revision, nor on a component that isn't a database", () => {
    const run = (diagram: DiagramFile, rate = 90) => {
      const snapshot = play(diagram, { rate, ms: 2_000 }).snapshot();
      // Only a limit that counts says so itself.
      expect(snapshot.nodes.db.queryLimit).toBe(diagram === limited ? 8 : undefined);
      delete snapshot.nodes.db.queryLimit;
      return snapshot;
    };
    const limited = direct(8);
    const unlimited = run(direct());
    expect(unlimited).toEqual(run(direct(undefined, "p4-w4")));
    expect(run(limited)).toEqual(unlimited);
    const busy = run(direct(undefined, "p4-w4"), 400);
    expect(run(direct(2, "p4-w4"), 400)).toEqual(busy);
    expect(run(direct(2, "p3-w1"), 400)).toEqual(run(direct(undefined, "p3-w1"), 400));
    const cache = (limit?: number) => {
      const d = direct(limit);
      d.nodes[1].stencil = "redis.cache";
      return d;
    };
    expect(run(cache(2), 400)).toEqual(run(cache(), 400));
  });

  it("takes no limit from a value that is none", () => {
    const d = direct();
    for (const querySlots of [0, -1, 0.5, NaN, "4"]) {
      d.nodes[1].props!.querySlots = querySlots;
      expect(dbOf(play(d, { rate: 300, ms: 2_000 })).backlog).toBe(0);
    }
  });

  it("more replicas get no more through: their threads wait for the database", () => {
    const run = (replicas: number) =>
      play(behind(8, { replicas, concurrency: 4 }), { rate: 400, ms: 5_000 }).snapshot().nodes;
    const [two, four, sixteen] = [2, 4, 16].map(run);
    // 8 × 1000 ÷ 40 = 200 a second. Two replicas have 8 threads, each held a little longer than the query.
    expect(two.db.inFlight + two.db.backlog).toBeLessThanOrEqual(8);
    for (const { db } of [four, sixteen]) expect(Math.abs(db.processed - 1000)).toBeLessThanOrEqual(16);
    expect(four.db.backlog).toBe(16 - 8);
    expect(sixteen.db.backlog).toBe(64 - 8);
    expect(sixteen.app.threads).toMatchObject({ slots: 64, waiting: 64, waitingOn: [["query", 64]] });
  });
});

describe("no place is lost", () => {
  const caller: Caller = {
    wait: "blocking",
    poolConnections: 12,
    deadlineMs: 120,
    retry: { maxAttempts: 2, backoffMs: 50, strategy: "fixed", retryOn: ["timeout", "transient"] },
  };
  /** After everything is done, the database still works on `limit` at once. */
  function expectWhole(engine: SimEngine, limit: number) {
    expectEmpty(engine);
    const before = dbOf(engine).processed;
    engine.inject("source", limit * 10);
    engine.step(50);
    expect(dbOf(engine).inFlight).toBe(limit);
    engine.step(5_000);
    expect(dbOf(engine).processed - before).toBeGreaterThanOrEqual(limit);
    expectEmpty(engine);
  }

  it("after timeouts: callers get their connections back, and their queries still run", () => {
    const engine = play(behind(3, { concurrency: 40 }, caller), { rate: 300, ms: 5_000 });
    const { edges, nodes } = engine.snapshot();
    expect(edges.query.calls!.timedOut).toBeGreaterThan(50);
    expect(nodes.db.backlog).toBeGreaterThan(12);
    engine.step(60_000);
    expect(engine.snapshot().edges.query.calls!.late).toBeGreaterThan(50);
    expect(dbOf(engine).processed).toBe(engine.snapshot().edges.query.delivered);
    expectWhole(engine, 3);
  });

  it("after outages of the database, its caller and the connection", () => {
    for (const fault of ["db", "app", "query"]) {
      const set = (engine: SimEngine, on: boolean) =>
        engine.setFault(
          fault === "query" ? { kind: "link", edge: fault, cut: on } : { kind: "node", node: fault, down: on },
        );
      const engine = play(behind(3, { concurrency: 40 }, caller), {
        rate: 300,
        ms: 6_000,
        script(e, time) {
          if (time % 2_000 === 1_000) set(e, true);
          if (time % 2_000 === 1_500) set(e, false);
        },
      });
      engine.step(60_000);
      expectWhole(engine, 3);
    }
  });

  it("while the limit, the replicas and the latency change", () => {
    const limits = [3, 9, undefined, 2, 5];
    const engine = play(behind(3, { concurrency: 20 }, caller), {
      rate: 300,
      ms: 5_000,
      script(e, time) {
        if (time % 1_000 !== 500) return;
        const step = time / 1_000 - 0.5;
        e.setNodeProps("db", { querySlots: limits[step % 5], latencyMs: step % 2 ? 40 : 90 });
        e.setNodeProps("app", { replicas: 1 + (step % 3) });
      },
    });
    engine.step(60_000);
    engine.setNodeProps("db", { querySlots: 5, latencyMs: LATENCY });
    expectWhole(engine, 5);
  });

  it("counts the queries that run when the limit comes, and starts none until there is room", () => {
    const engine = play(direct(), { rate: 400, ms: 1_000 });
    const running = dbOf(engine).inFlight;
    expect(running).toBeGreaterThan(8);
    engine.setNodeProps("db", { querySlots: 2 });
    let before = running;
    for (let i = 0; i < 20; i++) {
      engine.inject("source", 4);
      engine.step(10);
      const { inFlight } = dbOf(engine);
      expect(inFlight).toBeLessThanOrEqual(Math.max(before, 2));
      before = inFlight;
    }
    expect(before).toBe(2);
  });

  it.each([0, 100])("when the limit comes while the database is down, for %i ms more", (downMs) => {
    const engine = play(direct(), { rate: 400, ms: 1_000 });
    expect(dbOf(engine).inFlight).toBeGreaterThan(8);
    engine.setFault({ kind: "node", node: "db", down: true });
    engine.setNodeProps("db", { querySlots: 2 });
    engine.step(downMs);
    engine.setFault({ kind: "node", node: "db", down: false });
    engine.step(1_000);
    expect(dbOf(engine)).toMatchObject({ inFlight: 0, backlog: 0 });
    const before = dbOf(engine).processed;
    for (let i = 0; i < 100; i++) {
      engine.inject("source", 1);
      engine.step(10);
    }
    engine.step(5_000);
    expect(dbOf(engine).processed - before).toBe(100);
    expectEmpty(engine);
  });

  it("goes on from a checkpoint as the run itself does", () => {
    const engine = play(behind(3, { concurrency: 40 }, caller), { rate: 300, ms: 3_000 });
    const saved = engine.checkpoint();
    engine.step(2_000);
    const once = engine.snapshot();
    engine.restore(saved);
    engine.step(2_000);
    expect(engine.snapshot()).toEqual(once);
  });
});

describe("messages nobody waits for", () => {
  it("wait in the same line, and a queue keeps what there is no room for", () => {
    const d = direct(4);
    d.nodes[0].props = { ratePerSec: 0 };
    d.nodes.push(node("queue", "generic.queue"));
    d.edges = [
      { id: "in", from: "source", to: "queue", props: { travelMs: 10 } },
      { id: "out", from: "queue", to: "db", props: { travelMs: 10 } },
    ];
    const engine = play(d, { rate: 200, ms: 10_000 });
    const { db, queue } = engine.snapshot().nodes;
    expect(Math.abs(db.processed - 1000)).toBeLessThanOrEqual(8);
    expect(db.inFlight).toBe(4);
    expect(db.backlog).toBeLessThanOrEqual(4);
    expect(queue.backlog).toBeGreaterThan(950);
    engine.step(30_000);
    expectEmpty(engine);
    expect(dbOf(engine).processed).toBe(2000);
  });
});

describe("bigger dots", () => {
  const shapes: [string, DiagramFile, number, number][] = [
    ["straight at it, below the limit", direct(20), 300, 20],
    ["straight at it, over the limit", direct(20), 800, 20],
    ["a service with more threads than places", behind(20, { concurrency: 60 }), 800, 60],
    ["a pool as large as the limit", behind(20, { concurrency: 60 }, { poolConnections: 20 }), 800, 60],
    ["timeouts", behind(20, { concurrency: 60 }, { deadlineMs: 400 }), 800, 60],
  ];
  it.each(shapes)("agree with one dot for each message: %s", (_, diagram, rate, pool) => {
    for (const scale of [2, 5, 10]) {
      const cohorts = cohortArrivals(scale, rate, 3_000);
      const one = drive(diagram, 1, sameArrivals(cohorts, scale));
      const sampled = drive(diagram, scale, cohorts);
      expectScaleEquivalent(one, sampled, pool);
      // Over the limit both get limit ÷ query time through.
      if (rate > 500 && !diagram.edges.at(-1)!.props!.caller)
        for (const [s, by] of [
          [one, 1],
          [sampled, scale],
        ] as const)
          expect(Math.abs(s.nodes.db.processed * by - 1500)).toBeLessThanOrEqual(60);
    }
  });

  it.each([1, 2, 4])("keep to a limit that is smaller than they are: %i", (limit) => {
    for (const diagram of [direct(limit), behind(limit, { concurrency: 40 })])
      for (const scale of [2, 5, 10]) {
        const cohorts = cohortArrivals(scale, 400, 1_500);
        const one = drive(diagram, 1, sameArrivals(cohorts, scale));
        const sampled = drive(diagram, scale, cohorts);
        expectScaleEquivalent(one, sampled, limit);
        expect(Math.abs(sampled.nodes.db.processed * scale - limit * 37)).toBeLessThanOrEqual(scale + limit);
        expect(sampled.nodes.db.inFlight * scale).toBeCloseTo(limit, 6);
      }
  });

  it("read the same in a goal as in Live: at most the limit, from callers and from a queue", () => {
    const queued = (): DiagramFile => {
      const d = direct(2);
      d.nodes.push(node("queue", "generic.queue"));
      d.edges = [
        { id: "send", from: "source", to: "queue", kind: "async", props: { travelMs: 10 } },
        { id: "take", from: "queue", to: "db", kind: "async", props: { travelMs: 10 } },
      ];
      return d;
    };
    for (const diagram of [direct(2), queued()]) {
      const engine = createEngine({ scale: 5, seed: 7, maxParticles: 0, verifyLedger: assertLedgerInvariants });
      engine.load(diagram);
      let most = 0;
      for (let i = 0; i < 200; i++) {
        if (i < 50) engine.inject("source", 1);
        engine.step(10);
        const inFlight = engine.measure({ node: "db", field: "inFlight" })!;
        expect(inFlight).toBeCloseTo(dbOf(engine).inFlight, 9);
        most = Math.max(most, inFlight * 5);
      }
      expect(most).toBeCloseTo(2, 6);
    }
  });

  it("aren't made small by a value that is no limit", () => {
    const d = direct();
    d.nodes[0].props = { ratePerSec: 1200 };
    const sim: Simulation = { id: "s", title: "s", durationMs: 1000, traffic: [] };
    for (const querySlots of [-5, 0, 0.5, "4", null, undefined])
      expect(autoScale({ ...sim, setup: { props: { db: { querySlots } as NodeSimProps } } }, d)).toBe(20);
  });

  it("are large enough for a minute of a lot of traffic", () => {
    const d = behind(1, { replicas: 4, concurrency: 20 });
    const traffic: Simulation["traffic"] = [
      { id: "t", node: "source", shape: { kind: "constant", ratePerSec: 3_000, durationMs: 60_000 } },
    ];
    const sim: Simulation = { id: "s", title: "s", durationMs: 60_000, traffic };
    sim.scale = autoScale(sim, d);
    expect(sim.scale).toBe(5);
    const budget = { remaining: THREAD_FIX_LIMITS.messages };
    createHeadlessRun(d, sim, budget).step(60_000);
    expect(budget.remaining).toBeGreaterThan(0);
  });

  it("are at most a quarter of the limit", () => {
    const d = direct(8);
    d.nodes[0].props = { ratePerSec: 1200 };
    const sim: Simulation = { id: "s", title: "s", durationMs: 1000, traffic: [] };
    expect(autoScale(sim, d)).toBe(2);
    expect(autoScale({ ...sim, setup: { props: { db: { querySlots: 40 } } } }, d)).toBe(10);
    d.planning = { revision: "p4-w4" };
    expect(autoScale(sim, d)).toBe(20);
  });
});

describe("Expected", () => {
  const sim = (ratePerSec: number): Simulation => ({
    id: "s",
    title: "s",
    durationMs: 1000,
    traffic: [{ id: "t", node: "source", shape: { kind: "constant", ratePerSec, durationMs: 1000 } }],
  });

  it("is limit ÷ query time, and offers no replicas for it", () => {
    const d = direct(4);
    const { db } = analyzePlanningCapacity(d, sim(150)).nodes;
    expect(db).toMatchObject({ capacity: 100, offered: 150, utilization: 1.5 });
    expect(sizingFix(d, sim(150), [db])).toBeNull();
    expect(analyzePlanningCapacity(direct(), sim(150)).nodes.db.capacity).toBe(Infinity);
    expect(analyzePlanningCapacity(direct(4, "p4-w4"), sim(150)).nodes.db.capacity).toBe(Infinity);
  });

  it("of a caller counts the time its queries take, as playback does, with a limit nobody reaches or without one", () => {
    const d = (querySlots?: number, revision: Revision = "p4-w5"): DiagramFile => {
      const file = behind(querySlots, { concurrency: 40, latencyMs: 50 });
      file.planning = { revision };
      file.nodes[2].props!.latencyMs = 400;
      return file;
    };
    const expected = (file: DiagramFile) => analyzePlanningCapacity(file, sim(300)).nodes.app.capacity;
    // 40 threads, each held for 50 + 400 ms.
    expect(expected(d())).toBeCloseTo(40 / 0.45, 6);
    expect(expected(d(1_000))).toBe(expected(d()));
    // What earlier revisions show stays (docs/backlog/2027-01-02-database-limits.md).
    expect(expected(d(undefined, "p4-w4"))).toBe(800);
    for (const file of [d(), d(1_000)]) {
      const engine = createEngine({ scale: 1, seed: 7, maxParticles: 0 });
      play(file, { rate: 200, ms: 5_000, engine });
      const before = engine.frame().nodes.app.processed;
      for (let i = 0; i < 500; i++) {
        engine.inject("source", 2);
        engine.step(10);
      }
      const played = (engine.frame().nodes.app.processed - before) / 5;
      // Playback goes in steps of 10 ms, and each way takes one.
      expect(played / expected(file)).toBeGreaterThan(0.93);
      expect(played / expected(file)).toBeLessThan(1.03);
    }
  });
});
