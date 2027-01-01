import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  fixture,
  imported,
  jaeger,
  lines,
  node,
  notes,
  otlp,
  ownMs,
  zipkin,
  type BraveSpan,
  type TestSpan,
  type Values,
} from "../../test/traceFixtures";
import { shopTraces } from "../../lab/shopTraces";
import type { DiagramFile } from "../../model/types";
import { createEngine } from "../../sim/engine";
import { reinferRelations } from "../../stencils/relations";
import { state, type Catalog } from "../../i18n";
import { importFiles, importText } from "../formats";
import { LIMITS, validateDiagram } from "../native";
import { sniffInfra } from "../sniff";
import { formatImportMessage } from "../ui/importMessages";
import { importTraces } from "./import";
import { covered, measure } from "./measure";
import { readSpans, tracestateProbability } from "./spans";

// Exported traces → a diagram with measured numbers (docs/research/trace-import.md): each format's shape, own time,
// who called whom, brokers, sampling, thin files, what must never come through, and hostile or odd input.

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
      "storefront -> pricing [GET /price/…]",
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

  it("the older formats win, a log isn't a trace, and a long header hides nothing", () => {
    const asyncapi = {
      asyncapi: "2.6.0",
      info: { title: "Shop", version: "1" },
      channels: {},
      components: {
        schemas: { Event: { properties: { traceId: { type: "string" }, timestamp: { type: "string" } } } },
      },
    };
    expect(sniffInfra(JSON.stringify(asyncapi))).toBe("asyncapi");
    const plan = { format_version: "1.2", terraform_version: "1.9.5", batches: [], traceId: "a1", timestamp: "now" };
    expect(sniffInfra(JSON.stringify(plan))).toBe("terraform");
    expect(sniffInfra('{"apiVersion":"v1","kind":"ConfigMap","data":{},"batches":[]}')).toBe("kubernetes");
    expect(sniffInfra('{"traceId":"4bf92f3577b34da6","timestamp":"2026-01-01"}')).toBeUndefined();
    expect(sniffInfra('[{"traceId":"4bf92f3577b34da6","timestamp":"2026-01-01"}]')).toBeUndefined();
    expect(sniffInfra('{"batches":[]}')).toBeUndefined();

    const shop = JSON.parse(fixture("shop.jaeger.json"));
    const processes: Record<string, unknown> = {};
    for (let i = 0; i < 500; i++) processes[`p${1000 + i}`] = { serviceName: `job-${i}`, tags: [] };
    const jaegerText = JSON.stringify({
      data: shop.data.map(({ processes: own, ...rest }: { processes: object }) => ({
        processes: { ...processes, ...own },
        ...rest,
      })),
    });
    expect(jaegerText.indexOf('"spans"')).toBeGreaterThan(4_000);
    expect(sniffInfra(jaegerText)).toBe("traces");
    // Keys in alphabetical order: the trace's id comes last. A tag may be named like Kubernetes' first line.
    const zipkinText = JSON.stringify([
      { id: "a1", kind: "SERVER", tags: { apiVersion: "v1", note: "x".repeat(6_000) }, timestamp: 1, traceId: "b1" },
    ]);
    expect(sniffInfra(zipkinText)).toBe("traces");
  });

  it("ids of one trace with and without their leading zeros are one trace", () => {
    const text = otlp([
      { service: "web", id: "a", trace: "t", at: [0, 100] },
      { service: "stock", id: "b", parent: "a", trace: "t", at: [10, 90] },
      { service: "mailer", id: "c", kind: "consumer", trace: "u", at: [200, 210], links: [{ id: "p" }] },
      {
        service: "web",
        id: "p",
        parent: "a",
        kind: "producer",
        at: [50, 51],
        values: { "messaging.system": "kafka", "messaging.destination.name": "placed" },
      },
    ]);
    const full = `"${"0".repeat(30)}74"`;
    expect(text).toContain(full);
    let nth = 0;
    const mixed = text.replaceAll(full, () => (nth++ % 2 ? '"74"' : full));
    expect(lines(imported(mixed).diagram)).toEqual(lines(imported(text).diagram));
    expect(lines(imported(mixed).diagram)).toContain("web -> stock");
  });

  it("names that every object has are names like any other", async () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const text = otlp([
        {
          service: name,
          id: "a",
          at: [0, 100],
          resource: { "telemetry.sdk.language": name, "cloud.platform": name },
        },
        ...(
          [
            { "db.system": name },
            { "messaging.system": name },
            { "rpc.system": "aws-api", "rpc.service": name },
            { "peer.service": name + "-x" },
          ] as Values[]
        ).map((values, i): TestSpan => ({
          service: name,
          id: `b${i}`,
          parent: "a",
          kind: i === 1 ? "producer" : "client",
          at: [10, 20],
          values,
        })),
      ]);
      const outcome = await importText(text, "traces.json");
      if (outcome.ok !== true) throw new Error(`${name}: ${outcome.ok === false ? outcome.error : ""}`);
      for (const n of outcome.diagram.nodes)
        expect([name, n.stencil, typeof n.stencil]).toEqual([name, n.stencil, "string"]);
      const e = createEngine({ seed: 1 });
      e.load(outcome.diagram);
      e.setTraffic(true);
      for (let i = 0; i < 100; i++) e.step(50);
    }
  });

  it("several files: a mistake of ours is told like one in a single file", async () => {
    vi.resetModules();
    vi.doMock("./import", () => ({
      importTraces: () => {
        throw new TypeError("x is not a function");
      },
    }));
    const formats = await import("../formats");
    const files = ["a", "b"].map((name) => ({ name: `${name}.json`, text: fixture("shop.jaeger.json") }));
    const expected = { ok: false, error: "Something went wrong reading it: x is not a function" };
    expect(await formats.importText(files[0].text)).toEqual(expected);
    expect(await formats.importFiles(files)).toEqual(expected);
    vi.doUnmock("./import");
    vi.resetModules();
  });

  it("the format's name follows a change of language, and the description counts one as one", async () => {
    const one = otlp([{ service: "web", id: "a", at: [0, 1000] }]);
    const { diagram, report } = imported(one);
    expect(diagram.description).toMatch(/^Drawn from 1 trace \(1 span, 1 service\) covering 1 second\. /);
    expect(formatImportMessage(report.summary)).toContain("from OpenTelemetry traces:");
    // A language in which every message is its values, in brackets.
    state.c = new Proxy({} as Catalog, {
      get: () => (values?: object) => `«${Object.values(values ?? {}).join(" ")}»`,
    });
    state.l = "de";
    try {
      expect(formatImportMessage(report.summary)).toContain("«web «OpenTelemetry» ");
    } finally {
      state.l = "en";
      state.c = undefined;
    }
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

  describe("a consumer whose parent isn't in the file, beside sends that miss the same parent", () => {
    const rabbit = (queue?: string) => (queue ? { "rabbit.queue": queue } : undefined);
    const sender = (id: string, queue?: string, over: Partial<BraveSpan> = {}): BraveSpan => ({
      service: "orders",
      id,
      parent: "x",
      kind: "PRODUCER",
      remote: "rabbitmq",
      at: [5, 6],
      tags: rabbit(queue),
      ...over,
    });
    const taker = (service: string, queue?: string, over: Partial<BraveSpan> = {}): BraveSpan => ({
      ...sender(`c-${service}`, queue),
      service,
      kind: "CONSUMER",
      at: [30, 40],
      ...over,
    });
    const drawn = (...spans: BraveSpan[]) => {
      const text = zipkin([{ service: "orders", id: "r", kind: "SERVER", at: [0, 9] }, ...spans]);
      const { diagram } = imported(text);
      return { diagram, lines: lines(diagram).filter((l) => !l.endsWith(" orders")) };
    };

    it("takes the send that names its queue, not one that names none", () => {
      const { diagram, lines } = drawn(sender("p1"), sender("p2", "billing"), taker("billing-app", "billing"));
      expect(lines).toEqual(["billing ~> billing-app", "orders ~> billing", "orders ~> rabbitmq-queue"]);
      // Once in three requests, not twice.
      expect(diagram.edges.find((e) => e.to === "billing")?.props?.share).toBe(0.333);
    });

    it("one send may reach several queues, which don't feed each other", () => {
      expect(drawn(sender("p"), taker("mailer", "q-mail"), taker("audit", "q-audit")).lines).toEqual([
        "orders ~> q-audit",
        "orders ~> q-mail",
        "q-audit ~> audit",
        "q-mail ~> mailer",
      ]);
    });

    it("isn't joined to a send of another broker, one that says nothing, or one of several", () => {
      const other = taker("mailer", undefined, { remote: "kafka", tags: { "kafka.topic": "placed" } });
      const joined = (l: string[]) => l.filter((line) => line.startsWith("orders") && line.includes("placed"));
      expect(joined(drawn(sender("p"), other).lines)).toEqual([]);
      expect(joined(drawn(sender("p", undefined, { remote: undefined }), other).lines)).toEqual([]);
      const partner = taker("mailer", undefined, { remote: "partner-shop", tags: undefined });
      expect(drawn(sender("p"), partner).lines).toEqual(["orders ~> rabbitmq-queue", "untraced-callers -> mailer"]);
      expect(drawn(sender("p1"), sender("p2"), taker("mailer", "mail")).lines).toEqual([
        "mail ~> mailer",
        "orders ~> rabbitmq-queue",
        "untraced-callers ~> mail",
      ]);
    });

    it("isn't joined to what its own service sent later, or to another trace's or no parent", () => {
      const own = drawn(sender("p", undefined, { service: "mailer", at: [35, 36] }), taker("mailer", "mail"));
      expect(own.lines).toContain("untraced-callers ~> mail");
      // "undefined" as a parent's id is a text like any other.
      const text = zipkin([sender("p"), taker("mailer", "mail", { parent: undefined })]).replace(
        /"parentId":"[^"]*"/,
        '"parentId":"undefined"',
      );
      expect(lines(imported(text).diagram)).toContain("orders ~> rabbitmq-queue");
    });
  });

  describe("a consumer beside a send, under a parent that is in the file", () => {
    const under = (over: Partial<BraveSpan>): BraveSpan => ({
      service: "orders",
      id: "p",
      parent: "a",
      kind: "PRODUCER",
      remote: "rabbitmq",
      at: [5, 6],
      ...over,
    });
    const taken: BraveSpan = {
      ...under({ service: "mailer", id: "c", kind: "CONSUMER", at: [30, 40] }),
      tags: { "rabbit.queue": "mail" },
    };
    const drawn = (...spans: BraveSpan[]) =>
      lines(imported(zipkin([{ service: "orders", id: "a", kind: "SERVER", at: [0, 50] }, ...spans])).diagram).filter(
        (l) => l !== "users -> orders",
      );
    const apart = ["mail ~> mailer", "orders ~> rabbitmq-queue", "untraced-callers ~> mail"];

    it("is joined to the only one that fits, also when others don't", () => {
      const joined = ["mail ~> mailer", "orders ~> mail"];
      expect(drawn(under({}), taken)).toEqual(joined);
      const kafka = under({ id: "k", remote: "kafka", tags: { "kafka.topic": "audit" } });
      expect(drawn(under({}), kafka, taken)).toEqual([...joined.slice(0, 1), "orders ~> audit", "orders ~> mail"]);
      // One that names no topic differs by its broker alone.
      const unnamed = drawn(under({}), under({ id: "k", remote: "kafka" }), taken);
      expect(unnamed).toHaveLength(3);
      expect(unnamed).toEqual(expect.arrayContaining(joined));
    });

    it("isn't joined between two that fit, or to one sent after it was taken", () => {
      expect(drawn(under({}), under({ id: "q", at: [7, 8] }), taken)).toEqual([apart[0], `${apart[1]} [×2]`, apart[2]]);
      expect(drawn(under({ at: [35, 36] }), taken)).toEqual(apart);
    });

    it("isn't joined to its own service's send, or to another broker's", () => {
      expect(drawn(under({ service: "mailer" }), taken)).toEqual(
        expect.arrayContaining(["mailer ~> rabbitmq-queue", "untraced-callers ~> mail"]),
      );
      const other = drawn(under({ remote: "kafka" }), taken);
      expect(other).toHaveLength(3);
      expect(other).toEqual(expect.arrayContaining(["mail ~> mailer", "untraced-callers ~> mail"]));
      expect(other).not.toContain("orders ~> mail");
    });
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

  it("a database's own name says more than a query, and one without a name is called by its product", () => {
    const { diagram } = imported(
      jaeger([
        { service: "web", id: "a", tags: { "span.kind": "server" } },
        { service: "mysql", id: "b", parent: "a", tags: { "span.kind": "client", "sql.query": "x" } },
        {
          service: "web",
          id: "c",
          parent: "a",
          tags: { "span.kind": "client", "sql.query": "x", "peer.service": "postgres-8f14e45fceea167a" },
        },
      ]),
    );
    expect(node(diagram, "mysql")?.stencil).toBe("mysql");
    expect(diagram.nodes.map((n) => [n.label, n.stencil])).toContainEqual(["PostgreSQL", "postgres"]);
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

  it("reads around more lines cut off than it reads, and exports written in different ways in one file", () => {
    const rows = fixture("collector.jsonl").trim().split("\n");
    const cut = [200, 210, 220, 230, 240].map((at) => rows[1].slice(at));
    const { diagram, report } = imported([...cut, ...rows].join("\n"));
    expect(node(diagram, "carts")).toBeDefined();
    expect(report.unread.map((r) => formatImportMessage(r.reason))).toEqual(["5 parts aren't valid JSON (cut off?)"]);
    const [a, b] = ["web", "stock"].map((service) => otlp([{ service, id: service, at: [0, 10] }]));
    const spread = JSON.stringify(JSON.parse(b), null, 2);
    for (const text of [`${a}\n${spread}`, `${spread}\n${a}`, `${spread}\n${spread}\n${a}`, `${a}${b}`]) {
      const both = imported(text);
      expect(both.diagram.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["web", "stock"]));
      expect(both.report.unread).toEqual([]);
    }
  });

  it("a size limit that's told as it is", async () => {
    const text = `{"resourceSpans":[${" ".repeat(LIMITS.maxTextChars)}]}`;
    expect(await importText(text)).toEqual({
      ok: false,
      error: "it's over 8 MB. Export fewer traces or a shorter time.",
    });
  });

  it("more services than the report lists are counted", () => {
    const spans = Array.from({ length: 230 }, (_, i): TestSpan => ({
      service: `s${i}`,
      trace: `${i}`,
      id: "a",
      at: [0, 10],
    }));
    const { report } = imported(otlp(spans));
    expect([report.measured!.length, report.measuredMore]).toEqual([200, 30]);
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

it("marks a relationship it inferred: corrected, the calls are Requests again", () => {
  const { diagram } = imported(
    otlp([
      { id: "a", service: "api", at: [0, 100] },
      {
        id: "b",
        parent: "a",
        service: "api",
        kind: "client",
        at: [10, 40],
        values: { "server.address": "legacy-vault", "http.request.method": "GET" },
      },
    ]),
  );
  const read = diagram.edges.find((e) => e.to === "legacy-vault")!;
  expect(read).toMatchObject({ kind: "sync", relation: "secret", relationOrigin: "inferred" });
  expect(reinferRelations(diagram.edges, () => "generic.service", new Set(["legacy-vault"]))).toEqual([
    expect.objectContaining({ id: read.id, to: "flow" }),
  ]);
  // What carries traffic needs no mark.
  expect(diagram.edges.filter((e) => !e.relation && e.relationOrigin)).toEqual([]);
});
