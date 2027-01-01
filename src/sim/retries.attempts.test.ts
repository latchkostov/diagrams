import { watchCheckpoints } from "../test/checkpointProbe";
import { expect, it } from "vitest";
import type { RetryPolicy } from "../model/admission";
import type { DiagramFile } from "../model/types";
import { resourceLesson } from "../model/autoscalingLessons";
import { waitingFixture } from "../lab/waitingFixture";
import { createEngine } from "./engine";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import { realSnapshot } from "./units";

/**
 * Classification belongs to each logical attempt: a join, its continuation and every retry are
 * separate attempts, so a successful join never colours the reply of a continuation that failed.
 */

const transientOnly: RetryPolicy = { maxAttempts: 3, backoffMs: 100, strategy: "fixed", retryOn: ["transient"] };

/** Source -(retried Request)-> Caller -(non-blocking, 200 ms continuation)-> Side. */
function continuationChain(policy: RetryPolicy = transientOnly): DiagramFile {
  const d = waitingFixture();
  d.planning!.revision = "p3-w2";
  d.nodes[1].props = {
    replicas: 2,
    concurrency: 1,
    latencyMs: 0,
    jitter: 0,
    resources: {
      ...resourceLesson(),
      cpuMsPerMessage: 51,
      terminationGraceMs: 100,
      startup: { delayMs: 0, jitterFraction: 0 },
    },
  };
  d.nodes[2] = { ...d.nodes[2], id: "side", props: { api: { latencyMs: 20, errorRate: 0 }, jitter: 0 } };
  d.edges = [
    { id: "input", from: "source", to: "caller", kind: "sync", props: { travelMs: 10, caller: { retry: policy } } },
    {
      id: "side-call",
      from: "caller",
      to: "side",
      kind: "sync",
      props: { travelMs: 10, caller: { wait: "non-blocking", replyMs: 200 } },
    },
  ];
  return d;
}

function engine(scale: number, outcomes?: Map<number, { ok: boolean; cause?: string }>) {
  return createEngine({
    seed: 19,
    scale,
    maxParticles: 0,
    verifyResilience: assertResilienceInvariants,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes(s) {
      assertOutcomeInvariants(s);
      if (outcomes) for (const a of s.attempts) if (a.node === "caller" && a.outcome) outcomes.set(a.id, a.outcome);
    },
  });
}

const retryReasons = (e: ReturnType<typeof createEngine>) =>
  e
    .snapshot()
    .events.filter((event) => event.kind === "retry")
    .map((event) => /after \d+ ms, (\w+)/.exec(event.text)?.[1]);

it.each([
  { scale: 1, requests: 2, shrinkAt: 100 },
  { scale: 10, requests: 1, shrinkAt: 60 },
])(
  "a continuation terminated by drain grace after a successful join retries upstream as transient (scale $scale)",
  ({ scale, requests, shrinkAt }) => {
    const outcomes = new Map<number, { ok: boolean; cause?: string }>();
    const e = engine(scale, outcomes);
    e.load(continuationChain());
    e.inject("source", requests);
    e.step(shrinkAt);
    // Shrink while a continuation runs: its replica drains and the 100 ms grace terminates it.
    e.setNodeProps("caller", { replicas: 1 });
    e.step(4000);
    expect(retryReasons(e)).toEqual(["500"]);
    const s = e.snapshot();
    expect(s.edges.input.calls).toMatchObject({ requests, attempts: requests + 1, retried: 1, failed: 1 });
    expect(s.edges.input.calls).toMatchObject({ succeeded: requests });
    // Every join succeeded; only the terminated continuation failed, with its own cause.
    const causes = [...outcomes.values()].map((o) => o.cause);
    expect(causes.filter((c) => c !== "success")).toEqual(["error"]);
    expect(causes).toHaveLength(2 * (requests + 1));
    expect(s.inSystem).toBe(0);
  },
);

it.each([
  { scale: 1, wait: "blocking" },
  { scale: 10, wait: "blocking" },
  { scale: 1, wait: "non-blocking" },
  { scale: 10, wait: "non-blocking" },
])("paused successful join followed by outage retries upstream ($wait, scale $scale)", ({ scale, wait }) => {
  const d = continuationChain({ ...transientOnly, backoffMs: 500 });
  d.nodes[1].props = { replicas: 1, concurrency: 4, latencyMs: 10, jitter: 0 };
  d.edges[1].props!.caller = { wait, replyMs: 1000 };
  const outcomes = new Map<number, { ok: boolean; cause?: string }>();
  const e = engine(scale, outcomes);
  e.load(d);
  e.inject("source", 1);
  e.step(30);
  e.setNodeStatus("caller", "paused");
  e.step(300);
  // The downstream call succeeded while paused. The caller has not answered yet.
  expect([...outcomes.values()].map((o) => o.ok)).toEqual([true]);
  e.setNodeStatus("caller", "down");
  e.step(100);
  expect(retryReasons(e)).toEqual(["503"]);
  expect([...outcomes.values()].map(({ ok, cause }) => ({ ok, cause }))).toEqual([
    { ok: true, cause: "success" },
    { ok: false, cause: "callee-down" },
  ]);
  // Restored during the 500 ms backoff: the retry is served.
  e.setNodeStatus("caller", "up");
  e.step(3000);
  const s = realSnapshot(e.snapshot());
  expect(s.edges.input.calls).toMatchObject({ attempts: 2 * scale, retried: scale, succeeded: scale, failed: scale });
  expect(s.nodes.caller.failed).toBe(scale);
  expect(s.inSystem).toBe(0);
});

it.each([
  { retryOn: ["transient"], attempts: 3 },
  { retryOn: ["throttled", "timeout"], attempts: 1 },
] as const)(
  "a continuation after a failed join carries the join's class upstream ($retryOn)",
  ({ retryOn, attempts }) => {
    const d = continuationChain({ ...transientOnly, retryOn: [...retryOn] });
    d.nodes[1].props = { replicas: 1, concurrency: 4, latencyMs: 10, jitter: 0 };
    d.nodes[2].props = { api: { latencyMs: 20, errorRate: 1 }, jitter: 0 };
    const outcomes = new Map<number, { ok: boolean; cause?: string }>();
    const e = engine(1, outcomes);
    e.load(d);
    e.inject("source", 1);
    e.step(3000);
    expect(e.snapshot().edges.input.calls).toMatchObject({ attempts, retried: attempts - 1, failed: attempts });
    // Each attempt is a failed join, then its continuation replying with the join's inherited cause.
    expect([...outcomes.values()].map((o) => o.cause)).toEqual(Array(2 * attempts).fill("error"));
    expect(e.snapshot().inSystem).toBe(0);
  },
);

it.each([1, 10])(
  "an outage during a running continuation after a successful join retries upstream (scale %s)",
  (scale) => {
    const d = continuationChain({ ...transientOnly, backoffMs: 500 });
    d.nodes[1].props = { replicas: 1, concurrency: 4, latencyMs: 10, jitter: 0 };
    const outcomes = new Map<number, { ok: boolean; cause?: string }>();
    const e = engine(scale, outcomes);
    e.load(d);
    e.inject("source", 1);
    e.step(150);
    e.setNodeStatus("caller", "down");
    e.step(100);
    e.setNodeStatus("caller", "up");
    e.step(3000);
    expect(retryReasons(e)).toEqual(["503"]);
    expect(e.snapshot().edges.input.calls).toMatchObject({ attempts: 2, retried: 1, succeeded: 1, failed: 1 });
    expect([...outcomes.values()].map((o) => o.cause)).toEqual(["success", "callee-down", "success", "success"]);
    expect(e.snapshot().inSystem).toBe(0);
  },
);

it("a Request blocked by a deny rule is terminal upstream, as a missing route is", () => {
  const d = continuationChain({ ...transientOnly, retryOn: ["transient", "throttled", "timeout"] });
  d.nodes[1].props = { replicas: 1, concurrency: 4, latencyMs: 10, jitter: 0 };
  d.edges[1].props = { ...d.edges[1].props, deny: true };
  const e = engine(1);
  e.load(d);
  e.inject("source", 1);
  e.step(3000);
  expect(e.snapshot().edges.input.calls).toMatchObject({ attempts: 1, retried: 0, failed: 1 });
  expect(e.snapshot().nodes.caller.blocked).toBe(1);
  expect(e.snapshot().inSystem).toBe(0);
});

it.each(["blocking", "non-blocking"])("shutdown supersedes a paused downstream failure for %s callers", (wait) => {
  const d = continuationChain({ ...transientOnly, backoffMs: 500 });
  d.nodes[1].props = { latencyMs: 10, jitter: 0 };
  d.edges[1].props!.caller = { wait };
  d.edges[1].props!.networkDelayMs = 50;
  d.nodes[2].props = { api: { latencyMs: 20, errorRate: 1 }, jitter: 0 };
  const e = engine(1);
  e.load(d);
  e.inject("source", 1);
  e.step(20);
  e.setNodeStatus("caller", "paused");
  e.step(300);
  e.setNodeStatus("caller", "down");
  e.step(100);
  expect(retryReasons(e)).toEqual(["503"]);
});

it("a paused caller waits to send a due retry", () => {
  const d = continuationChain();
  d.nodes[1].props = { latencyMs: 10, jitter: 0 };
  d.edges[1].props!.caller = { wait: "blocking", retry: { ...transientOnly, backoffMs: 200 } };
  const e = engine(1);
  e.load(d);
  e.setNodeStatus("side", "down");
  e.inject("source", 1);
  e.step(100);
  e.setNodeStatus("caller", "paused");
  e.setNodeStatus("side", "up");
  e.step(500);
  expect(e.snapshot().edges["side-call"].delivered).toBe(1);
  e.restore(e.checkpoint());
  e.setNodeStatus("caller", "up");
  e.step(500);
  expect(e.snapshot().nodes.source.processed).toBe(1);
});

it("a connection freed during a pause cannot send the next request until resume", () => {
  const d = continuationChain();
  d.nodes[1].props = { latencyMs: 10, jitter: 0, concurrency: 2 };
  d.nodes[2].props = { api: { latencyMs: 100, errorRate: 0 }, jitter: 0 };
  d.edges[1].props!.caller = { poolConnections: 1 };
  const e = engine(1);
  e.load(d);
  e.inject("source", 2);
  e.step(50);
  expect(e.snapshot().edges["side-call"].delivered).toBe(1);
  e.setNodeStatus("caller", "paused");
  e.step(300);
  expect(e.snapshot().edges["side-call"].delivered).toBe(1);
  e.setNodeStatus("caller", "up");
  e.step(500);
  expect(e.snapshot().edges["side-call"].delivered).toBe(2);
  expect(e.snapshot().nodes.source.processed).toBe(2);
  expect(e.snapshot().inSystem).toBe(0);
});

it.each(["up", "down"] as const)("a paused caller spends no retry budget on a new failure before %s", (status) => {
  const d = continuationChain();
  d.nodes[1].props = { latencyMs: 10, jitter: 0 };
  d.edges[1].props = { networkDelayMs: 50, caller: { retry: transientOnly, fallback: {} } };
  const e = engine(1);
  e.load(d);
  e.setNodeStatus("side", "down");
  e.inject("source", 1);
  e.step(30);
  e.setNodeStatus("caller", "paused");
  e.step(500);
  expect.soft(e.snapshot().edges["side-call"].calls).toMatchObject({ failed: 1, retried: 0 });
  expect.soft(retryReasons(e)).toEqual([]);
  e.setNodeStatus("side", "up");
  e.setNodeStatus("caller", status);
  e.step(3000);
  const calls = e.snapshot().edges["side-call"].calls!;
  expect(calls.retried).toBe(status === "up" ? 1 : 0);
  expect(calls.unanswered ?? 0).toBe(status === "up" ? 0 : 1);
  expect(e.snapshot().inSystem).toBe(0);
});

it("an outage supersedes a timeout's legacy code and origin during a pause", () => {
  const d = continuationChain();
  d.nodes[1].props = { latencyMs: 10, jitter: 0 };
  d.nodes[2].props = { api: { latencyMs: 500 }, jitter: 0 };
  d.edges[0].props = { networkDelayMs: 50 };
  d.edges[1].props = { caller: { deadlineMs: 50 } };
  const e = engine(1);
  e.load(d);
  e.inject("source", 1);
  e.step(80);
  e.setNodeStatus("caller", "paused");
  e.step(100);
  e.setNodeStatus("caller", "down");
  const watch = watchCheckpoints();
  try {
    e.checkpoint();
    const reply = watch.sources[0][8].find((event) => event.edge?.id === "input" && event.ok === false)!;
    expect.soft(reply.code).toBeUndefined();
    expect(reply.timeoutOrigin).toBeUndefined();
  } finally {
    watch.stop();
  }
});

it("a paused replica with no termination grace cannot finish a held reply after scale-down", () => {
  const d = continuationChain();
  d.edges[0].props = { travelMs: 10 };
  d.edges[1].props = { caller: { wait: "blocking" } };
  d.nodes[1].props!.resources = {
    ...resourceLesson(),
    cpuMsPerMessage: 5,
    terminationGraceMs: 0,
    startup: { delayMs: 0, jitterFraction: 0 },
  };
  d.nodes[2].props = { api: { latencyMs: 100 }, jitter: 0 };
  const e = engine(1);
  e.load(d);
  e.inject("source", 2);
  e.step(50);
  expect(e.snapshot().edges["side-call"].delivered).toBe(2);
  e.setNodeStatus("caller", "paused");
  e.step(400);
  e.setNodeProps("caller", { replicas: 1 });
  e.setNodeStatus("caller", "up");
  e.step(500);
  expect(e.snapshot().nodes.caller).toMatchObject({ processed: 1, failed: 1 });
  expect(e.snapshot().inSystem).toBe(0);
});
