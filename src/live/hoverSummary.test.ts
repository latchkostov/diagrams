import { describe, expect, it } from "vitest";
import { HealthWindow } from "./healthWindow";
import type { EdgeSimState } from "../sim/types";
import type { NodeSimState } from "../sim/types";
import type { DiagramFile } from "../model/types";
import { compileTopology } from "../sim/topology";
import { t } from "../i18n";
import {
  dockedNodeVitals,
  edgeReadoutKind,
  flowSummary,
  nodeSummary,
  requestHealthy,
  requestSummary,
} from "./hoverSummary";

const node = (patch: Partial<NodeSimState> = {}): NodeSimState => ({
  id: "api",
  role: "processor",
  status: "up",
  backlog: 0,
  lag: {},
  inFlight: 0,
  processed: 0,
  failed: 0,
  dropped: 0,
  deadLettered: 0,
  throughput: 0,
  ...patch,
});
function observe(s: NodeSimState, calls: NonNullable<EdgeSimState["calls"]>[] = []) {
  const window = new HealthWindow();
  window.observe(
    {
      time: 0,
      nodes: { api: node() },
      edges: Object.fromEntries(
        calls.map((c, i) => [i, { id: String(i), active: 0, delivered: 0, calls: { ...c, timedOut: 0, failed: 0 } }]),
      ),
    },
    0,
  );
  // Threads that are busy at one look are no trouble yet.
  for (const time of [1000, 2000, 3000])
    window.observe(
      {
        time,
        nodes: { api: s },
        edges: Object.fromEntries(calls.map((c, i) => [i, { id: String(i), active: 0, delivered: 0, calls: c }])),
      },
      0,
    );
}
/** The same component after a queue that grew for ten seconds. */
function grown(patch: Partial<NodeSimState>) {
  const window = new HealthWindow();
  const s = node({ ...patch });
  for (let t = 0; t < 10; t++)
    window.observe({ time: 1000 * t, nodes: { api: node({ ...patch, failed: 0, backlog: 3 * t }) }, edges: {} }, 0);
  window.observe({ time: 10_000, nodes: { api: s }, edges: {} }, 0);
  return s;
}
describe("problem-first summaries", () => {
  it.each([
    { name: "idle at zero replicas", slots: 0, working: 0, waiting: 0, queued: 0, exhausted: false },
    { name: "waking with queued demand", slots: 0, working: 0, waiting: 0, queued: 5, exhausted: false },
    { name: "idle with capacity", slots: 4, working: 0, waiting: 0, queued: 0, exhausted: false },
    { name: "working at capacity and keeping up", slots: 4, working: 4, waiting: 0, queued: 0, exhausted: false },
    { name: "working at capacity while work waits", slots: 4, working: 4, waiting: 0, queued: 1, exhausted: true },
    { name: "waiting at capacity", slots: 4, working: 0, waiting: 4, queued: 2, exhausted: true },
    { name: "below capacity", slots: 4, working: 1, waiting: 2, queued: 0, exhausted: false },
  ])("uses current thread occupancy for $name", ({ slots, working, waiting, queued, exhausted }) => {
    const summary = nodeSummary(
      node({
        threads: { slots, working, waiting, queued, waitingOn: [] },
        backlog: queued,
        // Historical work does not make an idle node busy now.
        processed: 100,
      }),
      [],
    );
    expect(summary.problems.some((p) => p.key === "threads")).toBe(exhausted);
    expect(summary.vitals.find((v) => v.key === "threads")?.bad).toBe(exhausted);
  });
  it("prioritizes down, timeouts, exhausted threads and retries in that order", () => {
    const s = node({
      status: "down",
      threads: { working: 1, waiting: 3, slots: 4, queued: 1, waitingOn: [] },
      backlog: 100,
      dropped: 2,
    });
    const calls = [
      {
        inFlight: 3,
        held: 3,
        timedOut: 7,
        failed: 10,
        late: 0,
        windowRequests: 10,
        windowAttempts: 30,
        windowRetried: 20,
      },
    ];
    observe(s, calls);
    expect(nodeSummary(s, calls).problems.map((p) => p.key)).toEqual(["down", "timeout", "threads", "retry", "loss"]);
  });
  it("reserves exactly four vitals and three summary sections as values change", () => {
    for (const role of ["source", "processor", "queue", "topic", "stream", "store", "sink", "gateway"] as const) {
      for (const backlog of [0, 1, 999, 1e8]) {
        const summary = nodeSummary(node({ role, backlog }), []);
        expect(summary.vitals).toHaveLength(4);
        expect(summary.sections).toHaveLength(3);
      }
    }
  });
  it("a broker's messages waiting to be delivered again take the place of its work in flight", () => {
    const keys = (redelivering?: number) =>
      nodeSummary(node({ role: "queue", redelivering }), []).vitals.map((vital) => vital.key);
    expect(keys()).toEqual(["rate", "backlog", "groups", "inFlight"]);
    expect(keys(4)).toEqual(["rate", "backlog", "groups", "retrying"]);
    expect(nodeSummary(node({ role: "queue", redelivering: 4 }), []).vitals[3]).toMatchObject({
      label: t("hover.toRetry"),
      value: "4",
    });
  });
  it("does not call retained unread messages lag, or deny-rule refusals losses", () => {
    const summary = nodeSummary(grown({ role: "topic", noConsumer: true, backlog: 30, blocked: 4 }), []);
    expect(summary.vitals[1].label).toBe("Kept");
    // Kept for whoever reads it later: no tile, badge or collapsed boundary calls that a problem either.
    expect(summary.problems).toEqual([]);
    expect(summary.vitals[3].value).toBe("0");
  });
  it("only calls lag growing when observed backlog grew", () => {
    expect(nodeSummary(node({ role: "topic", backlog: 30 }), []).problems).toEqual([]);
    expect(nodeSummary(grown({ role: "topic", backlog: 30 }), []).problems[0].key).toBe("lag");
  });
});

describe("dead letters are moved, not lost", () => {
  it("counts only drops as loss and shows dead-letter transfers apart", () => {
    const moved = nodeSummary(node({ deadLettered: 10 }), []);
    expect(moved.problems.map((p) => p.key)).not.toContain("loss");
    expect(moved.vitals.find((v) => v.key === "loss")?.value).toBeUndefined();
    expect(moved.facts.find((f) => f.key === "deadLettered")).toMatchObject({ value: "10" });
    expect(moved.facts.find((f) => f.key === "deadLettered")?.bad).toBeFalsy();
    const state = node({ role: "queue", deadLettered: 10, dropped: 2 });
    observe(state);
    const broker = nodeSummary(state, []);
    expect(broker.problems.find((p) => p.key === "loss")?.text).toBe("2 messages lost.");
    expect(broker.vitals.find((v) => v.key === "loss")).toBeUndefined();
  });
});

describe("connection cards", () => {
  const diagram: DiagramFile = {
    format: "diagrams/v1",
    title: "Edges",
    planning: { revision: "p3-w2" },
    nodes: [
      { id: "svc", stencil: "generic.service", label: "Service", x: 0, y: 0 },
      { id: "api", stencil: "generic.service", label: "API", x: 300, y: 0 },
      { id: "topic", stencil: "generic.topic", label: "Topic", x: 300, y: 200 },
      { id: "cfg", stencil: "azure.app-configuration", label: "Config", x: 0, y: 200 },
    ],
    edges: [
      { id: "call", from: "svc", to: "api", kind: "sync" },
      { id: "publish", from: "svc", to: "topic" },
      { id: "config", from: "svc", to: "cfg", relation: "config" },
      { id: "denied", from: "svc", to: "api", kind: "sync", props: { share: 0 } },
    ],
  } as DiagramFile;
  const kind = (d: DiagramFile, id: string) =>
    edgeReadoutKind(
      d,
      d.edges.find((e) => e.id === id)!,
      compileTopology(d),
    );
  it("gives caller semantics only to active Request edges in a model where callers wait", () => {
    expect(kind(diagram, "call")).toBe("request");
    expect(kind(diagram, "publish")).toBe("flow");
    expect(kind(diagram, "config")).toBe("dependency");
    expect(kind(diagram, "denied")).toBe("flow");
    expect(kind({ ...diagram, planning: { revision: "p3" } } as DiagramFile, "call")).toBe("flow");
  });
  it("message and dependency summaries carry no thread, retry, timeout or request readouts", () => {
    for (const summary of [
      flowSummary("flow", { id: "publish", delivered: 7, active: 2 }),
      flowSummary("dependency", undefined),
    ]) {
      const keys = [...summary.vitals, ...summary.facts, ...summary.sections].map((f) => f.key);
      for (const key of ["held", "timeouts", "retries", "breaker", "requests", "attempts", "goodput"])
        expect(keys).not.toContain(key);
      expect(summary.problems).toEqual([]);
    }
    expect(flowSummary("flow", { id: "publish", delivered: 7, active: 2 }).vitals.map((v) => v.value)).toEqual([
      "7",
      "2",
    ]);
  });
  const view = (patch: Partial<import("../sim/breaker").BreakerView>) => ({
    state: "closed" as const,
    remainingMs: 0,
    probesSent: 0,
    probesSettled: 0,
    probesInFlight: 0,
    probes: 5,
    failurePercent: 0,
    calls: 0,
    ...patch,
  });
  it("reports the breaker's published runtime state in its verdict and section", () => {
    const closed = requestSummary(undefined, view({}), true, 0);
    expect(closed.problems).toEqual([]);
    expect(closed.sections.find((s) => s.key === "breaker")?.summary).toBe("Closed · calls allowed");
    const open = requestSummary(undefined, view({ state: "open", remainingMs: 2500 }), true, 0);
    expect(open.problems[0]).toMatchObject({ key: "breaker", severe: true });
    expect(open.problems[0].text).toContain("3 more seconds");
    expect(open.sections.find((s) => s.key === "breaker")?.summary).toBe("Open · failing fast");
    const testing = requestSummary(undefined, view({ state: "half-open", probesSettled: 2 }), true, 0);
    expect(testing.problems[0]).toMatchObject({
      key: "breaker",
      text: "Breaker testing the callee: 2 of 5 test calls settled.",
    });
    expect(testing.sections.find((s) => s.key === "breaker")?.summary).toBe("Testing · checking recovery");
    expect(requestSummary(undefined, undefined, true, 0).sections.find((s) => s.key === "breaker")?.summary).toBe("—");
    // Current breaker state leads cumulative timeout counts.
    const calls = { inFlight: 5, held: 0, timedOut: 20, failed: 20, late: 0 };
    observe(node(), [calls]);
    expect(requestSummary(calls, view({ state: "half-open" }), true, 0).problems.map((p) => p.key)).toEqual([
      "breaker",
      "timeout",
    ]);
  });
});

it("keeps the hero verdict out of attention facts and cumulative timeouts out of duplicate summaries", () => {
  const calls = { inFlight: 1, held: 1, timedOut: 42, failed: 42, succeeded: 100, late: 0 };
  observe(node(), [calls]);
  const n = nodeSummary(node(), [calls]);
  expect(n.problems[0].key).toBe("timeout");
  expect(n.facts.some((f) => f.label === n.problems[0].text)).toBe(false);
  const e = requestSummary(calls, undefined, true, 0);
  expect(e.facts.some((f) => f.label === e.problems[0].text)).toBe(false);
  expect(e.facts.some((f) => f.key === "timeouts")).toBe(false);
});

it("historical shedding stays out of current verdicts and facts", () => {
  const summary = nodeSummary(node({ rejected: 12, shed: 12, queueDepth: 2, queueLimit: 3 }), []);
  expect(summary.problems).toEqual([]);
  expect(summary.facts.some((f) => f.key === "shed")).toBe(false);
  expect(summary.facts.find((f) => f.key === "queueLimit")?.value).toBe("2 of 3 queued");
});

it("keeps secondary problem explanations ahead of queue facts", () => {
  const state = grown({
    threads: { working: 1, waiting: 0, slots: 1, queued: 30, waitingOn: [] },
    failed: 3,
    backlog: 30,
    rejected: 12,
    shed: 12,
    queueDepth: 2,
    queueLimit: 3,
  });
  const summary = nodeSummary(state, []);
  expect(summary.problems[0].key).toBe("threads");
  expect(summary.facts.slice(0, 2).map((f) => f.key)).toEqual(["failed", "waiting"]);
  expect(summary.facts.map((f) => f.key)).not.toContain("shed");
  expect(summary.facts.map((f) => f.key)).toContain("queueLimit");
});

it("docked vitals keep backlog distinct from active work and use the topic's kept count", () => {
  const s = node({ backlog: 2100, inFlight: 17, throughput: 123, processed: 8000 });
  expect(dockedNodeVitals(s).map((v) => [v.key, v.value])).toEqual([
    ["rate", "123/s"],
    ["queue", "2.1k"],
    ["inFlight", "17"],
    ["latency", "—"],
  ]);
  expect(dockedNodeVitals({ ...s, role: "topic", noConsumer: true })[1]).toMatchObject({
    label: "Kept",
    value: "2.1k",
    bad: false,
  });
});

it("a caller answering from a fallback says how many, first among its facts, without calling it a problem", () => {
  const s = node({ throughput: 40, processed: 990, degraded: 467 });
  const summary = nodeSummary(s, []);
  expect(summary.problems).toEqual([]);
  expect(summary.facts[0]).toMatchObject({ key: "degraded", value: "467" });
});

describe("a caller whose calls fail while a fallback answers", () => {
  type Calls = NonNullable<EdgeSimState["calls"]>;
  const breaker = { state: "open", remainingMs: 2400 } as EdgeSimState["breaker"];
  /** Ten seconds of ten failed calls a second, of which the fallback answered `answered`. */
  const watch = (answered: number, open = false, timeouts = true) => {
    const health = new HealthWindow();
    let s = node(),
      calls = {} as Calls;
    for (let i = 0; i <= 10; i++) {
      s = node({ processed: i * answered, degraded: i * answered, throughput: 10 });
      calls = { held: 0, inFlight: 0, late: 0, failed: i * 10, timedOut: i * 10, retried: 0, succeeded: 0 } as Calls;
      const unanswered = i * (10 - answered);
      Object.assign(calls, { fallback: i * answered, windowFallback: i * answered });
      Object.assign(calls, { unanswered, unansweredTimeouts: timeouts ? unanswered : 0 });
      const edges = { call: { calls, ...(open ? { breaker } : {}) } };
      health.observe({ time: i * 1000, nodes: { api: s }, edges }, 1);
    }
    return {
      node: nodeSummary(s, [calls]),
      call: requestSummary(calls, open ? breaker : undefined, false, 0),
      calls,
    };
  };
  const keys = (list: { key: string }[]) => list.map((item) => item.key);

  it("leads with the answers, without an alarm, when it answered them all", () => {
    for (const open of [false, true]) {
      const { node, call, calls } = watch(10, open);
      for (const summary of [node, call]) {
        expect(summary.problems).toEqual([]);
        expect(summary.degraded).toBe(true);
        expect(summary.facts.filter((fact) => fact.bad)).toEqual([]);
        // An open breaker is still said, as a fact.
        expect(keys(summary.facts).includes("breaker")).toBe(open);
      }
      expect(requestHealthy(calls, open ? breaker : undefined, false)).toMatch(/^100 calls answered from a fallback/);
    }
  });

  it("keeps the alarm for the rest when it answered only some", () => {
    const { node, call } = watch(7);
    for (const summary of [node, call])
      expect(summary.problems[0]).toMatchObject({ key: "timeout", severe: true, text: "30 requests timed out." });
    expect(keys(call.facts)).toContain("answered");
  });

  it("never calls another failure a timeout because answered calls timed out", () => {
    const { node, call } = watch(7, false, false);
    expect(keys(call.problems)).toEqual(["failed"]);
    expect(keys(node.problems)).not.toContain("timeout");
  });

  it("counts the answers the call pill counts, whenever the window is read", () => {
    const health = new HealthWindow();
    let calls = {} as Calls;
    for (const [time, fallback, windowFallback] of [
      [0, 0, 0],
      [9_500, 67, 67],
      [10_400, 67, 27],
    ]) {
      calls = { held: 0, inFlight: 0, late: 0, failed: fallback, timedOut: 0, fallback, windowFallback } as Calls;
      health.observe({ time, nodes: {}, edges: { call: { calls } } }, 1);
    }
    expect(requestHealthy(calls, undefined, false)).toMatch(/^27 calls answered from a fallback/);
  });

  it("changes nothing for a connection without a fallback", () => {
    const health = new HealthWindow();
    let calls = {} as Calls;
    for (const n of [0, 5]) {
      calls = { held: 0, inFlight: 0, late: 0, failed: n, timedOut: n } as Calls;
      health.observe({ time: n, nodes: {}, edges: { call: { calls } } }, 1);
    }
    const [problem] = requestSummary(calls, undefined, false, 0).problems;
    expect(problem).toMatchObject({ key: "timeout", text: "5 requests timed out." });
  });
});
