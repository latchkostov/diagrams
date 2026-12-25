import { describe, expect, it } from "vitest";
import {
  imported,
  lines,
  node,
  notes,
  otlp,
  ownMs,
  zipkin,
  type TestSpan,
  type Values,
} from "../../test/traceFixtures";
import type { DiagramFile } from "../../model/types";
import { createEngine } from "../../sim/engine";
import { formatImportMessage } from "../ui/importMessages";
import { measuredLine } from "../ui/measuredLine";
import { percentile, stretchesOf } from "./measure";

// The numbers a drawing gets from traces (docs/research/trace-import.md § Measured numbers), and what Live makes of them:
// errors count once, where they began; rates come from the time covered; and what kept up in the traces keeps up here.

/** `count` traces, one every `every` milliseconds. */
const many = (count: number, every: number, one: (i: number, at: number) => TestSpan[]) =>
  otlp(Array.from({ length: count }, (_, i) => one(i, i * every).map((s) => ({ ...s, trace: `t${i}` }))).flat());

function play(diagram: DiagramFile, seconds: number, traffic = 1) {
  const e = createEngine({ seed: 1 });
  const rate = (n: DiagramFile["nodes"][number]) => Number(n.props?.ratePerSec) * traffic;
  e.load({
    ...diagram,
    nodes: diagram.nodes.map((n) => (n.props?.ratePerSec ? { ...n, props: { ...n.props, ratePerSec: rate(n) } } : n)),
  });
  e.setTraffic(true);
  for (let i = 0; i < seconds * 20; i++) e.step(50);
  return e.snapshot().nodes;
}

describe("errors", () => {
  /** 10% of web's requests fail, because the call they make does. */
  const failing = (values: Values, service?: { name: string; kind: "server" | "client" }) =>
    many(100, 200, (i, at): TestSpan[] => {
      const error = i % 10 === 0;
      return [
        { service: "web", id: "a", at: [at, at + 50], error },
        { service: "web", id: "b", parent: "a", kind: "client", at: [at + 10, at + 30], error, values },
        ...(service
          ? [
              {
                service: service.name,
                id: "c",
                parent: "b",
                kind: service.kind,
                at: [at + 12, at + 28],
                error,
              } as TestSpan,
            ]
          : []),
      ];
    });
  const rates = (d: DiagramFile) =>
    d.nodes
      .map((n) => [n.stencil, n.props?.failureRate ?? (n.props?.api as { errorRate?: number } | undefined)?.errorRate])
      .filter(([, rate]) => rate !== undefined);

  it.each<[string, Values, { name: string; kind: "server" | "client" } | undefined, string]>([
    ["a database by its host", { "server.address": "orders.abc.rds.amazonaws.com" }, undefined, "generic.service"],
    ["a bucket by its host", { "server.address": "mybucket.s3.amazonaws.com" }, undefined, "generic.service"],
    ["a database by its peer", { "peer.service": "postgres" }, undefined, "generic.service"],
    ["a database traced as a service", {}, { name: "redis", kind: "client" }, "generic.service"],
    ["an AWS store", { "rpc.system": "aws-api", "rpc.service": "S3" }, undefined, "generic.service"],
    ["an AWS API", { "rpc.system": "aws-api", "rpc.service": "SES" }, undefined, "aws.ses"],
    ["another AWS API", { "rpc.system": "aws-api", "rpc.service": "Comprehend" }, undefined, "generic.external-api"],
    ["AWS Lambda", { "rpc.system": "aws-api", "rpc.service": "Lambda" }, undefined, "aws.lambda"],
    ["an outside host", { "server.address": "api.stripe.com" }, undefined, "stripe"],
    ["a service without spans", { "peer.service": "legacy-stock" }, undefined, "generic.external-api"],
    ["a service", {}, { name: "stock", kind: "server" }, "generic.service"],
  ])("%s: counted on one of the two, and Live fails as often", (_, values, service, stencil) => {
    const { diagram } = imported(failing(values, service));
    expect(rates(diagram)).toEqual([[stencil, 0.1]]);
    const live = play(diagram, 200).web;
    expect(live.failed / live.processed).toBeGreaterThan(0.05);
    expect(live.failed / live.processed).toBeLessThan(0.17);
  });

  it("what's called too seldom to have an error rate leaves its errors with the caller", () => {
    const { diagram } = imported(
      many(200, 200, (i, at) => [
        { service: "web", id: "a", at: [at, at + 50], error: i < 10 },
        ...(i < 20
          ? [
              {
                service: "web",
                id: "b",
                parent: "a",
                kind: "client",
                at: [at + 5, at + 25],
                error: i < 10,
              } as TestSpan,
              { service: "stock", id: "c", parent: "b", at: [at + 10, at + 20], error: i < 10 } as TestSpan,
            ]
          : []),
      ]),
    );
    expect(node(diagram, "stock")?.props?.failureRate).toBeUndefined();
    expect(node(diagram, "web")?.props?.failureRate).toBe(0.05);
  });

  it("an error passed through several services counts at the last one that can fail", () => {
    const { diagram } = imported(
      many(100, 200, (i, at) => {
        const error = i < 10;
        return [
          { service: "web", id: "a", at: [at, at + 50], error },
          { service: "stock", id: "b", parent: "a", at: [at + 5, at + 45], error },
          {
            service: "stock",
            id: "c",
            parent: "b",
            kind: "client",
            at: [at + 9, at + 20],
            error,
            values: { "db.system": "mysql" },
          },
        ];
      }),
    );
    expect(node(diagram, "stock")?.props?.failureRate).toBe(0.1);
    expect(node(diagram, "web")?.props?.failureRate).toBeUndefined();
  });

  it("a retry that went well doesn't hide the caller's own error", () => {
    const { diagram } = imported(
      many(100, 200, (i, at) => [
        { service: "web", id: "a", at: [at, at + 90], error: i % 5 === 0 },
        { service: "web", id: "b", parent: "a", kind: "client", at: [at + 5, at + 25], error: true },
        { service: "stock", id: "c", parent: "b", at: [at + 10, at + 20], error: true },
        { service: "web", id: "d", parent: "a", kind: "client", at: [at + 30, at + 50] },
        { service: "stock", id: "e", parent: "d", at: [at + 35, at + 45] },
      ]),
    );
    expect(node(diagram, "stock")?.props?.failureRate).toBe(0.5);
    expect(node(diagram, "web")?.props?.failureRate).toBe(0.2);
  });

  it("a service that calls itself is one request: its time, errors and calls count once", () => {
    const { diagram, report } = imported(
      many(60, 1000, (i, at) => [
        { service: "web", id: "a", at: [at, at + 100], error: i < 6 },
        { service: "web", id: "b", parent: "a", kind: "client", at: [at + 20, at + 80], error: i < 6 },
        { service: "web", id: "c", parent: "b", at: [at + 25, at + 75], error: i < 6 },
        {
          service: "web",
          id: "d",
          parent: "c",
          kind: "client",
          at: [at + 30, at + 60],
          values: { "peer.service": "stock" },
        },
      ]),
    );
    expect(node(diagram, "web")?.props).toMatchObject({ failureRate: 0.1, latencyMs: 70 });
    expect(diagram.edges.find((e) => e.to === "stock")?.props?.share).toBeUndefined();
    expect(report.notDrawn.map((r) => formatImportMessage(r.reason))).toContain("called itself 60 times");
  });

  it("Zipkin: a service that calls itself, both halves under one id", () => {
    const { diagram, report } = imported(
      zipkin([
        { service: "web", id: "a", kind: "SERVER", at: [0, 100] },
        { service: "web", id: "b", parent: "a", kind: "CLIENT", at: [20, 80] },
        { service: "web", id: "b", parent: "a", kind: "SERVER", at: [25, 75] },
        { service: "web", id: "c", parent: "b", kind: "CLIENT", remote: "stock", at: [30, 60] },
      ]),
    );
    expect(lines(diagram)).toEqual(["users -> web", "web -> stock"]);
    expect(report.notDrawn.map((r) => formatImportMessage(r.reason))).toContain("called itself 1 time");
  });

  it("Brave: a listener that fails under a poll that went well, and a call made before the listener starts", () => {
    const tags = { "kafka.topic": "placed" };
    const text = JSON.stringify(
      Array.from({ length: 60 }, (_, i) => {
        const [spans] = JSON.parse(
          zipkin([
            { service: "mailer", id: "c", kind: "CONSUMER", remote: "kafka", at: [i * 1000, i * 1000 + 10], tags },
            {
              service: "mailer",
              id: "q",
              parent: "c",
              kind: "CLIENT",
              remote: "mysql",
              at: [i * 1000 + 5, i * 1000 + 90],
            },
            {
              service: "mailer",
              id: "l",
              parent: "c",
              at: [i * 1000 + 100, i * 1000 + 140],
              ...(i < 6 ? { tags: { error: "failed" } } : {}),
            },
          ]),
        );
        return spans.map((s: object) => ({ ...s, traceId: `a${i.toString(16).padStart(3, "0")}` }));
      }),
    );
    const { diagram } = imported(text);
    // 10 ms taking it, 5 of them waiting for the database, and 40 ms of work. The time between is nobody's.
    expect(node(diagram, "mailer")?.props).toMatchObject({ failureRate: 0.1, latencyMs: 45 });
  });

  it("a very small share isn't “0%”", () => {
    expect(measuredLine({ calls: 9000, errorRate: 0.0002 })).toContain("<0.1% errors");
    expect(measuredLine({ calls: 9000, errorRate: 0.013 })).toContain("1.3% errors");
    expect(measuredLine({ calls: 9000, errorRate: 0 })).not.toContain("errors");
  });
});

describe("rates", () => {
  it("two exports hours apart: the time they cover, not the time between, and the report says so", () => {
    const minute = (from: number) =>
      Array.from({ length: 300 }, (_, i): TestSpan => {
        const at = from + i * 200;
        return { service: "web", trace: `t${from}${i}`, id: "a", at: [at, at + 10] };
      });
    const { diagram, report } = imported(otlp([...minute(0), ...minute(7_200_000)]));
    expect(node(diagram, "users")?.props?.ratePerSec).toBeCloseTo(5, 1);
    expect(notes(report)).toContain(
      "The requests come from 2 separate stretches of time. The rates are for the time they cover, without the gaps between them",
    );
    expect(notes(report)[0]).toMatch(/in 2 minutes$/);
    const once = imported(otlp(minute(0))).report;
    expect(notes(once).join()).not.toMatch(/stretch/);
  });

  it("slow, regular and bursty traffic has no gaps, and a stray clock is no stretch", () => {
    const every = (n: number, ms: number) => Array.from({ length: n }, (_, i) => i * ms);
    expect(stretchesOf(every(60, 600_000))).toMatchObject({ count: 1, windowMs: 36_000_000 });
    // Twenty at once every five minutes, as a schedule sends them.
    const bursts = every(10, 300_000).flatMap((at) => every(20, 50).map((ms) => at + ms));
    expect(stretchesOf(bursts).count).toBe(1);
    expect(stretchesOf(bursts).windowMs).toBeGreaterThan(2_600_000);
    expect(stretchesOf([...every(100, 1000), 90_000_000]).windowMs).toBe(100_000);
    expect(stretchesOf([])).toMatchObject({ count: 1, windowMs: 0 });
  });

  it("rare requests to slow services: “Imported traffic” is no faster than they can take", () => {
    const { diagram } = imported(
      many(60, 20_000, (_, at) => [
        { service: "web", id: "a", at: [at, at + 5_010] },
        { service: "web", id: "b", parent: "a", kind: "client", at: [at + 5, at + 5_005] },
        { service: "report", id: "c", parent: "b", at: [at + 5, at + 5_005] },
      ]),
    );
    const times = diagram.simulations![0].multipliers!.traffic!;
    expect(times).toBeGreaterThan(2);
    expect(times).toBeLessThanOrEqual(8);
    const live = play(diagram, 600, times);
    expect(live.report.processed).toBeGreaterThan(100);
    expect([live.web.backlog, live.report.backlog]).toEqual([0, 0]);
  });

  it("one probability per trace: a call in every request is in every request", () => {
    const { diagram } = imported(
      many(100, 200, (_, at) => [
        { service: "web", id: "a", at: [at, at + 50], state: "ot=th:c" },
        { service: "stock", id: "b", parent: "a", at: [at + 10, at + 20], state: "ot=th:8" },
      ]),
    );
    expect(node(diagram, "users")?.props?.ratePerSec).toBe(20);
    expect(diagram.edges.find((e) => e.to === "stock")).not.toHaveProperty("props.share");
  });

  it("the p95 counts each request as often as it stands for", () => {
    const times = [
      ...Array.from({ length: 50 }, (): [number, number] => [10, 10]),
      ...Array.from({ length: 10 }, (): [number, number] => [500, 1]),
    ];
    expect(percentile(times, 0.95)).toBe(10);
    expect(percentile(times, 0.99)).toBe(500);
    expect(
      percentile(
        Array.from({ length: 100 }, (_, i): [number, number] => [i + 1, 1]),
        0.95,
      ),
    ).toBe(95);
  });

  it("messages read by two consumer groups enter once", () => {
    const { diagram, report } = imported(
      many(30, 1000, (_, at) =>
        ["mailer", "audit"].map((service) => ({
          service,
          id: service,
          kind: "consumer",
          at: [at, at + 10],
          values: {
            "messaging.system": "kafka",
            "messaging.destination.name": "placed",
            "messaging.consumer.group.name": service,
          },
        })),
      ),
    );
    expect(notes(report)[1]).toMatch(/^The numbers are thin: 30 requests/);
    expect(node(diagram, "untraced-callers")?.props?.ratePerSec).toBe(2);
  });

  it("impossible times and probabilities are left out", () => {
    const span = (over: object) => ({
      traceID: "aa",
      operationName: "work",
      processID: "p",
      startTime: 1_790_000_000_000_000,
      duration: 1000,
      tags: [{ key: "sampler.type", value: "probabilistic" }],
      ...over,
    });
    const text = JSON.stringify({
      data: [
        {
          traceID: "aa",
          processes: { p: { serviceName: "web" } },
          spans: [
            span({ spanID: "1" }),
            span({ spanID: "2", startTime: "HUGE" }),
            span({ spanID: "3", duration: "HUGE" }),
          ],
        },
      ],
    }).replaceAll('"HUGE"', "1e309");
    const { diagram, report } = imported(text);
    expect(JSON.stringify([diagram, notes(report)])).not.toMatch(/NaN|Infinity/);
    expect(report.unread.map((r) => formatImportMessage(r.name))).toEqual(["2 spans"]);
    const tiny = many(60, 1000, (_, at) => [
      { service: "web", id: "a", at: [at, at + 10], values: { "sampling.probability": "1e-310" } },
    ]);
    expect(node(imported(tiny).diagram, "users")?.props?.ratePerSec).toBe(1);
  });
});

describe("calls inside calls", () => {
  it("a wrapper that names nothing isn't the call: the calls in it are", () => {
    const spans = (answered: boolean): TestSpan[] => [
      { service: "web", id: "a", at: [0, 100] },
      { service: "web", id: "w", parent: "a", kind: "client", at: [10, 90] },
      { service: "web", id: "c", parent: "w", kind: "client", at: [20, 30], values: { "db.system": "redis" } },
      { service: "web", id: "i", parent: "w", kind: "internal", at: [35, 75] },
      { service: "web", id: "d", parent: "i", kind: "client", at: [40, 70], values: { "db.system": "postgresql" } },
      ...(answered ? [{ service: "stock", id: "s", parent: "c", at: [22, 28] } as TestSpan] : []),
    ];
    const plain = imported(otlp(spans(false)));
    expect(plain.diagram.nodes.map((n) => n.stencil)).toEqual(expect.arrayContaining(["redis.cache", "postgres"]));
    expect(ownMs(plain.diagram, "web")).toBe(60);
    expect(plain.report.notDrawn).toEqual([]);
    expect(imported(otlp(spans(true))).diagram.nodes.map((n) => n.stencil)).toContain("postgres");
  });

  it("a wrapper that was answered, or names what it called, is the call", () => {
    const { diagram } = imported(
      otlp([
        { service: "web", id: "a", at: [0, 100] },
        { service: "web", id: "w", parent: "a", kind: "client", at: [10, 40] },
        { service: "web", id: "x", parent: "w", kind: "client", at: [12, 14], values: { "server.address": "stock" } },
        { service: "stock", id: "s", parent: "w", at: [15, 35] },
        {
          service: "web",
          id: "e",
          parent: "a",
          kind: "client",
          at: [50, 90],
          values: { "db.system": "elasticsearch" },
        },
        {
          service: "web",
          id: "h",
          parent: "e",
          kind: "client",
          at: [55, 85],
          values: { "server.address": "search.example.com" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual(["users -> web", "web -> elasticsearch", "web -> stock"]);
  });
});

describe("gateways", () => {
  const gateway = (share: number, failed = 0) =>
    imported(
      many(100, 200, (i, at) => [
        { service: "api-gateway", id: "a", at: [at, at + 50], error: i < failed },
        ...(i < share * 100 ? [{ service: "orders", id: "b", parent: "a", at: [at + 10, at + 40] } as TestSpan] : []),
      ]),
    );

  it("is drawn as one only when it passes every request on, since that's what a gateway does in Live", () => {
    expect(node(gateway(1).diagram, "api-gateway")?.stencil).toBe("aws.api-gateway");
    const half = gateway(0.5);
    expect(node(half.diagram, "api-gateway")?.stencil).toBe("generic.service");
    expect(half.report.guesses[0].alternatives).toContain("aws.api-gateway");
    const live = play(half.diagram, 120);
    expect(live.orders.processed / live["api-gateway"].processed).toBeGreaterThan(0.4);
    expect(live.orders.processed / live["api-gateway"].processed).toBeLessThan(0.6);
  });

  it("one with errors of its own stays a service, which can have them", () => {
    expect(node(gateway(1, 10).diagram, "api-gateway")).toMatchObject({
      stencil: "generic.service",
      props: { failureRate: 0.1 },
    });
  });
});
