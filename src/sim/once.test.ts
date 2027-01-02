import { describe, expect, it } from "vitest";
import { createLuck } from "../checks/commonLuck";
import { PLANNING_REVISIONS } from "../model/revisions";
import type { DiagramEdge, DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import { randomTraffic } from "../test/randomTraffic";
import { cohortArrivals, drive, expectScaleEquivalent, sameArrivals } from "../test/scaleEquivalence";
import { createEngine } from "./engine";
import { resourceLesson } from "../model/autoscalingLessons";
import { assertLedgerInvariants, assertOutcomeInvariants, assertResourceInvariants } from "./resourceInvariants";
import { createSimulationRun } from "./simulation";
import type { EdgeSimProps, HandledMessage, NodeSimProps, SimEngine } from "./types";

// Work done again (docs/research/duplicate-work.md), against a count that follows every message: how often each one,
// by its number and the way it came, was finished at a component. The engine itself follows none.

type Revision = PlanningModel["revision"];
type Caller = NonNullable<EdgeSimProps["caller"]>;
const RETRY: Caller["retry"] = { maxAttempts: 3, backoffMs: 50, strategy: "fixed", retryOn: ["timeout", "transient"] };

const node = (id: string, stencil = "service.go", props: NodeSimProps = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  props: { jitter: 0, ...(stencil === "service.go" && { latencyMs: 20, concurrency: 50 }), ...props },
});
const call = (from: string, to: string, caller: Caller = {}): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind: "sync",
  props: { travelMs: 10, caller },
});
const send = (from: string, to: string, props: EdgeSimProps = {}): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind: "async",
  props: { travelMs: 10, ...props },
});
const design = (nodes: DiagramNode[], edges: DiagramEdge[], revision: Revision = "p4-w6"): DiagramFile => ({
  format: "diagrams/v2",
  title: "x",
  planning: { revision },
  nodes: [node("source", "client.user", { ratePerSec: 0 }), ...nodes],
  edges,
});
const idempotent = (d: DiagramFile, ...ids: string[]): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (ids.includes(n.id) ? { ...n, props: { ...n.props, idempotent: true } } : n)),
});

/** Every message followed, as Live never does. */
function followed() {
  const finished = new Map<string, number>();
  const skipped = new Map<string, number>();
  const luck = createLuck(3);
  return {
    luck,
    onHandled(h: HandledMessage) {
      if (h.skipped) return void skipped.set(h.node, (skipped.get(h.node) ?? 0) + h.dots);
      const key = JSON.stringify([h.node, h.origin, h.lane]);
      finished.set(key, (finished.get(key) ?? 0) + 1);
    },
    skipped: (id: string) => skipped.get(id) ?? 0,
    repeated(id: string) {
      let again = 0;
      for (const [key, times] of finished) if (JSON.parse(key)[0] === id) again += times - 1;
      return again;
    },
  };
}

function play(d: DiagramFile, count = 20, script?: (engine: SimEngine, ms: number) => void, scale = 1) {
  const truth = followed();
  const engine = createEngine({
    scale,
    seed: 3,
    maxParticles: 0,
    luck: truth.luck,
    onHandled: truth.onHandled,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  engine.load(d);
  for (let ms = 0; ms < 60_000; ms += 10) {
    script?.(engine, ms);
    if (ms % 200 === 0 && ms / 200 < count) engine.inject("source", 1);
    engine.step(10);
  }
  const { nodes, inSystem } = engine.snapshot();
  return { engine, nodes, inSystem, truth, again: (id: string) => nodes[id].repeated ?? 0 };
}
/** The engine's number is the independent one, at every component. */
function agrees({ nodes, truth }: ReturnType<typeof play>) {
  for (const n of Object.values(nodes)) {
    if (!["processor", "store"].includes(n.role)) continue;
    expect([n.id, n.repeated ?? 0, n.skipped ?? 0]).toEqual([n.id, truth.repeated(n.id), truth.skipped(n.id)]);
  }
}

describe("counted", () => {
  // Each answer takes 400 ms, so each of three tries gives up first, and all three finish.
  const slow = (caller: Caller = { deadlineMs: 200, retry: RETRY }) =>
    design([node("pay", "service.go", { latencyMs: 400, concurrency: 50 })], [call("source", "pay", caller)]);

  it("a caller that gives up and tries again: every try after the first that finishes", () => {
    const run = play(slow());
    expect(run.again("pay")).toBe(40);
    agrees(run);
  });

  it("not without retries, nor when what was tried before had failed", () => {
    expect(play(slow({ deadlineMs: 200 })).again("pay")).toBe(0);
    const run = play(
      design(
        [node("pay", "service.go", { latencyMs: 20, failureRate: 0.5, concurrency: 50 })],
        [call("source", "pay", { retry: RETRY })],
      ),
    );
    expect(run.nodes.pay.failed).toBeGreaterThan(5);
    expect(run.nodes.pay.repeated).toBeUndefined();
    agrees(run);
  });

  /** A worker that pays, then sends a mail that fails at first: the queue delivers it again. */
  const worker = (...extra: DiagramEdge[]) =>
    design(
      [
        node("queue", "generic.queue", { maxDeliveryCount: 10 }),
        node("worker"),
        node("pay"),
        node("mail", "service.go", { latencyMs: 300, concurrency: 50 }),
      ],
      [send("source", "queue"), send("queue", "worker"), call("worker", "pay"), call("worker", "mail"), ...extra],
    );
  const mailDown = (engine: SimEngine, ms: number) => {
    if (ms === 900) engine.setNodeStatus("mail", "down");
    if (ms === 2000) engine.setNodeStatus("mail", "up");
  };

  it("a redelivery counts at what its consumer had called, not at the consumer, which never finished it", () => {
    const run = play(worker(), 20, mailDown);
    expect(run.again("pay")).toBeGreaterThan(3);
    expect(run.nodes.worker.repeated).toBeUndefined();
    expect(run.nodes.worker.failed).toBeGreaterThan(3);
    agrees(run);
  });

  it("retries after a timeout and redeliveries together, down a chain of calls and through a second queue", () => {
    const d = design(
      [
        node("queue", "generic.queue", { maxDeliveryCount: 10 }),
        node("worker"),
        node("pay", "service.go", { latencyMs: 150, concurrency: 50 }),
        node("bank"),
        node("ledger", "postgres"),
        node("paid", "generic.queue"),
        node("mailer"),
      ],
      [
        send("source", "queue"),
        send("queue", "worker"),
        call("worker", "pay", { deadlineMs: 200, retry: { ...RETRY, maxAttempts: 2 } }),
        call("pay", "bank"),
        call("bank", "ledger"),
        send("pay", "paid"),
        send("paid", "mailer"),
      ],
    );
    const run = play(d, 30);
    for (const id of ["pay", "bank", "ledger", "mailer"]) expect(run.again(id), id).toBeGreaterThan(20);
    agrees(run);
  });

  it("two ways are two pieces of work: a fan-out to one component, over two branches or two connections", () => {
    const d = design(
      [node("order"), node("a"), node("b"), node("notify")],
      [
        call("source", "order"),
        send("order", "a"),
        send("order", "b"),
        send("a", "notify"),
        send("b", "notify"),
        { ...send("order", "notify"), id: "straight" },
      ],
    );
    const once = play(d);
    expect(once.nodes.notify).toMatchObject({ processed: 60 });
    expect(once.nodes.notify.repeated).toBeUndefined();
    agrees(once);
    // Done again as a whole, each of the three counts.
    const slow = {
      ...d,
      edges: d.edges.map((e) =>
        e.id === "source-order" ? call("source", "order", { deadlineMs: 20, retry: { ...RETRY, maxAttempts: 2 } }) : e,
      ),
    };
    const twice = play(slow);
    expect([twice.again("order"), twice.again("a"), twice.again("notify")]).toEqual([20, 20, 60]);
    agrees(twice);
  });

  it("says nothing of what two consumers of one queue, or two targets of a gateway, may have done for each other", () => {
    const d = worker();
    d.nodes.push(node("other"));
    d.edges.push(send("queue", "other"), call("other", "pay"), call("other", "mail"));
    const calm = play(d, 20);
    expect([calm.again("pay"), calm.nodes.pay.processed]).toEqual([0, 20]);
    const run = play(d, 20, mailDown);
    expect(run.nodes.pay.processed).toBeGreaterThan(20);
    expect(run.nodes.pay.repeated).toBeUndefined();
    const balanced = design(
      [
        node("lb", "nginx", { latencyMs: 0 }),
        ...["a", "b"].map((id) => node(id, "service.go", { latencyMs: 400 })),
        node("db", "postgres"),
      ],
      [
        call("source", "lb", { deadlineMs: 200, retry: { ...RETRY, maxAttempts: 2 } }),
        call("lb", "a"),
        call("lb", "b"),
        call("a", "db"),
        call("b", "db"),
      ],
    );
    const both = play(balanced);
    expect(both.nodes.db.processed).toBe(40);
    expect(both.nodes.db.repeated).toBeUndefined();
  });

  it("only from p4-w6, and changes nothing else there", () => {
    for (const revision of PLANNING_REVISIONS) {
      const run = play({ ...worker(), planning: { revision } }, 10, mailDown);
      expect("repeated" in run.nodes.pay, revision).toBe(revision === "p4-w6");
      const on = play(idempotent({ ...worker(), planning: { revision } }, "pay"), 10, mailDown);
      if (revision !== "p4-w6") expect(on.engine.snapshot()).toEqual(run.engine.snapshot());
    }
  });
});

describe("idempotent", () => {
  const chain = (caller: Caller, ms = 400) =>
    design(
      [
        node("pay"),
        node("bank", "service.go", { latencyMs: ms, concurrency: 50 }),
        node("paid", "generic.queue"),
        node("mail"),
      ],
      [call("source", "pay", caller), call("pay", "bank"), send("pay", "paid"), send("paid", "mail")],
    );

  it("does a copy's work no second time, and nothing behind it gets one", () => {
    const caller = { deadlineMs: 200, retry: RETRY };
    const off = play(chain(caller));
    expect([off.again("pay"), off.again("bank"), off.again("mail")]).toEqual([40, 40, 40]);
    const on = play(idempotent(chain(caller), "pay"));
    // The second try gets the first one's answer in time, so there is no third.
    expect(on.nodes.pay).toMatchObject({ skipped: 20, processed: 40 });
    for (const id of ["pay", "bank", "mail"]) expect(on.nodes[id].repeated, id).toBeUndefined();
    expect([on.nodes.bank.processed, on.nodes.mail.processed]).toEqual([20, 20]);
    expect(on.inSystem).toBe(0);
    agrees(on);
  });

  it("a copy that comes while the first still waits gets its answer: callers that would all fail are answered", () => {
    // 400 ms of the bank, a timeout of 300: the second try waits for what the first one started.
    const caller = { deadlineMs: 300, retry: { ...RETRY, maxAttempts: 2 } };
    expect(play(chain(caller)).nodes.source.processed).toBe(0);
    const on = play(idempotent(chain(caller), "pay"));
    expect(on.nodes.source.processed).toBe(20);
    expect(on.nodes.bank.processed).toBe(20);
  });

  it("waits without a thread, so that the first one can go on when it needs one again", () => {
    const d = idempotent(chain({ deadlineMs: 200, retry: RETRY }), "pay");
    d.nodes[1].props = { ...d.nodes[1].props, concurrency: 1, replicas: 1 };
    d.edges[1].props = { travelMs: 10, caller: { wait: "non-blocking", replyMs: 20 } };
    const on = play(d);
    expect(on.nodes.bank.processed).toBe(20);
    expect(on.inSystem).toBe(0);
    expect(on.engine.frame().nodes.pay.inFlight).toBe(0);
    agrees(on);
  });

  it("forgets a try that failed, and then does the work", () => {
    const d = idempotent(chain({ retry: { ...RETRY, maxAttempts: 10 } }, 20), "pay");
    const on = play(d, 20, (engine, ms) => {
      if (ms === 500) engine.setNodeStatus("bank", "down");
      if (ms === 900) engine.setNodeStatus("bank", "up");
    });
    expect(on.nodes.pay.failed).toBeGreaterThan(2);
    expect([on.nodes.source.processed, on.nodes.bank.processed]).toEqual([20, 20]);
    expect(on.nodes.pay.skipped).toBeUndefined();
  });

  it("leaves nothing waiting behind an outage of its own, or a pause", () => {
    for (const status of ["down", "paused"] as const) {
      const on = play(idempotent(chain({ deadlineMs: 200, retry: RETRY }), "pay"), 20, (engine, ms) => {
        if (ms === 1000) engine.setNodeStatus("pay", status);
        if (ms === 1500) engine.setNodeStatus("pay", "up");
      });
      expect(on.inSystem, status).toBe(0);
      expect(on.engine.frame().nodes.pay).toMatchObject({ inFlight: 0, backlog: 0 });
      agrees(on);
    }
  });

  it("on the worker it doesn't help what the worker calls: it never finished, so it does all of it again", () => {
    const d = design(
      [node("queue", "generic.queue", { maxDeliveryCount: 10 }), node("worker"), node("pay"), node("mail")],
      [send("source", "queue"), send("queue", "worker"), call("worker", "pay"), call("worker", "mail")],
    );
    const script = (engine: SimEngine, ms: number) => {
      if (ms === 900) engine.setNodeStatus("mail", "down");
      if (ms === 2000) engine.setNodeStatus("mail", "up");
    };
    const on = play(idempotent(d, "worker"), 20, script);
    expect(on.nodes.worker.skipped).toBeUndefined();
    expect(on.again("pay")).toBeGreaterThan(2);
    expect(play(idempotent(d, "pay"), 20, script).nodes.pay.repeated).toBeUndefined();
  });
});

describe("over time", () => {
  /** A bank that takes 300 ms behind a payment service, and a caller that waits 200. */
  const busy = (on: boolean) => {
    const d = design(
      [
        node("pay"),
        node("bank", "service.go", { latencyMs: 300, concurrency: 50 }),
        node("paid", "generic.queue"),
        node("mail"),
      ],
      [
        call("source", "pay", { deadlineMs: 200, retry: { ...RETRY, maxAttempts: 2 } }),
        call("pay", "bank"),
        send("pay", "paid"),
        send("paid", "mail"),
      ],
    );
    d.nodes[0].props!.ratePerSec = 20;
    return on ? idempotent(d, "pay") : d;
  };
  const start = (d: DiagramFile) => {
    const engine = createEngine({ scale: 1, seed: 3, maxParticles: 0 });
    engine.load(d);
    engine.setTraffic(true);
    return engine;
  };
  /** Every object that a saved moment of the engine holds on to. */
  const held = (root: unknown) => {
    const seen = new Set<unknown>();
    const todo = [root];
    while (todo.length) {
      const value = todo.pop();
      if (!value || typeof value !== "object" || seen.has(value)) continue;
      seen.add(value);
      if (value instanceof Map) todo.push(...value.keys(), ...value.values());
      else if (value instanceof Set) todo.push(...value);
      else todo.push(...Object.values(value));
    }
    return seen.size;
  };

  it.each([false, true])("remembers nothing that is over (idempotent: %s)", (on) => {
    const engine = start(busy(on));
    let played = 0;
    const sizes = [30, 300].map((seconds) => {
      for (; played < seconds; played++) for (let i = 0; i < 100; i++) engine.step(10);
      return held(engine.checkpoint());
    });
    const { pay } = engine.snapshot().nodes;
    expect(on ? pay.skipped : pay.repeated).toBeGreaterThan(5_000);
    expect(sizes[1]).toBeLessThan(sizes[0] * 1.1);
  });

  it("a moment taken while copies wait plays on the same", () => {
    const engine = start(busy(true));
    engine.step(5000);
    // A copy waits 120 ms for an answer, 20 times a second: some always do.
    expect(engine.snapshot().nodes.pay.inFlight).toBeGreaterThan(0);
    const saved = engine.checkpoint();
    engine.step(7000);
    const end = structuredClone(engine.snapshot());
    for (let i = 0; i < 2; i++) {
      engine.restore(saved);
      engine.step(7000);
      expect(engine.snapshot()).toEqual(end);
    }
  });
});

describe("dots for several messages", () => {
  const chain = (on: boolean) => {
    const d = design(
      [
        node("pay", "service.go", { concurrency: 100 }),
        node("bank", "service.go", { latencyMs: 400, concurrency: 100 }),
      ],
      [call("source", "pay", { deadlineMs: 300, retry: { ...RETRY, maxAttempts: 2 } }), call("pay", "bank")],
    );
    return on ? idempotent(d, "pay") : d;
  };
  it.each([2, 5, 10])("count for all of them, within the usual tolerance (scale %i)", (scale) => {
    for (const on of [false, true]) {
      const cohorts = cohortArrivals(scale, 50, 10_000);
      const one = drive(chain(on), 1, sameArrivals(cohorts, scale));
      const sampled = drive(chain(on), scale, cohorts);
      expectScaleEquivalent(one, sampled, 100);
      for (const key of ["repeated", "skipped"] as const) {
        const [real, shown] = [one.nodes.pay[key], sampled.nodes.pay[key]];
        expect(real === undefined).toBe(key === (on ? "repeated" : "skipped"));
        expect(Math.abs((shown ?? 0) * scale - (real ?? 0)), key).toBeLessThanOrEqual(scale);
      }
    }
  });

  it("show nothing once a dot was cut and nobody can tell which part came again", () => {
    // Four threads for dots of ten: each is done in parts.
    const d = chain(false);
    d.nodes[1].props = { ...d.nodes[1].props, concurrency: 4, replicas: 1 };
    const one = drive(d, 1, sameArrivals(cohortArrivals(10, 50, 10_000), 10));
    const sampled = drive(d, 10, cohortArrivals(10, 50, 10_000));
    expect(one.nodes.bank.repeated).toBeGreaterThan(0);
    for (const id of ["pay", "bank"])
      if (sampled.nodes[id].repeated !== undefined)
        expect(Math.abs(sampled.nodes[id].repeated! * 10 - one.nodes[id].repeated!)).toBeLessThanOrEqual(
          10 * 11 + 0.02 * one.nodes[id].repeated!,
        );
  });
});

describe("copies that wait", () => {
  const start = (d: DiagramFile, scale: number, luck?: ReturnType<typeof createLuck>) => {
    const engine = createEngine({
      scale,
      seed: 3,
      maxParticles: 0,
      luck,
      verifyLedger: assertLedgerInvariants,
      verifyOutcomes: assertOutcomeInvariants,
      verifyResources: assertResourceInvariants,
    });
    engine.load(d);
    return engine;
  };
  const guarded = (caller: Caller, pay: NodeSimProps = {}, bank: NodeSimProps = {}, charge: Caller = {}) =>
    idempotent(
      design(
        [node("pay", "service.go", pay), node("bank", "service.go", { latencyMs: 300, ...bank })],
        [call("source", "pay", caller), call("pay", "bank", charge)],
      ),
      "pay",
    );

  it("get no answer from a try that lost a part of its requests to a full queue", () => {
    const caller: Caller = {
      deadlineMs: 200,
      retry: { maxAttempts: 2, backoffMs: 50, strategy: "fixed", retryOn: ["timeout"] },
    };
    const queue = (limit: number) => ({ queue: { limit, whenFull: "drop-oldest" as const } });
    const engine = start(guarded(caller, { concurrency: 4, replicas: 1, ...queue(10) }), 10);
    const until = (ms: number) => engine.step(ms - engine.snapshot().time);
    engine.inject("source", 1);
    until(20);
    engine.inject("source", 1);
    until(230);
    engine.setNodeProps("pay", queue(14));
    engine.inject("source", 1);
    until(240);
    engine.setNodeProps("pay", { concurrency: 100 });
    engine.setNodeProps("bank", { latencyMs: 150 });
    until(20_000);
    const { source, pay, bank } = engine.snapshot().nodes;
    expect(pay.shed).toBeGreaterThan(0);
    // Whoever got an answer was charged.
    expect(bank.processed).toBeGreaterThanOrEqual(source.processed - 1e-9);
    expect(pay.inFlight).toBe(0);
  });

  it("are found at their component", () => {
    const engine = start(
      guarded({ deadlineMs: 200, retry: { ...RETRY, maxAttempts: 2 } }, {}, { latencyMs: 2000 }),
      1,
      createLuck(3),
    );
    engine.inject("source", 1);
    // Both tries wait: the first for the bank, the second for the first.
    engine.step(400);
    const at: string[] = [];
    engine.whereabouts!((_, where) => at.push(where));
    expect(at.filter((where) => where === "pay")).toHaveLength(2);
  });

  it("fail with the try they waited for, whatever a later one does", () => {
    let waited = 0;
    for (let ms = 200; ms <= 420; ms += 10) {
      const engine = start(
        guarded(
          { deadlineMs: 100, retry: { ...RETRY, maxAttempts: 3 } },
          { latencyMs: 20 },
          { latencyMs: ms, failureRate: 1 },
          // The reply is work too, so the first one fails in the same round in which the third is looked up.
          { wait: "non-blocking", replyMs: 60 },
        ),
        1,
      );
      engine.inject("source", 1);
      let first = 0;
      for (let at = 10; at <= 2000; at += 10) {
        engine.step(10);
        const { failed } = engine.snapshot().nodes.pay;
        if (failed && !first) first = at;
        // The second one came 150 ms after the first, and had its own 20.
        if (first && at === first + 10 && first > 200) {
          waited++;
          expect(failed, `bank ${ms} ms`).toBeGreaterThanOrEqual(2);
        }
      }
      expect(engine.snapshot().nodes.pay.inFlight, `bank ${ms} ms`).toBe(0);
    }
    expect(waited).toBeGreaterThan(15);
  });

  it("have all their CPU work done, also what goes on after they gave up their thread", () => {
    const d = guarded(
      { deadlineMs: 200, retry: { ...RETRY, maxAttempts: 3 } },
      {
        latencyMs: 20,
        concurrency: 7,
        replicas: 2,
        resources: { ...resourceLesson("cpu-worker"), cpuMsPerMessage: 200 },
      },
      { latencyMs: 900, concurrency: 100 },
      { wait: "blocking" },
    );
    for (const scale of [1, 5]) {
      const engine = start(d, scale);
      for (let i = 0; i < 5; i++) {
        engine.inject("source", 5 / scale);
        engine.step(200);
      }
      engine.step(20_000);
      const { pay } = engine.snapshot().nodes;
      expect(pay.inFlight, `scale ${scale}`).toBe(0);
      expect(pay.resources!.executedCpuMs, `scale ${scale}`).toBeCloseTo(pay.processed * scale * 200, 3);
    }
  });
});

describe("random designs", () => {
  const made = (seed: number, revision: Revision): DiagramFile => {
    const { diagram } = randomTraffic(seed);
    return { ...diagram, format: "diagrams/v2", planning: { ...diagram.planning, revision } };
  };
  function run(d: DiagramFile, seed: number, scale = 1) {
    const truth = followed();
    const { simulation } = randomTraffic(seed);
    const played = createSimulationRun(
      d,
      { ...simulation, seed, scale },
      { luck: truth.luck, onHandled: truth.onHandled },
    );
    for (let i = 0; i < 1500; i++) played.step(20);
    return { snapshot: played.engine.snapshot(), truth };
  }

  it("agree with following every message, or say nothing; idempotent or not; and nothing gets stuck", () => {
    let [again, skipped, silent] = [0, 0, 0];
    for (let seed = 1; seed <= 250; seed++) {
      const d = made(seed, "p4-w6");
      const some = idempotent(d, ...d.nodes.filter((_, i) => (seed + i) % 3 === 0).map((n) => n.id));
      const { snapshot, truth } = run(some, seed);
      for (const n of Object.values(snapshot.nodes)) {
        if (!["processor", "store"].includes(n.role)) continue;
        const [is, was] = [
          [n.repeated ?? 0, n.skipped ?? 0],
          [truth.repeated(n.id), truth.skipped(n.id)],
        ];
        if (!is[0] && !is[1] && (was[0] || was[1])) silent++;
        else expect([seed, n.id, ...is]).toEqual([seed, n.id, ...was]);
        again += is[0];
        skipped += is[1];
      }
    }
    expect(silent).toBeLessThan(10);
    expect(again).toBeGreaterThan(100);
    expect(skipped).toBeGreaterThan(30);
  }, 120_000);

  it("moving there from p4-w5 changes nothing but these counts", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const was = run(made(seed, "p4-w5"), seed).snapshot;
      const now = run(made(seed, "p4-w6"), seed).snapshot;
      for (const n of Object.values(now.nodes)) delete n.repeated;
      expect(now, `seed ${seed}`).toEqual(was);
    }
  }, 120_000);
});
