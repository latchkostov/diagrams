import { describe, expect, it } from "vitest";
import { validateDiagram } from "../interop/native";
import type { DiagramFile, Simulation } from "../model/types";
import { trafficOf } from "./traffic";
import { createEngine } from "../sim/engine";
import { costReport, WARNINGS, type CostNote } from "./usage";

type N = [id: string, stencil: string, props?: Record<string, unknown>];
type E = [from: string, to: string, kind?: "sync" | "async", props?: Record<string, unknown>];
/** Checked like a file, so a setting that isn't one can't pass for one that does nothing. */
function plan(revision: string, nodes: N[], edges: E[], planning: Record<string, unknown> = {}): DiagramFile {
  const checked = validateDiagram({
    format: "diagrams/v2",
    title: "Traffic",
    planning: { revision, ...planning },
    nodes: nodes.map(([id, stencil, props = {}], i) => ({
      id,
      stencil,
      label: id,
      x: i * 200,
      y: 0,
      props: { jitter: 0, ...props },
    })),
    edges: edges.map(([from, to, kind = "sync", props = {}]) => ({ id: `${from}-${to}`, from, to, kind, props })),
  });
  if (!checked.ok) throw new Error(checked.error);
  return checked.diagram;
}
const play: Simulation = { id: "", title: "", traffic: [] };
const rate = (d: DiagramFile, id: string) => trafficOf(d, play).counted.nodes[id].offered;
const notes = (d: DiagramFile, id: string, sim: Simulation = play): CostNote[] =>
  costReport(d, sim).rows.find((r) => r.id === id)!.notes;
const browser = (ratePerSec: number, more = {}): N => ["app", "client.browser", { ratePerSec, ...more }];
const fast = { latencyMs: 10, concurrency: 500, replicas: 2, failureRate: 0 };
const retry = (maxAttempts = 3, retryOn = ["transient", "timeout"]) => ({
  retry: { maxAttempts, backoffMs: 10, strategy: "fixed", retryOn },
});

describe("a queue in front of a router, from p4-w3", () => {
  const limit = { id: "rate", unit: "requests", amount: 5, windowMs: 1000, algorithm: "token-bucket" };
  /** It takes turns with a service, and answers 8 calls a second. */
  const behind = (api: Record<string, unknown>, rule: Record<string, unknown> = {}, sharedQuotas: unknown[] = []) =>
    plan(
      "p4-w3",
      [
        browser(20, { trafficMix: { mode: "shares", entries: [{ routeId: "a", share: 1 }] } }),
        ["q", "aws.sqs"],
        [
          "gw",
          "aws.api-gateway",
          {
            latencyMs: 125,
            api: { maxInFlight: 1, ...api },
            routeTable: {
              rules: [{ id: "r", match: { methods: ["GET"] }, targets: [{ edgeId: "gw-v1", weight: 1 }], ...rule }],
            },
          },
        ],
        ["other", "service.node", fast],
        ["v1", "service.node", fast],
      ],
      [
        ["app", "q", "async"],
        ["q", "gw", "async"],
        ["q", "other", "async"],
        ["gw", "v1"],
      ],
      { requestRoutes: [{ id: "a", address: { method: "GET", path: "/a" } }], sharedQuotas },
    );

  it("gets its turn all the same when a rate limit refuses some, the API's or a rule's own", () => {
    expect(rate(behind({}), "gw")).toBeCloseTo(8, 6);
    const refused = rate(behind({ quotas: [limit] }), "gw");
    expect(refused).toBeGreaterThan(9);
    expect(rate(behind({}, { quotas: [limit] }), "gw")).toBeCloseTo(refused, 6);
    const shared = { ...limit, sharedGroup: "team" };
    expect(rate(behind({}, { quotas: [shared] }, [{ ...limit, id: "team" }]), "gw")).toBeCloseTo(refused, 6);
  });
});

describe("failures", () => {
  it("that a deny rule causes aren't tried again", () => {
    const d = plan(
      "p3-w2",
      [browser(20), ["fn", "aws.lambda", { ...fast, failureRate: 0.1 }], ["db", "aws.dynamodb"]],
      [
        ["app", "fn", "sync", { caller: retry(2) }],
        ["fn", "db", "sync", { deny: true }],
      ],
    );
    // Its own errors are, one in ten. Playback sends 22/s.
    expect(rate(d, "fn")).toBeCloseTo(22, 6);
    expect(trafficOf(d, play).failing("fn")).toBeCloseTo(1, 6);
  });

  const routed = (match: object, targets: [string, number][], fallback?: [string, number][]): DiagramFile => {
    const to = (list: [string, number][]) => ({
      targets: list.map(([id, weight]) => ({ edgeId: `gw-${id}`, weight })),
    });
    return plan(
      "p3-w2",
      [
        browser(40, {
          trafficMix: {
            mode: "shares",
            entries: [
              { routeId: "a", share: 0.5 },
              { routeId: "b", share: 0.5 },
            ],
          },
        }),
        ["q", "aws.sqs", { maxDeliveryCount: 3 }],
        ["fn", "aws.lambda", fast],
        [
          "gw",
          "nginx",
          {
            routeTable: { rules: [{ id: "r", match, ...to(targets) }], ...(fallback ? { default: to(fallback) } : {}) },
          },
        ],
        ["v1", "service.node", fast],
        ["v2", "service.node", { ...fast, failureRate: 1 }],
        ["dead", "aws.sqs"],
      ],
      [
        ["app", "q", "async"],
        ["q", "fn", "async"],
        ["fn", "gw"],
        ["gw", "v1"],
        ["gw", "v2"],
        ["q", "dead", "async", { dlq: true }],
      ],
      {
        requestRoutes: [
          { id: "a", address: { method: "GET", path: "/a" } },
          { id: "b", address: { method: "GET", path: "/b" } },
        ],
      },
    );
  };
  const tried = (d: DiagramFile) => {
    const { counted, deliveries } = trafficOf(d, play);
    return counted.nodes.q.offered * deliveries.get("q-fn")!.deliveries;
  };

  it("behind a gateway count by its weights", () => {
    const canary = routed({ methods: ["GET"] }, [["v1", 95], ["v2", 5]]); // prettier-ignore
    expect(tried(canary)).toBeCloseTo(40 * (1 + 0.05 + 0.05 ** 2), 6);
    expect(rate(canary, "dead")).toBeCloseTo(40 * 0.05 ** 3, 6);
    expect(rate(canary, "v2")).toBeCloseTo(40 * 1.0525 * 0.05, 6);
  });

  it("include the requests no rule takes", () => {
    const half = routed({ path: { kind: "prefix", value: "/a" } }, [["v1", 100]]);
    // Every one of them comes back until the queue gives up. Playback: 80/s, and 20/s dead letters.
    expect(tried(half)).toBeCloseTo(20 + 20 * 3, 6);
    expect(rate(half, "dead")).toBeCloseTo(20, 6);
  });

  it("send a message round again on its own route", () => {
    // What comes back is of another type than what was first sent, so only the loop has it.
    const d = plan(
      "p3-w2",
      [
        browser(20, { messageType: "A", trafficMix: { mode: "shares", entries: [{ routeId: "a", share: 1 }] } }),
        ["q", "aws.sqs", { maxDeliveryCount: 1 }],
        ["fn", "service.node", { ...fast, failureRate: 0.5 }],
        ["db", "aws.dynamodb", { api: { errorRate: 0.5 } }],
        ["next", "aws.sqs"],
        ["dead", "aws.sqs"],
        ["again", "service.node", { ...fast, emits: "B" }],
      ],
      [
        ["app", "q", "async"],
        ["q", "fn", "async"],
        ["fn", "db", "sync", { caller: retry(2) }],
        ["fn", "next", "async", { requestFilter: { path: { kind: "prefix", value: "/a" } } }],
        ["q", "dead", "async", { dlq: true }],
        ["dead", "again", "async"],
        ["again", "q", "async"],
      ],
      { requestRoutes: [{ id: "a", address: { method: "GET", path: "/a" } }] },
    );
    // Whatever fails is sent again until it works, so in the end each message goes on once.
    expect(rate(d, "next")).toBeCloseTo(20, 5);
  });
});

describe("how long a function runs", () => {
  it("goes by the endpoint that's called", () => {
    const endpoints = [{ id: "slow", method: "GET", path: "/slow", behaviour: { latencyMs: 300 } }];
    const d = plan(
      "p3-w1",
      [browser(30), ["fn", "aws.lambda", { ...fast, latencyMs: 60, endpoints }], ["gw", "nginx"]],
      [["app", "fn", "sync", { endpointId: "slow" }], ["app", "gw"], ["gw", "fn"]], // prettier-ignore
    );
    expect(trafficOf(d, play).runs("fn").ms).toBeCloseTo((300 + 60) / 2, 6);
  });

  it("includes the pauses of a reader that keeps what fails", () => {
    const d = (more: object) =>
      plan(
        "p3-w1",
        [
          browser(10),
          ["q", "aws.sqs", { maxDeliveryCount: 2 }],
          ["fn", "aws.lambda", { ...fast, failureRate: 0.5, ...more }],
        ],
        [["app", "q", "async"], ["q", "fn", "async"]], // prettier-ignore
      );
    expect(trafficOf(d({}), play).runs("fn").ms).toBeCloseTo(10, 6);
    // 1.5 attempts a message, and half a pause.
    const paused = trafficOf(d({ retry: "inplace", retryBackoffMs: 300 }), play).runs("fn").ms;
    expect(paused).toBeCloseTo(10 + (0.5 * 300) / 1.5, 6);
  });
});

describe("readers of one stream", () => {
  it("share a small one's room between the kinds of message", () => {
    const sources: N[] = ["A", "B"].map((type) => [type, "client.browser", { ratePerSec: 20, messageType: type }]);
    const d = plan(
      "p3-w1",
      [
        ...sources,
        ["s", "aws.kinesis", { partitions: 4 }],
        ["big", "service.node", fast],
        ["small", "aws.lambda", { ...fast, latencyMs: 100, concurrency: 1, replicas: 1 }],
      ],
      [
        ["A", "s", "async"],
        ["B", "s", "async"],
        ["s", "big", "async", { group: "g" }],
        ["s", "small", "async", { group: "g" }],
      ],
    );
    expect(rate(d, "small")).toBeCloseTo(10, 6);
    expect(rate(d, "big")).toBeCloseTo(30, 6);
    expect(notes(d, "small")).not.toContain("overloaded");
  });
});

describe("a loop", () => {
  /** Every one of `size` components takes part: a chain with a way back that lets `back` of it through again. */
  const ring = (size: number, back: number) => {
    const ids = Array.from({ length: size - 1 }, (_, i) => `c${i}`);
    return plan(
      "p3-w2",
      [browser(10), ...ids.map((id): N => [id, id === "c0" ? "aws.sqs" : "service.node", fast])],
      [
        ["app", "c0", "async"],
        ...ids.slice(1).map((id, i): E => [ids[i], id, "async"]),
        [ids.at(-1)!, "c0", "async", { share: back }],
      ],
    );
  };
  it.each([0.5, 0.99, 0.9999])("that lets %d back is worked out", (back) => {
    const d = ring(100, back);
    const { counted } = trafficOf(d, play);
    expect(counted.converged).toBe(true);
    expect(counted.nodes.c50.offered / (10 / (1 - back))).toBeCloseTo(1, 5);
    // A pass for each round it stands for would be thousands.
    expect(counted.iterations).toBeLessThan(20);
  });
  it("that lets everything back never settles, and is given up on soon", () => {
    const { counted } = trafficOf(ring(100, 1), play);
    expect(counted.converged).toBe(false);
    expect(counted.iterations).toBeLessThan(60);
  });
});

describe("what isn't counted", () => {
  const breaker = { deadlineMs: 200, breaker: {}, fallback: { latencyMs: 5 } };
  /** A function that calls a store through a breaker, and a queue behind the function. */
  const guarded = (latencyMs: number, ratePerSec = 40) =>
    plan(
      "p3-w2",
      [
        browser(ratePerSec),
        ["fn", "aws.lambda", fast],
        ["api", "aws.lambda", { ...fast, latencyMs }],
        ["log", "aws.sqs"],
        ["other", "aws.dynamodb"],
      ],
      [
        ["app", "fn"],
        ["fn", "api", "sync", { caller: breaker }],
        ["fn", "log", "async"],
        ["app", "other"],
      ],
    );

  it("is a breaker that would open, and the rows it changes say so without being opened", () => {
    const slow = guarded(500);
    // Playback sends 0.9/s once it's open.
    expect(rate(slow, "api")).toBeCloseTo(40, 6);
    expect(notes(slow, "api")).toContain("breaker");
    expect(notes(slow, "fn")).toContain("breaker");
    expect(WARNINGS.has("breaker")).toBe(true);
    // The fallback answers either way, so what the function sends on is right, and so is a store beside it.
    expect(notes(slow, "log")).not.toContain("breaker");
    expect(notes(slow, "other")).not.toContain("breaker");
  });
  it("but not when the breaker stays closed, or sees too few calls to open", () => {
    for (const id of ["fn", "api"]) {
      expect(notes(guarded(50), id)).not.toContain("breaker");
      expect(notes(guarded(500, 0.1), id)).not.toContain("breaker");
    }
  });
  it("is a breaker that sees only failures, because another call's end the run before it's answered", () => {
    const d = (others: number) =>
      plan(
        "p3-w2",
        [
          browser(40),
          ["fn", "service.node", fast],
          ["slow", "aws.lambda", { ...fast, latencyMs: 400, failureRate: 0.2 }],
          ["db", "aws.dynamodb", { latencyMs: 10, api: { errorRate: others } }],
        ],
        [["app", "fn"], ["fn", "slow", "sync", { caller: { breaker: { failurePercent: 80 } } }], ["fn", "db"]], // prettier-ignore
      );
    expect(notes(d(1), "slow")).toContain("breaker");
    expect(notes(d(0), "slow")).not.toContain("breaker");
  });

  it.each([
    // Playback sends 1.5/s and 2.1/s of the 40/s once it's open: 37% and 39% of the answers are too slow.
    [{ latencyMs: 190 }, { slowCallMs: 200, slowPercent: 25 }, true],
    [{ latencyMs: 180, jitter: 0.5 }, { slowCallMs: 200, slowPercent: 30 }, true],
    [{ latencyMs: 190 }, { slowCallMs: 200, slowPercent: 90 }, false],
    [{ latencyMs: 160 }, { slowCallMs: 200, slowPercent: 25 }, false],
    [{ latencyMs: 190, jitter: 0 }, { slowCallMs: 200, slowPercent: 25 }, false],
    // Late answers are failures too.
    [{ latencyMs: 190 }, { failurePercent: 25 }, true],
    [{ latencyMs: 190 }, { failurePercent: 90 }, false],
  ])("is a breaker that some answers are too slow for: %j, %j", (api, policy, opens) => {
    const { jitter = 0.2, latencyMs } = api as { jitter?: number; latencyMs: number };
    const breaker = { minimumCalls: 10, windowMs: 10_000, ...policy };
    const d = plan(
      "p4-w2",
      [browser(40), ["fn", "aws.lambda", fast], ["api", "aws.lambda", { ...fast, latencyMs, jitter }]],
      [["app", "fn"], ["fn", "api", "sync", { caller: { breaker, ...("failurePercent" in policy ? { deadlineMs: 200 } : {}) } }]], // prettier-ignore
    );
    for (const id of ["fn", "api"]) expect(notes(d, id).includes("breaker")).toBe(opens);
  });

  it.each([
    // Playback answers in whole steps of 10 ms, and one step later where no limit of its own lets a request in.
    ["service.node", 190, 200, true],
    ["service.node", 190, 201, false],
    ["aws.lambda", 190, 200, false],
    ["aws.lambda", 191, 200, true],
  ])(
    "is a breaker that %s's answers in %i ms are too slow for at %i ms: %s",
    (stencil, latencyMs, slowCallMs, opens) => {
      const breaker = { slowCallMs, slowPercent: 10, minimumCalls: 10 };
      const d = plan(
        "p4-w2",
        [browser(40), ["fn", "aws.lambda", fast], ["api", stencil, { ...fast, latencyMs }]],
        [
          ["app", "fn"],
          ["fn", "api", "sync", { caller: { breaker } }],
        ],
      );
      expect(notes(d, "fn").includes("breaker")).toBe(opens);
    },
  );

  it("is a breaker whose slow answers come before another call fails, and not after", () => {
    const d = (latencyMs: number) =>
      plan(
        "p4-w2",
        [
          browser(40),
          ["fn", "aws.lambda", fast],
          ["store", "aws.s3", { latencyMs: 20 }],
          ["bad", "aws.dynamodb", { latencyMs, api: { errorRate: 1 } }],
        ],
        [
          ["app", "fn"],
          ["fn", "store", "sync", { caller: { breaker: { slowCallMs: 20, slowPercent: 10, minimumCalls: 10 } } }],
          ["fn", "bad"],
        ],
      );
    expect(notes(d(200), "store")).toContain("breaker");
    expect(notes(d(1), "store")).not.toContain("breaker");
  });

  it("is a full reader, for its own group and the messages it passes on, and no one else", () => {
    const d = (filter?: string[]) =>
      plan(
        "p4-w2",
        [
          browser(40, { messageType: "order" }),
          ["topic", "generic.topic"],
          ["slow", "service.node", { ...fast, latencyMs: 500, concurrency: 1, emits: "done" }],
          ["other", "aws.lambda", fast],
          ["after", "aws.dynamodb"],
          ["beside", "aws.dynamodb"],
        ],
        [
          ["app", "topic", "async"],
          ["topic", "slow", "async", { filter: ["order"] }],
          ["topic", "other", "async", filter ? { filter } : {}],
          ["slow", "after", "async"],
          ["slow", "topic", "async"],
          ["other", "beside", "async"],
        ],
      );
    const apart = d(["order"]);
    expect(notes(apart, "topic")).toContain("readersBehind");
    expect(notes(apart, "after")).toContain("behind");
    expect(notes(apart, "other")).toEqual([]);
    expect(notes(apart, "beside")).toEqual([]);
    // It also gets what the full reader sends back.
    expect(notes(d(), "other")).toContain("behind");
    expect(notes(d(), "beside")).toContain("behind");
  });

  it("is a run that waits for the slowest of several calls that vary", () => {
    const d = (jitter: number, calls: number) => {
      const ids = Array.from({ length: calls }, (_, i) => `db${i}`);
      return plan(
        "p4-w2",
        [
          browser(20),
          ["fn", "aws.lambda", { ...fast, costInputs: { memoryMB: 512 } }],
          ...ids.map((id): N => [id, "aws.dynamodb", { latencyMs: 200, jitter }]),
        ],
        [["app", "fn"], ...ids.map((id): E => ["fn", id])],
      );
    };
    expect(notes(d(0.5, 3), "fn")).toContain("time");
    expect(notes(d(0.5, 1), "fn")).not.toContain("time");
    expect(notes(d(0, 3), "fn")).not.toContain("time");
  });

  it("is work that varies around the least time that's billed", () => {
    const d = (jitter: number, latencyMs = 100) =>
      plan(
        "p4-w2",
        [browser(20), ["fn", "azure.functions", { ...fast, latencyMs, jitter, costInputs: { memoryMB: 512 } }]],
        [["app", "fn"]],
      );
    expect(notes(d(0.5), "fn")).toContain("time");
    expect(notes(d(0), "fn")).not.toContain("time");
    expect(notes(d(0.5, 400), "fn")).not.toContain("time");
  });

  // One setting each from ./counted.ts that the numbers don't follow, and the note where it matters.
  const call = (props: Record<string, unknown>, more: { rate?: number; caller?: object; planning?: object } = {}) =>
    plan(
      "p3-w2",
      [browser(more.rate ?? 40), ["fn", "aws.lambda", { ...fast, ...props }], ["next", "aws.sqs"]],
      [["app", "fn", "sync", more.caller ? { caller: more.caller } : {}], ["fn", "next", "async"]], // prettier-ignore
      more.planning as Record<string, unknown>,
    );
  const quota = (amount: number, more = {}) => ({
    quotas: [{ id: "q", unit: "requests", amount, windowMs: 1000, algorithm: "token-bucket", ...more }],
  });
  const store = (stencil: string, props: Record<string, unknown>, ratePerSec = 40) =>
    plan("p4-w2", [browser(ratePerSec), ["fn", stencil, props]], [["app", "fn"]]);

  it.each<[string, (room: "none" | "plenty") => DiagramFile, CostNote]>([
    ["a quota", (r) => call({ api: quota(r === "none" ? 10 : 1000) }), "overloaded"],
    [
      "a quota shared with others",
      (r) => {
        const shared = {
          unit: "requests",
          amount: r === "none" ? 10 : 1000,
          windowMs: 1000,
          algorithm: "token-bucket",
        };
        return call(
          { api: { quotas: [{ id: "q", ...shared, sharedGroup: "team" }] } },
          { planning: { sharedQuotas: [{ id: "team", ...shared }] } },
        );
      },
      "overloaded",
    ],
    ["requests at a time", (r) => call({ latencyMs: 500, api: { maxInFlight: r === "none" ? 5 : 900 } }), "overloaded"],
    [
      "an endpoint's limit",
      (r) => {
        const endpoints = [{ id: "e", method: "GET", path: "/", behaviour: quota(r === "none" ? 10 : 1000) }];
        const d = call({ endpoints });
        d.edges[0].props = { ...d.edges[0].props, endpointId: "e" };
        return d;
      },
      "overloaded",
    ],
    [
      "Stripe's quota for an endpoint, which two with the same method and path share",
      (r) => {
        const endpoint = (id: string, path: string) => ({ id, method: "POST", path });
        const endpoints = [endpoint("a", "/a"), endpoint("b", r === "none" ? "/a" : "/b")];
        const twice = { caller: retry(3, ["throttled"]) };
        return plan(
          "p4-w2",
          [
            browser(20),
            ["web", "client.browser", { ratePerSec: 20 }],
            ["fn", "aws.lambda", fast],
            ["fn2", "aws.lambda", fast],
            ["api", "stripe", { latencyMs: 50, endpoints }],
          ],
          [
            ["app", "fn"],
            ["web", "fn2"],
            ["fn", "api", "sync", { endpointId: "a", ...twice }],
            ["fn2", "api", "sync", { endpointId: "b", ...twice }],
          ],
        );
      },
      "behind",
    ],
    ["concurrency", (r) => call({ latencyMs: 500, maxConcurrency: r === "none" ? 5 : 900 }), "overloaded"],
    ["a gateway's quota", (r) => store("aws.api-gateway", { api: quota(r === "none" ? 10 : 1000) }), "overloaded"],
    ["a database's quota", (r) => store("aws.dynamodb", { api: quota(r === "none" ? 10 : 1000) }), "overloaded"],
    ["close to a limit", (r) => call({ latencyMs: 100, api: { maxInFlight: r === "none" ? 5 : 900 } }), "busy"],
    [
      "a timeout that some calls miss",
      (r) => {
        const d = plan(
          "p3-w2",
          [
            browser(20),
            ["fn", "aws.lambda", fast],
            ["mid", "aws.lambda", fast],
            ["db", "aws.dynamodb", { latencyMs: 500 }],
          ],
          [
            ["app", "fn"],
            ["fn", "mid", "sync", { caller: { deadlineMs: r === "none" ? 200 : 5000, ...retry() } }],
            ["mid", "db", "sync", { share: 0.5 }],
          ],
        );
        return d;
      },
      "timeout",
    ],
    [
      "work that varies around a timeout",
      (r) => {
        const d = plan(
          "p3-w2",
          [
            browser(20),
            ["fn", "aws.lambda", fast],
            ["mid", "aws.lambda", { ...fast, latencyMs: 180, jitter: r === "none" ? 0.4 : 0 }],
          ],
          [
            ["app", "fn"],
            ["fn", "mid", "sync", { caller: { deadlineMs: 210 } }],
          ],
        );
        return d;
      },
      "timeout",
    ],
    [
      "two calls that both retry",
      (r) =>
        plan(
          "p3-w2",
          [
            browser(20),
            ["fn", "aws.lambda", fast],
            ["db", "aws.dynamodb", { api: { errorRate: 0.5 } }],
            ["s3", "aws.s3", { api: { errorRate: r === "none" ? 0.5 : 0 } }],
          ],
          [
            ["app", "fn"],
            ["fn", "db", "sync", { caller: retry() }],
            ["fn", "s3", "sync", { caller: retry() }],
          ],
        ),
      "siblings",
    ],
    [
      "runs that skip a call",
      (r) => {
        const d = plan(
          "p3-w2",
          [
            browser(20),
            ["fn", "aws.lambda", { ...fast, costInputs: { memoryMB: 512 } }],
            ["db", "aws.dynamodb", { latencyMs: 500 }],
          ],
          [
            ["app", "fn"],
            ["fn", "db", "sync", r === "none" ? { share: 0.5 } : {}],
          ],
        );
        return d;
      },
      "time",
    ],
  ])("is %s: the row says so when it matters, and only then", (_, diagram, note) => {
    expect(notes(diagram("none"), "fn")).toContain(note);
    expect(notes(diagram("plenty"), "fn").filter((n) => n !== "waits")).toEqual([]);
  });

  it("is what a full component would turn away from the ones after it", () => {
    const d = call({ api: quota(10) });
    expect(notes(d, "next")).toContain("behind");
    // A queue takes whatever comes, whether or not anything reads it.
    expect(notes(d, "next")).not.toContain("overloaded");
    expect(notes(call({ api: quota(1000) }), "next")).toEqual(["sizeAssumed"]);
  });

  it("is a stream's parts, when they're too few for its readers", () => {
    const d = (partitions: number) =>
      plan(
        "p3-w1",
        [
          browser(40),
          ["s", "kafka.topic", { partitions }],
          ["fn", "aws.lambda", { ...fast, latencyMs: 200, concurrency: 1, replicas: 20 }],
        ],
        [["app", "s", "async"], ["s", "fn", "async"]], // prettier-ignore
      );
    expect(notes(d(2), "fn")).toContain("overloaded");
    expect(notes(d(20), "fn")).toEqual([]);
  });

  it("is a connection pool that's too small for the calls", () => {
    const d = (poolConnections: number) =>
      plan(
        "p3-w2",
        [browser(40), ["fn", "aws.lambda", fast], ["db", "aws.dynamodb", { latencyMs: 500 }]],
        [["app", "fn"], ["fn", "db", "sync", { caller: { poolConnections } }]], // prettier-ignore
      );
    // Show capacity takes the store to answer at once, so "overloaded" isn't for this row to say.
    expect(notes(d(2), "fn")).toEqual(["behind"]);
    expect(WARNINGS.has("behind")).toBe(true);
    expect(notes(d(200), "fn")).toEqual([]);
  });

  it("is a simulation that takes capacity away", () => {
    const d = plan(
      "p3-w2",
      [browser(40), ["s", "service.node", { ...fast, latencyMs: 500, concurrency: 15 }], ["next", "aws.dynamodb"]],
      [["app", "s"], ["s", "next", "async"]], // prettier-ignore
    );
    expect(notes(d, "next")).toEqual([]);
    expect(notes(d, "next", { ...play, multipliers: { capacity: 0.5 } })).toContain("behind");
  });

  it("is an outage or a pause that a simulation starts with", () => {
    const sim: Simulation = { ...play, setup: { status: { fn: "down" } } };
    expect(notes(call({}), "fn", sim)).toContain("down");
    expect(notes(call({}), "next", sim)).not.toContain("down");
    expect(WARNINGS.has("down")).toBe(true);
  });

  it("is what happens during a simulation, which the panel says once", () => {
    const timeline = [{ id: "t", atMs: 1000, action: { type: "set-status", node: "fn", status: "down" } }];
    expect(costReport(call({}), play).events).toBe(false);
    expect(costReport(call({}), { ...play, timeline } as unknown as Simulation).events).toBe(true);
  });
});

describe("work that an idempotent component skips", () => {
  const pay: N = ["pay", "service.node", { ...fast, idempotent: true }];
  const fn: N = ["fn", "aws.lambda", fast];
  const told = (d: DiagramFile, id = "fn") => notes(d, id).includes("skips");
  /** A worker that reads a queue, pays, and sends a mail. */
  const worker = (own: number, mail: number, more: Record<string, unknown> = {}) =>
    plan(
      "p4-w6",
      [
        browser(10),
        ["q", "aws.sqs", { maxDeliveryCount: 3, redeliveryMs: 200, ...more }],
        ["w", "service.node", { ...fast, failureRate: own }],
        pay,
        fn,
        ["mail", "service.node", { ...fast, failureRate: mail }],
      ],
      [
        ["app", "q", "async"],
        ["q", "w", "async"],
        ["w", "pay"],
        ["w", "mail"],
        ["pay", "fn"],
      ],
    );
  const skipped = (d: DiagramFile) => {
    const engine = createEngine({ scale: 1, seed: 3, maxParticles: 0 });
    engine.load(d);
    engine.setTraffic(true);
    engine.step(30_000);
    return engine.snapshot().nodes.pay.skipped ?? 0;
  };

  it("is said behind it when a broker delivers again what had called it, as playback does", () => {
    const d = worker(0, 0.3);
    expect(skipped(d)).toBeGreaterThan(10);
    expect(told(d)).toBe(true);
    expect(told(d, "mail")).toBe(false);
  });

  it("isn't when the worker fails before it calls anything, or nothing fails", () => {
    const quiet = [worker(0.3, 0), worker(0, 0)];
    expect(quiet.map((d) => [skipped(d), told(d)])).toEqual(quiet.map(() => [0, false]));
  });

  it("is when a caller tries again after a timeout, not for a failure somewhere else", () => {
    const calls = (caller: Record<string, unknown>, bad = 0) =>
      plan(
        "p4-w6",
        [
          browser(10),
          ["api", "service.node", fast],
          ["pay", "service.node", { ...fast, latencyMs: 200, idempotent: true }],
          fn,
          ["bad", "service.node", { ...fast, failureRate: bad }],
        ],
        [
          ["app", "api"],
          ["api", "pay", "sync", { caller }],
          ["pay", "fn"],
          ["app", "bad"],
        ],
      );
    const late = calls({ deadlineMs: 205, ...retry(2, ["timeout"]) });
    expect(skipped(late)).toBeGreaterThan(10);
    expect(told(late)).toBe(true);
    for (const d of [calls({ deadlineMs: 205 }), calls(retry(2)), calls({}, 0.5)]) {
      expect([skipped(d), told(d)]).toEqual([0, false]);
    }
  });
});
