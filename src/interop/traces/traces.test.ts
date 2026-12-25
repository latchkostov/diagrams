import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { shopTraces } from "../../lab/shopTraces";
import type { DiagramFile } from "../../model/types";
import { createEngine } from "../../sim/engine";
import { importFiles, importText } from "../formats";
import type { ImportReport } from "../infra/graph";
import { validateDiagram } from "../native";
import { sniffInfra } from "../sniff";
import { formatImportMessage } from "../ui/importMessages";
import { importTraces } from "./import";
import { covered, measure } from "./measure";
import { operationOf, safeHost, safeName } from "./names";
import { readSpans, tracestateProbability } from "./spans";

// Exported traces → a diagram with measured numbers (docs/research/trace-import.md): each format's shape, own time,
// who called whom, brokers, sampling, thin files, what must never come through, and hostile or odd input.

const fixture = (name: string) => readFileSync(`tests/fixtures/imports/traces/${name}`, "utf8");

function imported(text: string, name = "traces.json"): { diagram: DiagramFile; report: ImportReport } {
  const outcome = importTraces([{ name, text }]);
  if (outcome.ok !== true) throw new Error(outcome.ok === false ? outcome.error : "unexpected outcome");
  return { diagram: outcome.diagram, report: outcome.report! };
}
const notes = (r: ImportReport) => r.notes.map(formatImportMessage);
const node = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id);
/** `from → to`, with the label. */
const lines = (d: DiagramFile) =>
  d.edges.map((e) => `${e.from} ${e.kind === "async" ? "~>" : "->"} ${e.to}${e.label ? ` [${e.label}]` : ""}`).sort();

type Values = Record<string, string | number | boolean>;
interface TestSpan {
  service: string;
  id: string;
  parent?: string;
  trace?: string;
  kind?: "internal" | "server" | "client" | "producer" | "consumer";
  name?: string;
  /** Milliseconds. */
  at: [number, number];
  values?: Values;
  resource?: Values;
  error?: boolean;
  state?: string;
  links?: { id: string; trace?: string }[];
}
const hex = (s: string, length: number) => Buffer.from(s).toString("hex").padStart(length, "0").slice(-length);
const attributes = (values: Values = {}) =>
  Object.entries(values).map(([key, v]) => ({
    key,
    value:
      typeof v === "number" ? { intValue: String(v) } : typeof v === "boolean" ? { boolValue: v } : { stringValue: v },
  }));
const T = 1_790_000_000_000;
const otlp = (spans: TestSpan[]) =>
  JSON.stringify({
    resourceSpans: spans.map((s) => ({
      resource: { attributes: attributes({ "service.name": s.service, ...s.resource }) },
      scopeSpans: [
        {
          spans: [
            {
              traceId: hex(s.trace ?? "t", 32),
              spanId: hex(s.id, 16),
              ...(s.parent ? { parentSpanId: hex(s.parent, 16) } : {}),
              name: s.name ?? "work",
              kind: ["", "internal", "server", "client", "producer", "consumer"].indexOf(s.kind ?? "server"),
              startTimeUnixNano: `${T + s.at[0]}000000`,
              endTimeUnixNano: `${T + s.at[1]}000000`,
              ...(s.state ? { traceState: s.state } : {}),
              attributes: attributes(s.values),
              links: (s.links ?? []).map((l) => ({ traceId: hex(l.trace ?? "t", 32), spanId: hex(l.id, 16) })),
              status: s.error ? { code: 2 } : {},
            },
          ],
        },
      ],
    })),
  });
const ownMs = (d: DiagramFile, id: string) => node(d, id)?.props?.latencyMs;

describe("formats", () => {
  it("OpenTelemetry: services, a database, a topic and the consumer linked to it", () => {
    const { diagram, report } = imported(fixture("shop.otlp.json"), "shop.otlp.json");
    expect(report.format).toBe("OpenTelemetry traces");
    expect(lines(diagram)).toEqual([
      "catalog -> catalog-database",
      "orders ~> orders.placed",
      "orders.placed ~> mailer",
      "storefront -> catalog [GET /items/{sku}]",
      "storefront -> orders [POST /orders]",
      "users -> storefront",
    ]);
    expect(diagram.nodes.map((n) => [n.id, n.stencil])).toEqual(
      expect.arrayContaining([
        ["storefront", "service.node"],
        ["catalog", "service.go"],
        ["orders", "service.java"],
        ["mailer", "service.python"],
        ["catalog-database", "postgres"],
        ["orders.placed", "kafka.topic"],
        ["users", "client.user"],
      ]),
    );
    // 100 ms, with 10–60 and 40–90 spent waiting: the overlap counts once.
    expect(ownMs(diagram, "storefront")).toBe(20);
    expect(ownMs(diagram, "catalog")).toBe(10);
    expect(diagram.edges.find((e) => e.to === "mailer")?.props).toMatchObject({ group: "mailer" });
    expect(validateDiagram(JSON.parse(JSON.stringify(diagram)))).toMatchObject({ ok: true });
  });

  it("the Collector's file: one export a line, metrics and logs beside them, older names", () => {
    const { diagram, report } = imported(fixture("collector.jsonl"), "collector.jsonl");
    expect(lines(diagram)).toEqual(["carts -> cache", "storefront -> carts [GET /carts/{id}]", "users -> storefront"]);
    expect(node(diagram, "cache")?.stencil).toBe("redis.cache");
    expect(report.notDrawn.map((r) => formatImportMessage(r.name))).toContain("Metrics and logs");
    expect(node(diagram, "users")?.props?.messageType).toBe("GET /cart/…");
  });

  it("an array of exports, and several objects in a row", () => {
    const one = fixture("shop.otlp.json");
    const expected = lines(imported(one).diagram);
    expect(lines(imported(`[${one}]`).diagram)).toEqual(expected);
    // The same export twice: every span is counted once, and the report says so.
    const twice = imported(`${one}\n${one}`);
    expect(lines(twice.diagram)).toEqual(expected);
    expect(twice.report.notDrawn.map((r) => formatImportMessage(r.name))).toContain("8 spans");
  });

  it("Tempo: batches, base64 ids and named kinds", () => {
    const { diagram, report } = imported(fixture("shop.tempo.json"));
    expect(report.format).toBe("Tempo traces");
    expect(lines(diagram)).toEqual(["search -> search-db", "storefront -> search [GET /query]", "users -> storefront"]);
    expect(node(diagram, "search-db")?.stencil).toBe("elasticsearch");
    const v2 = JSON.stringify({ trace: { resourceSpans: JSON.parse(fixture("shop.tempo.json")).batches } });
    expect(lines(imported(v2).diagram)).toEqual(lines(diagram));
  });

  it("Jaeger: microseconds, tags, processes and references", () => {
    const { diagram, report } = imported(fixture("shop.jaeger.json"));
    expect(report.format).toBe("Jaeger traces");
    expect(lines(diagram)).toEqual([
      "stock -> stock-database",
      "storefront -> stock [GET /stock/{sku}]",
      "users -> storefront",
    ]);
    expect(ownMs(diagram, "storefront")).toBe(10);
    expect(ownMs(diagram, "stock")).toBe(24);
    expect(node(diagram, "stock-database")?.stencil).toBe("mysql");
  });

  it("Zipkin: the two halves of a call share an id", () => {
    const { diagram, report } = imported(fixture("shop.zipkin.json"));
    expect(report.format).toBe("Zipkin traces");
    expect(lines(diagram)).toEqual([
      "pricing -> prices-db",
      "storefront -> pricing [GET /price/{sku}]",
      "users -> storefront",
    ]);
    expect(ownMs(diagram, "pricing")).toBe(20);
  });

  it("is recognised by content, and other JSON isn't taken for it", async () => {
    for (const f of ["shop.otlp.json", "collector.jsonl", "shop.tempo.json", "shop.jaeger.json", "shop.zipkin.json"])
      expect([f, sniffInfra(fixture(f))]).toEqual([f, "traces"]);
    expect(sniffInfra(readFileSync("tests/fixtures/imports/terraform/aws-plan.json", "utf8"))).toBe("terraform");
    expect(sniffInfra('{"apiVersion":"v1","kind":"List","items":[]}')).toBe("kubernetes");
    expect(sniffInfra('{"format":"diagrams/v1","title":"traceId","nodes":[],"edges":[]}')).not.toBe("traces");
    // Pasted text has no file name to take a title from.
    expect(await importText(fixture("shop.jaeger.json"))).toMatchObject({
      ok: true,
      diagram: { title: "storefront and 1 more service" },
    });
    const both = await importFiles([
      { name: "a.json", text: fixture("shop.jaeger.json") },
      { name: "b.json", text: fixture("shop.zipkin.json") },
    ]);
    if (both.ok !== true) throw new Error("not imported");
    expect(both.diagram.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["stock", "pricing"]));
  });
});

describe("own time", () => {
  it("counts overlapping waits once, inside the request only", () => {
    expect(
      covered(
        [
          [40, 90],
          [10, 60],
          [95, 200],
          [-20, 5],
        ],
        0,
        100,
      ),
    ).toBe(90);
  });

  it("a callee whose clock is off doesn't distort its caller, or itself", () => {
    // The callee's clock is 5 s ahead. With a client span, that one is used; without, the call is moved inside.
    const withClient = imported(
      otlp([
        { service: "web", id: "a", at: [0, 100] },
        { service: "web", id: "b", parent: "a", kind: "client", at: [20, 80] },
        { service: "stock", id: "c", parent: "b", at: [5000, 5050] },
      ]),
    ).diagram;
    expect([ownMs(withClient, "web"), ownMs(withClient, "stock")]).toEqual([40, 50]);
    const without = imported(
      otlp([
        { service: "web", id: "a", at: [0, 100] },
        { service: "stock", id: "c", parent: "a", at: [5000, 5050] },
      ]),
    ).diagram;
    expect([ownMs(without, "web"), ownMs(without, "stock")]).toEqual([50, 50]);
  });

  it("a call made after the response doesn't count, and one that outlasts it is cut", () => {
    const { diagram } = imported(
      otlp([
        { service: "web", id: "a", at: [0, 100] },
        { service: "web", id: "b", parent: "a", kind: "client", at: [90, 400], values: { "server.address": "stock" } },
        { service: "web", id: "c", parent: "a", kind: "client", at: [150, 300], values: { "server.address": "stock" } },
      ]),
    );
    expect(ownMs(diagram, "web")).toBe(90);
  });

  it("internal spans are the service's own work, and calls below them are found", () => {
    const { diagram } = imported(
      otlp([
        { service: "web", id: "a", at: [0, 100] },
        { service: "web", id: "i", parent: "a", kind: "internal", at: [10, 90] },
        { service: "web", id: "b", parent: "i", kind: "client", at: [20, 60] },
        { service: "stock", id: "c", parent: "b", at: [25, 55] },
      ]),
    );
    expect(ownMs(diagram, "web")).toBe(60);
    expect(lines(diagram)).toEqual(["users -> web", "web -> stock"]);
  });

  it("a failure passed on counts where it started", () => {
    const spans: TestSpan[] = [];
    for (let i = 0; i < 60; i++) {
      const trace = `t${i}`;
      const at = i * 1000;
      const error = i < 6;
      spans.push(
        { service: "web", trace, id: "a", at: [at, at + 50], error },
        { service: "web", trace, id: "b", parent: "a", kind: "client", at: [at + 5, at + 45], error },
        { service: "stock", trace, id: "c", parent: "b", at: [at + 10, at + 40], error },
      );
    }
    const { diagram } = imported(otlp(spans));
    expect(node(diagram, "stock")?.props?.failureRate).toBe(0.1);
    expect(node(diagram, "web")?.props?.failureRate).toBeUndefined();
  });

  it("a failure of a database, or a call given up on, stays with the caller: neither can fail in Live", () => {
    const spans: TestSpan[] = [];
    for (let i = 0; i < 100; i++) {
      const trace = `t${i}`;
      const at = i * 1000;
      const timeout = i < 10;
      const db = i >= 10 && i < 15;
      spans.push(
        { service: "web", trace, id: "a", at: [at, at + 50], error: timeout || db },
        { service: "web", trace, id: "b", parent: "a", kind: "client", at: [at + 5, at + 25], error: timeout },
        { service: "stock", trace, id: "c", parent: "b", at: [at + 10, at + 40] },
        {
          service: "web",
          trace,
          id: "d",
          parent: "a",
          kind: "client",
          at: [at + 30, at + 35],
          error: db,
          values: { "db.system": "mysql", "db.name": "carts" },
        },
      );
    }
    const { diagram, report } = imported(otlp(spans));
    expect(node(diagram, "web")?.props?.failureRate).toBe(0.15);
    expect(node(diagram, "stock")?.props?.failureRate).toBeUndefined();
    expect(report.measured!.find((m) => m.label === "carts")?.errorRate).toBe(0.05);
  });
});

describe("who called whom", () => {
  it("draws what has no spans of its own: databases, AWS, outside hosts, services named by the caller", () => {
    const call = (id: string, values: Values): TestSpan => ({
      service: "web",
      id,
      parent: "a",
      kind: "client",
      at: [10, 20],
      values,
    });
    const { diagram } = imported(
      otlp([
        { service: "web", id: "a", at: [0, 100] },
        call("b", { "db.system": "mongodb", "db.name": "carts", "net.peer.name": "mongo" }),
        call("c", { "rpc.system": "aws-api", "rpc.service": "S3" }),
        call("d", { "url.full": "https://api.stripe.com/v1/charges/ch_123" }),
        call("e", { "peer.service": "legacy-stock" }),
        call("f", { "server.address": "tax.shop.svc.cluster.local" }),
      ]),
    );
    const by = Object.fromEntries(diagram.nodes.map((n) => [n.label, n.stencil]));
    expect(by).toMatchObject({ carts: "mongodb", "api.stripe.com": "stripe" });
    expect(Object.values(by)).toContain("aws.s3");
    expect(Object.keys(by)).toEqual(expect.arrayContaining(["legacy-stock", "tax"]));
    expect(diagram.edges.filter((e) => e.from === "web")).toHaveLength(5);
  });

  it("one box per service, by namespace when two share a name", () => {
    const { diagram } = imported(
      otlp([
        { service: "api", id: "a", at: [0, 100], resource: { "service.namespace": "shop" } },
        { service: "api", id: "b", parent: "a", at: [10, 50], resource: { "service.namespace": "warehouse" } },
      ]),
    );
    expect(diagram.nodes.filter((n) => n.label === "api").map((n) => n.group)).toHaveLength(2);
    expect(diagram.groups?.map((g) => g.label).sort()).toEqual(["shop", "warehouse"]);
  });

  it("retries are calls of their own, a service calling itself is only reported", () => {
    const retried: TestSpan[] = [
      { service: "web", id: "a", at: [0, 100] },
      { service: "web", id: "b", parent: "a", kind: "client", at: [10, 20], error: true },
      { service: "stock", id: "c", parent: "b", at: [11, 19], error: true },
      { service: "web", id: "d", parent: "a", kind: "client", at: [30, 40] },
      { service: "stock", id: "e", parent: "d", at: [31, 39] },
    ];
    expect(lines(imported(otlp(retried)).diagram)).toEqual(["users -> web", "web -> stock [×2]"]);
    const { diagram, report } = imported(
      otlp([
        ...retried,
        { service: "web", id: "f", parent: "a", kind: "client", at: [50, 60] },
        { service: "web", id: "g", parent: "f", at: [51, 59] },
      ]),
    );
    expect(diagram.edges).toHaveLength(2);
    expect(report.notDrawn.map((r) => formatImportMessage(r.reason))).toContain("called itself 1 time");
  });

  it("requests whose caller isn't in the file get a caller of their own", () => {
    const { diagram } = imported(otlp([{ service: "stock", id: "a", parent: "gone", at: [0, 10] }]));
    expect(node(diagram, "untraced-callers")).toBeDefined();
    expect(lines(diagram)).toEqual(["untraced-callers -> stock"]);
  });

  it("a loop of parents, and a span that is its own parent, end", () => {
    const { diagram } = imported(
      otlp([
        { service: "web", id: "a", parent: "c", at: [0, 100] },
        { service: "stock", id: "b", parent: "a", at: [10, 90] },
        { service: "tax", id: "c", parent: "b", at: [20, 80] },
        { service: "self", id: "s", parent: "s", at: [0, 10] },
      ]),
    );
    expect(diagram.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["web", "stock", "tax", "self"]));
  });

  it("health checks aren't traffic", () => {
    const probe = (i: number): TestSpan => ({
      service: "web",
      trace: `p${i}`,
      id: "p",
      at: [i, i + 1],
      values: { "http.request.method": "GET", "url.path": "/healthz" },
    });
    const { diagram, report } = imported(
      otlp([probe(1), probe(2), { service: "web", id: "a", at: [0, 100] }, { ...probe(3), service: "idle" }]),
    );
    expect(ownMs(diagram, "web")).toBe(100);
    expect(node(diagram, "idle")).toBeUndefined();
    expect(report.notDrawn.map((r) => formatImportMessage(r.name))).toContain("3 health checks");
    expect(importTraces.bind(null, [{ name: "a", text: otlp([probe(1)]) }])).toThrow(/only health checks/);
  });
});

describe("brokers", () => {
  const send = (more: Partial<TestSpan> = {}): TestSpan => ({
    service: "orders",
    id: "s",
    parent: "a",
    kind: "producer",
    at: [10, 12],
    values: {
      "messaging.system": "rabbitmq",
      "messaging.destination.name": "placed",
      "messaging.operation.type": "send",
    },
    ...more,
  });
  const request: TestSpan = { service: "orders", id: "a", at: [0, 20] };

  it("joins the consumer by its parent, and by a link from another trace", () => {
    const take: TestSpan = {
      service: "mailer",
      id: "c",
      kind: "consumer",
      at: [30, 40],
      values: {
        "messaging.system": "rabbitmq",
        "messaging.destination.name": "placed",
        "messaging.operation.type": "process",
      },
    };
    const expected = ["orders ~> placed", "placed ~> mailer", "users -> orders"];
    expect(lines(imported(otlp([request, send(), { ...take, parent: "s" }])).diagram)).toEqual(expected);
    expect(lines(imported(otlp([request, send(), { ...take, trace: "u", links: [{ id: "s" }] }])).diagram)).toEqual(
      expected,
    );
  });

  it("an exchange and the queue behind it are two boxes, joined", () => {
    const { diagram } = imported(
      otlp([
        request,
        send(),
        {
          service: "mailer",
          id: "c",
          parent: "s",
          kind: "consumer",
          at: [30, 40],
          values: { "messaging.system": "rabbitmq", "messaging.destination.name": "mail" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual(["mail ~> mailer", "orders ~> placed", "placed ~> mail", "users -> orders"]);
  });

  it("waiting for messages isn't work: each message taken is", () => {
    const { diagram } = imported(
      otlp([
        request,
        send(),
        {
          service: "mailer",
          id: "r",
          trace: "u",
          kind: "client",
          at: [20, 5000],
          values: {
            "messaging.system": "rabbitmq",
            "messaging.destination.name": "placed",
            "messaging.operation.type": "receive",
          },
        },
        {
          service: "mailer",
          id: "c",
          trace: "u",
          parent: "r",
          kind: "consumer",
          at: [30, 40],
          links: [{ id: "s" }],
          values: { "messaging.system": "rabbitmq", "messaging.destination.name": "placed" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual(["orders ~> placed", "placed ~> mailer", "users -> orders"]);
    expect(ownMs(diagram, "mailer")).toBe(10);
  });
});

describe("Brave (Zipkin) and OpenTracing", () => {
  interface BraveSpan {
    service: string;
    id: string;
    parent?: string;
    kind?: "CLIENT" | "SERVER" | "PRODUCER" | "CONSUMER";
    remote?: string;
    at: [number, number];
    tags?: Record<string, string>;
  }
  const zipkin = (spans: BraveSpan[]) =>
    JSON.stringify([
      spans.map((s) => ({
        traceId: "00000000000000aa",
        id: hex(s.id, 16),
        ...(s.parent ? { parentId: hex(s.parent, 16) } : {}),
        ...(s.kind ? { kind: s.kind } : {}),
        name: "work",
        timestamp: (T + s.at[0]) * 1000,
        duration: (s.at[1] - s.at[0]) * 1000,
        localEndpoint: { serviceName: s.service },
        ...(s.remote ? { remoteEndpoint: { serviceName: s.remote } } : {}),
        ...(s.tags ? { tags: s.tags } : {}),
      })),
    ]);
  const jaeger = (spans: { service: string; id: string; parent?: string; tags: Values }[]) =>
    JSON.stringify({
      data: [
        {
          traceID: "aa",
          processes: Object.fromEntries(spans.map((s) => [s.service, { serviceName: s.service, tags: [] }])),
          spans: spans.map((s) => ({
            traceID: "aa",
            spanID: hex(s.id, 16),
            operationName: "work",
            references: s.parent ? [{ refType: "CHILD_OF", traceID: "aa", spanID: hex(s.parent, 16) }] : [],
            startTime: T * 1000,
            duration: 10_000,
            processID: s.service,
            tags: Object.entries(s.tags).map(([key, value]) => ({ key, value })),
          })),
        },
      ],
    });

  it("Kafka: topics from kafka.topic, each its own box, and the listener's time", () => {
    const { diagram } = imported(
      zipkin([
        { service: "orders", id: "a", kind: "SERVER", at: [0, 20] },
        {
          service: "orders",
          id: "p",
          parent: "a",
          kind: "PRODUCER",
          remote: "kafka",
          at: [5, 6],
          tags: { "kafka.topic": "placed", "kafka.key": "jane.doe" },
        },
        {
          service: "orders",
          id: "q",
          parent: "a",
          kind: "PRODUCER",
          remote: "kafka",
          at: [7, 8],
          tags: { "kafka.topic": "audit" },
        },
        {
          service: "mailer",
          id: "c",
          parent: "p",
          kind: "CONSUMER",
          remote: "kafka",
          at: [30, 30],
          tags: { "kafka.topic": "placed" },
        },
        { service: "mailer", id: "l", parent: "c", at: [35, 75] },
        {
          service: "stock",
          id: "d",
          parent: "p",
          kind: "CONSUMER",
          remote: "kafka",
          at: [31, 31],
          tags: { "kafka.topic": "placed" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual([
      "orders ~> audit",
      "orders ~> placed",
      "placed ~> mailer",
      "placed ~> stock",
      "users -> orders",
    ]);
    expect(diagram.nodes.filter((n) => n.stencil === "kafka.topic").map((n) => n.id)).toEqual(
      expect.arrayContaining(["audit", "placed"]),
    );
    // The poll is a moment; the 40 ms of work are below it, 5 ms later.
    expect(ownMs(diagram, "mailer")).toBe(40);
    expect(JSON.stringify(diagram)).not.toContain("jane");
  });

  it("RabbitMQ: a sender that names only the broker sends to the queue its message is taken from", () => {
    const taken = { "rabbit.exchange": "", "rabbit.routing_key": "mail", "rabbit.queue": "mail" };
    const spans = (parent: string): BraveSpan[] => [
      { service: "orders", id: "a", kind: "SERVER", at: [0, 20] },
      { service: "orders", id: "p", parent: "a", kind: "PRODUCER", remote: "rabbitmq", at: [5, 6] },
      { service: "mailer", id: "c", parent, kind: "CONSUMER", remote: "rabbitmq", at: [30, 40], tags: taken },
    ];
    const expected = ["mail ~> mailer", "orders ~> mail", "users -> orders"];
    const { diagram } = imported(zipkin(spans("p")));
    expect(lines(diagram)).toEqual(expected);
    expect(node(diagram, "mail")?.stencil).toBe("rabbitmq.queue");
    // Continuing the request around the send, in the file or not.
    expect(lines(imported(zipkin(spans("a"))).diagram)).toEqual(expected);
    const lost = zipkin([
      { service: "orders", id: "s", kind: "SERVER", at: [0, 1] },
      ...spans("x")
        .slice(1)
        .map((s) => ({ ...s, parent: "x" })),
    ]);
    expect(lines(imported(lost).diagram)).toEqual(expect.arrayContaining(expected));
  });

  it("a queue with a service's name says what it is, and a routing key stands in for the default exchange", () => {
    const { diagram } = imported(
      zipkin([
        { service: "web", id: "a", kind: "SERVER", at: [0, 20] },
        {
          service: "web",
          id: "p",
          parent: "a",
          kind: "PRODUCER",
          remote: "rabbitmq",
          at: [5, 6],
          tags: { "rabbit.exchange": "", "rabbit.routing_key": "worker" },
        },
        {
          service: "worker",
          id: "c",
          parent: "p",
          kind: "CONSUMER",
          remote: "rabbitmq",
          at: [30, 40],
          tags: { "rabbit.queue": "worker" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual(["users -> web", "web ~> worker-queue", "worker-queue ~> worker"]);
  });

  it("JMS queues and topics, and brokers known only by a peer's name", () => {
    const { diagram } = imported(
      zipkin([
        { service: "web", id: "a", kind: "SERVER", at: [0, 20] },
        {
          service: "web",
          id: "p",
          parent: "a",
          kind: "PRODUCER",
          remote: "jms",
          at: [5, 6],
          tags: { "jms.queue": "bills" },
        },
        {
          service: "web",
          id: "q",
          parent: "a",
          kind: "PRODUCER",
          remote: "activemq",
          at: [5, 6],
          tags: { "jms.queue": "mails" },
        },
        {
          service: "web",
          id: "r",
          parent: "a",
          kind: "PRODUCER",
          remote: "jms",
          at: [5, 6],
          tags: { "jms.topic": "news" },
        },
        { service: "web", id: "s", parent: "a", kind: "PRODUCER", remote: "shop-events", at: [5, 6] },
      ]),
    );
    const by = Object.fromEntries(diagram.nodes.map((n) => [n.id, n.stencil]));
    expect(by).toMatchObject({
      bills: "generic.queue",
      mails: "activemq.queue",
      news: "generic.topic",
      "shop-events": "generic.queue",
    });
    expect(diagram.edges.filter((e) => e.from === "web").map((e) => e.kind)).toEqual(Array(4).fill("async"));
  });

  it("OpenTracing: message_bus.destination with the broker as peer, and a peer that is a service", () => {
    const { diagram } = imported(
      jaeger([
        { service: "web", id: "a", tags: { "span.kind": "server" } },
        {
          service: "web",
          id: "p",
          parent: "a",
          tags: { "span.kind": "producer", "peer.service": "kafka", "message_bus.destination": "placed" },
        },
        { service: "web", id: "q", parent: "a", tags: { "span.kind": "producer", "peer.service": "mailer" } },
        {
          service: "mailer",
          id: "c",
          parent: "p",
          tags: { "span.kind": "consumer", "message_bus.destination": "placed", "peer.service": "web" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual(["placed ~> mailer", "users -> web", "web ~> mailer", "web ~> placed"]);
    expect(node(diagram, "placed")?.stencil).toBe("kafka.topic");
  });

  it("a consumer's peer that isn't a known broker may be the sender, so it's no queue", () => {
    const { diagram } = imported(
      jaeger([{ service: "mailer", id: "c", tags: { "span.kind": "consumer", "peer.service": "partner-shop" } }]),
    );
    expect(lines(diagram)).toHaveLength(1);
    expect(diagram.nodes.map((n) => n.stencil)).not.toContain("generic.queue");
  });

  it("messages that only go round start with the ones whose sender isn't in the file", () => {
    const { diagram } = imported(
      zipkin([
        { service: "a", id: "c", kind: "CONSUMER", remote: "kafka", at: [0, 10], tags: { "kafka.topic": "loop" } },
        {
          service: "a",
          id: "p",
          parent: "c",
          kind: "PRODUCER",
          remote: "kafka",
          at: [5, 6],
          tags: { "kafka.topic": "loop" },
        },
      ]),
    );
    expect(lines(diagram)).toEqual(["a ~> loop", "loop ~> a", "untraced-callers ~> loop"]);
  });

  it("databases known by a query tag, whose text is never read, or by the peer's name", () => {
    const text = zipkin([
      { service: "web", id: "a", kind: "SERVER", at: [0, 100] },
      {
        service: "web",
        id: "b",
        parent: "a",
        kind: "CLIENT",
        remote: "app_db",
        at: [5, 9],
        tags: { "sql.query": "select secret_column from people" },
      },
      {
        service: "web",
        id: "c",
        parent: "a",
        kind: "CLIENT",
        remote: "mysql-carts",
        at: [15, 19],
        tags: { "sql.query": "select 1" },
      },
      { service: "web", id: "d", parent: "a", kind: "CLIENT", remote: "memcache", at: [25, 29] },
    ]);
    const { diagram, report } = imported(text);
    expect(diagram.nodes.map((n) => [n.label, n.stencil])).toEqual(
      expect.arrayContaining([
        ["app_db", "generic.database"],
        ["carts", "mysql"],
        ["Memcached", "memcached"],
      ]),
    );
    expect(report.guesses).toEqual([]);
    expect(JSON.stringify([diagram, report])).not.toMatch(/secret_column|people/);
  });

  it("OpenTracing's db.type and db.instance, and a database traced as a service", () => {
    const { diagram } = imported(
      jaeger([
        { service: "web", id: "a", tags: { "span.kind": "server" } },
        {
          service: "web",
          id: "b",
          parent: "a",
          tags: { "span.kind": "client", "db.type": "sql", "db.instance": "carts", "peer.service": "postgres" },
        },
        {
          service: "mysql",
          id: "c",
          parent: "a",
          tags: { "span.kind": "client", "peer.service": "mysql", "sql.query": "x" },
        },
        { service: "redis", id: "d", parent: "a", tags: { "span.kind": "client" } },
      ]),
    );
    expect(lines(diagram)).toEqual(["users -> web", "web -> carts", "web -> mysql", "web -> redis"]);
    expect(node(diagram, "carts")?.stencil).toBe("postgres");
    expect(node(diagram, "mysql")).toMatchObject({ stencil: "mysql", props: { latencyMs: 10 } });
    expect(node(diagram, "redis")?.stencil).toBe("redis.cache");
  });
});

describe("measured numbers", () => {
  const rate = (d: DiagramFile, id: string) => node(d, id)?.props?.ratePerSec;

  it("the shop: rates, times, errors and shares, as they were made", () => {
    const { diagram, report } = imported(shopTraces());
    expect(rate(diagram, "users")).toBe(10);
    const measured = Object.fromEntries(report.measured!.map((m) => [m.nodeId, m]));
    expect(measured.catalog).toMatchObject({ calls: 420, ratePerSec: 7, ms: 20 });
    expect(measured["orders-database"]).toMatchObject({ calls: 540, ratePerSec: 9, ms: 5 });
    expect(node(diagram, "api.stripe.com")?.props?.api).toMatchObject({ errorRate: 0.0167 });
    expect(diagram.edges.find((e) => e.to === "orders")?.props?.share).toBe(0.3);
    expect(notes(report)).toEqual([
      "Read 777 traces (3,774 spans): 5 services and 2,394 calls in 60 seconds",
      "The rates count only the traces in this file. If your system keeps a sample of its traces, or the export stopped at a limit, real traffic is higher",
      "Times and errors are each service's own: time spent waiting for another service, and failures it passed on, count there",
      "orders calls orders database 3 times per request. Live plays one call per connection, so orders database gets less traffic there than was measured",
    ]);
  });

  it("Live plays the measured rates, with nothing overloaded", () => {
    const { diagram } = imported(shopTraces());
    const e = createEngine({ seed: 1 });
    e.load(diagram);
    e.setTraffic(true);
    for (let i = 0; i < 2400; i++) e.step(50);
    const { nodes } = e.snapshot();
    const perSec = (id: string) => nodes[id].processed / 120;
    expect(perSec("storefront")).toBeGreaterThan(9);
    expect(perSec("storefront")).toBeLessThan(11);
    expect(perSec("catalog")).toBeGreaterThan(6);
    expect(perSec("catalog")).toBeLessThan(8);
    expect(perSec("mailer")).toBeGreaterThan(2);
    expect(perSec("mailer")).toBeLessThan(4);
    for (const n of Object.values(nodes)) expect([n.id, n.backlog]).toEqual([n.id, 0]);
  });

  it("sampling: scaled up when every trace says its probability", () => {
    expect(tracestateProbability("ot=th:c")).toBe(0.25);
    expect(tracestateProbability("vendor=x,ot=rv:123;th:8")).toBe(0.5);
    expect(tracestateProbability("ot=th:0")).toBe(1);
    expect(tracestateProbability("vendor=x")).toBeUndefined();
    const quarter = imported(shopTraces({ traceState: "ot=th:c" }));
    expect(rate(quarter.diagram, "users")).toBe(40);
    expect(notes(quarter.report)[1]).toMatch(/^The rates are scaled up to all traffic/);
    // The number of requests seen stays what the file holds.
    expect(quarter.report.measured!.find((m) => m.nodeId === "users")?.calls).toBe(600);
    const all = imported(shopTraces({ traceState: "ot=th:0" }));
    expect(rate(all.diagram, "users")).toBe(10);
    expect(notes(all.report)[1]).toBe("The rates are measured: the traces say every request was kept");
  });

  it("sampling known for some traces only isn't scaled, and says so", () => {
    const spans = Array.from({ length: 60 }, (_, i): TestSpan => {
      const at = i * 1000;
      return { service: "web", trace: `t${i}`, id: "a", at: [at, at + 10], ...(i % 2 ? { state: "ot=th:8" } : {}) };
    });
    const { diagram, report } = imported(otlp(spans));
    expect(rate(diagram, "users")).toBe(1);
    expect(notes(report)[1]).toMatch(/Some of them say they are a sample, so real traffic is higher$/);
  });

  it("a few traces: the picture, but no rate, error rate or percentile claimed", () => {
    const { diagram, report } = imported(shopTraces({ requests: 20, seconds: 2 }));
    expect(diagram.nodes.length).toBe(11);
    expect(rate(diagram, "users")).toBe(2);
    expect(diagram.description).toMatch(/stand-ins/);
    expect(notes(report)[1]).toMatch(/^The numbers are thin: 20 requests from outside/);
    for (const m of report.measured!) {
      expect(m.ratePerSec).toBeUndefined();
      expect(m.errorRate).toBeUndefined();
      expect(m.p95).toBeUndefined();
    }
    for (const n of diagram.nodes) expect(n.props?.failureRate).toBeUndefined();
  });

  it("rare requests are sent faster in the saved simulation, and it says how much", () => {
    const { diagram, report } = imported(shopTraces({ requests: 100, seconds: 1000 }));
    expect(rate(diagram, "users")).toBe(0.1);
    expect(diagram.simulations?.[0].multipliers).toEqual({ traffic: 10 });
    expect(notes(report).join("\n")).toContain("“Imported traffic” sends them 10 times as fast");
  });

  it("a stray clock doesn't stretch the time covered", () => {
    const spans = Array.from({ length: 1000 }, (_, i): TestSpan => {
      const at = i === 500 ? 9_000_000 : i * 100;
      return { service: "web", trace: `t${i}`, id: "a", at: [at, at + 10] };
    });
    const m = measure(readSpans([{ name: "a", text: otlp(spans) }]));
    expect(m.windowMs).toBeGreaterThan(98_000);
    expect(m.windowMs).toBeLessThan(102_000);
  });
});

describe("privacy", () => {
  // Everything a trace may hold that belongs to a person. None of it may come out anywhere.
  const SECRETS = [
    "jane.doe",
    "example.org",
    "4111",
    "Lovelace",
    "203.0.113.7",
    "2001:db8",
    "f47ac10b",
    "sk_live",
    "eyJhbGci",
    "SELECT",
    "cust-9981",
    "998172",
    "Baker",
    "hunter2",
    "555",
  ];
  const planted: Values = {
    "http.request.method": "GET",
    "url.full":
      "https://jane.doe:hunter2@api.partner.example/customers/998172?email=jane.doe@example.org&token=eyJhbGci",
    "url.path": "/customers/Ada-Lovelace/orders/998172",
    "url.query": "phone=+1-202-555-0143",
    "http.target": "/customers/998172?email=jane.doe@example.org",
    "http.request.header.authorization": "Bearer eyJhbGci",
    "client.address": "203.0.113.7",
    "net.peer.ip": "203.0.113.7",
    "enduser.id": "jane.doe@example.org",
    "user.email": "jane.doe@example.org",
    "user_agent.original": "Ada Lovelace's phone",
    "db.statement": "SELECT * FROM customers WHERE card = '4111111111111111'",
    "db.query.text": "SELECT * FROM customers WHERE card = '4111111111111111'",
    "db.query.parameter.0": "221B Baker Street",
    "exception.message": "no customer jane.doe@example.org",
    "customer.address": "221B Baker Street",
  };
  const span = (over: Partial<TestSpan>): TestSpan => ({
    service: "web",
    id: "a",
    at: [0, 100],
    values: planted,
    resource: {
      "host.ip": "203.0.113.7",
      "process.command_line": "run --key sk_live_1",
      "host.name": "jane.doe-laptop",
    },
    ...over,
  });
  const spans: TestSpan[] = [
    span({ name: "GET /customers/Ada-Lovelace/orders/998172" }),
    span({ id: "r", trace: "t2", name: "customers/Lovelace", values: { "enduser.id": "jane.doe" } }),
    span({ id: "b", parent: "a", kind: "client", at: [10, 20], name: "GET https://jane.doe:hunter2@x/998172" }),
    span({ id: "c", parent: "a", kind: "client", at: [10, 20], values: { "server.address": "203.0.113.7" } }),
    span({ id: "d", parent: "a", kind: "client", at: [10, 20], values: { "server.address": "2001:db8::1" } }),
    span({
      id: "e",
      parent: "a",
      kind: "client",
      at: [10, 20],
      name: "SELECT customers 4111111111111111",
      values: { ...planted, "db.system": "postgresql", "db.name": "customers", "server.address": "db" },
    }),
    span({
      id: "f",
      parent: "a",
      kind: "producer",
      at: [10, 20],
      values: {
        "messaging.system": "kafka",
        "messaging.destination.name": "mail.jane.doe@example.org",
        "messaging.message.id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
        "messaging.operation.type": "send",
      },
    }),
    span({ id: "g", parent: "a", service: "export-f47ac10b-58cc-4372-a567-0e02b2c3d479", at: [30, 40] }),
    span({ id: "h", parent: "a", service: "203.0.113.7", at: [30, 40] }),
  ];
  const clean = (what: unknown) => {
    const all = JSON.stringify(what);
    for (const s of SECRETS) expect([s, all.includes(s)]).toEqual([s, false]);
  };

  it("nothing personal comes out in the diagram, the report or the console, in any format", () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation(() => {}),
    );
    const fetched = vi.spyOn(globalThis, "fetch");
    const text = otlp(spans);
    const jaeger = JSON.stringify({
      data: [
        {
          traceID: "ab12",
          processes: { p1: { serviceName: "web", tags: [{ key: "ip", value: "203.0.113.7" }] } },
          spans: [
            {
              traceID: "ab12",
              spanID: "1",
              operationName: "customers/Lovelace",
              startTime: T * 1000,
              duration: 1000,
              processID: "p1",
              tags: Object.entries(planted).map(([key, value]) => ({ key, value })),
              logs: [{ fields: [{ key: "message", value: "jane.doe@example.org" }] }],
            },
          ],
        },
      ],
    });
    const zipkin = JSON.stringify([
      {
        traceId: "ab12",
        id: "1",
        name: "get /customers/998172",
        kind: "SERVER",
        timestamp: T * 1000,
        duration: 1000,
        localEndpoint: { serviceName: "web", ipv4: "203.0.113.7" },
        remoteEndpoint: { ipv4: "203.0.113.7" },
        tags: { ...planted, error: "no customer jane.doe@example.org" },
      },
    ]);
    for (const t of [text, jaeger, zipkin]) {
      const outcome = importTraces([{ name: "traces.json", text: t }]);
      expect(outcome.ok).toBe(true);
      clean(outcome);
      if (outcome.ok === true) clean([...notes(outcome.report!)]);
    }
    for (const l of logs) expect(l).not.toHaveBeenCalled();
    expect(fetched).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("errors don't quote the file", async () => {
    // The browser's own JSON error quotes the text around the mistake.
    const cut = otlp(spans).replace(/"kind":2/, '"kind":jane.doe@example.org');
    for (const text of [cut, cut.slice(0, 700)]) {
      const outcome = await importText(text, "traces.json");
      clean(outcome);
    }
  });

  it("names keep what the drawing needs", () => {
    expect(safeName("orders-api")).toBe("orders-api");
    expect(safeName("orders.placed.v1")).toBe("orders.placed.v1");
    expect(safeName("report-job-8f14e45fceea167a")).toBe("report-job-{id}");
    expect(safeName("8f14e45fceea167a")).toBeUndefined();
    expect(safeHost("https://user:pw@shop.example.com:443/x?y=1")).toBe("shop.example.com");
    expect(safeHost("[2001:db8::1]:80")).toBeUndefined();
    expect(operationOf({ method: "GET", route: "/orders/:id" })).toBe("GET /orders/:id");
    expect(operationOf({ method: "GET", path: "/api/v2/users/jane/orders?x=1" })).toBe("GET /api/v2/users/…");
    expect(operationOf({ name: "shop.Stock/Reserve", rpc: true })).toBe("shop.Stock/Reserve");
    expect(operationOf({ name: "customers/jane" })).toBeUndefined();
    expect(operationOf({ name: "Load Jane's basket" })).toBeUndefined();
  });
});

describe("odd and large files", () => {
  const error = (text: string) => {
    try {
      importTraces([{ name: "traces.json", text }]);
    } catch (e) {
      return (e as Error).message;
    }
    return undefined;
  };

  it("says what's wrong when there's nothing to draw", () => {
    expect(error("{")).toBe("It isn't valid JSON. Export the traces again as JSON.");
    expect(error('{"resourceSpans":[]}')).toBe(
      "It has no spans to draw. Export traces that hold at least one request.",
    );
    expect(error('{"resourceMetrics":[{}]}')).toBe("It holds metrics or logs, but no traces. Export the traces.");
    expect(error('{"resourceSpans":[{"scopeSpans":[{"spans":[{"name":"x"}]}]}]}')).toBe(
      "Its spans have no ids or no times, so there's nothing to draw.",
    );
  });

  it("reads around lines that are cut off, first or last", () => {
    const rows = fixture("collector.jsonl").trim().split("\n");
    const text = [rows[1].slice(200), ...rows, rows[2].slice(0, 300)].join("\n");
    const { diagram, report } = imported(text);
    expect(node(diagram, "carts")).toBeDefined();
    expect(report.unread.map((r) => formatImportMessage(r.reason))).toEqual(["2 parts aren't valid JSON (cut off?)"]);
  });

  it("odd values in every place don't throw anything but an import error", () => {
    const odd = [null, 1, "x", [], {}, [null], { resourceSpans: [null, 1, { scopeSpans: [{ spans: [null, "x"] }] }] }];
    for (const v of odd) {
      expect(error(JSON.stringify({ resourceSpans: v }))).toMatch(/^It/);
      expect(error(JSON.stringify({ data: [{ traceID: v, spans: [v, { tags: v, references: v }] }] }))).toMatch(/^It/);
      expect(error(JSON.stringify([{ traceId: "a", id: "b", tags: v, localEndpoint: v }]))).toMatch(/^It/);
    }
  });

  it("8 MB is read in good time, and so are files made to be slow", () => {
    const text = shopTraces({ requests: 3400, seconds: 340 });
    expect(text.length).toBeGreaterThan(7_500_000);
    const timed = (t: string) => {
      const from = performance.now();
      imported(t);
      return performance.now() - from;
    };
    // About 0.2 s on a desktop; the bound is loose for a busy machine.
    expect(timed(text)).toBeLessThan(5_000);
    const many = (one: (i: number) => TestSpan) => otlp(Array.from({ length: 20_000 }, (_, i) => one(i)));
    // One id on everything, one long chain, and callers that are all missing.
    expect(timed(many((i) => ({ service: `s${i % 100}`, id: "a", parent: "a", at: [i, i + 1] })))).toBeLessThan(5_000);
    expect(
      timed(many((i) => ({ service: `s${i % 7}`, id: `${i}`, parent: `${i - 1}`, at: [i, 90_000] }))),
    ).toBeLessThan(5_000);
    expect(timed(many((i) => ({ service: "s", trace: `${i}`, id: "a", parent: "x", at: [i, i + 1] })))).toBeLessThan(
      5_000,
    );
  }, 60_000);
});
