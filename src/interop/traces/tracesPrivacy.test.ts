import { describe, expect, it, vi } from "vitest";
import { fixture, notes, otlp, T, type TestSpan, type Values } from "../../test/traceFixtures";
import { importText } from "../formats";
import { formatImportMessage } from "../ui/importMessages";
import { graphToDiagram } from "../infra/map";
import { readTraces } from "./graph";
import { importTraces } from "./import";
import { operationOf, safeHost, safeName, safeService } from "./names";
import { ATTRIBUTES } from "./spans";

// What must never come out of a trace: planted in every field that's read, in every format.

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

  /** Shaped like a payment key, and made up. In parts, so that nothing scanning the code takes it for a real one. */
  const KEY = ["sk", "live", "AbCdEfGhIjKlMnOpQrStUvWx"].join("_");
  /** What may turn up in a name by mistake, and what of it would show that it came through. */
  const HOSTILE: [value: string, ...tells: string[]][] = [
    ["jane.doe@example.org", "jane", "example.org"],
    ["4111111111111111", "4111"],
    ["4111-1111 1111_1111", "4111", "1111"],
    ["203.0.113.7", "203", "113"],
    ["203.0.113.7.nip.io", "203", "113"],
    ["ec2-203-0-113-7.compute-1.amazonaws.com", "203", "113"],
    ["2001:db8::1", "2001", "db8"],
    ["https://jane.doe:hunter2@203.0.113.7/customers/Ada-Lovelace?card=4111", "jane", "hunter2", "203", "ada", "4111"],
    [KEY, "sk_live", "abcdef"],
    [`orders.${KEY}`, "sk_live", "abcdef"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJqYW5lIn0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r", "eyj", "dbjft", "uhbuju"],
    ["Bearer mySecretToken", "mysecret"],
    ["/customers/Ada-Lovelace/orders/42", "ada", "lovelace"],
    ["customers/Ada-Lovelace", "ada", "lovelace"],
    ["GET /customers/Ada-Lovelace/orders/{id}", "ada", "lovelace"],
    ["GET /users/:jane.doe@example.org", "jane", "example.org"],
    ["/pay/{4111111111111111}", "4111"],
    ["/host/*203.0.113.7", "203", "113"],
    ["SELECT name FROM people WHERE id = 7", "people"],
  ];
  /** Everything that comes out: the diagram, the report as it's kept and as it's read, or the error. */
  const comesOut = (text: string): string => {
    try {
      // Everything but the layout, which adds no text and takes nearly all the time.
      const outcome = graphToDiagram(readTraces([{ name: "traces.json", text }]));
      const r = outcome.report;
      const rows = [...r.notDrawn, ...r.unread].flatMap((l) => [l.name, l.reason]).map(formatImportMessage);
      return JSON.stringify([outcome, formatImportMessage(r.summary), notes(r), rows]).toLowerCase();
    } catch (err) {
      return String(err).toLowerCase();
    }
  };
  const leaks = (where: string, text: (value: string) => string) =>
    HOSTILE.flatMap(([value, ...tells]) => {
      const all = comesOut(text(value));
      return tells.filter((tell) => all.includes(tell)).map((tell) => `${where}: ${tell} of ${value}`);
    });

  it.each(["shop.otlp.json", "collector.jsonl", "shop.tempo.json", "shop.jaeger.json", "shop.zipkin.json"])(
    "%s: whatever text a file holds, nothing personal in it comes out",
    (name) => {
      const file = fixture(name)
        .split(name.endsWith("l") ? "\n" : "\u0000")
        .filter((line) => line.trim())
        .map((line): unknown => JSON.parse(line));
      /** Texts by what they're called: a key, and for an attribute its name. */
      const places = new Set<string>();
      const walk = (v: unknown, place: string, plant?: { at: string; value: string }): unknown => {
        if (typeof v === "string") {
          places.add(place);
          return plant?.at === place ? plant.value : v;
        }
        if (Array.isArray(v)) return v.map((item) => walk(item, place, plant));
        if (!v || typeof v !== "object") return v;
        const attribute = "key" in v && typeof v.key === "string" ? v.key : undefined;
        return Object.fromEntries(
          Object.entries(v).map(([key, item]) => [
            key,
            walk(item, attribute && key !== "key" ? `${attribute} ${key}` : key, plant),
          ]),
        );
      };
      walk(file, "");
      expect(places.size).toBeGreaterThan(8);
      const found = [...places].flatMap((at) =>
        leaks(at, (value) => file.map((v) => JSON.stringify(walk(v, "", { at, value }))).join("\n")),
      );
      expect(found).toEqual([]);
    },
    60_000,
  );

  it("nor in any attribute that's read, on any kind of span, for any kind of call", () => {
    const kinds: [NonNullable<TestSpan["kind"]>, Values][] = [
      ["server", { "http.request.method": "GET" }],
      ["server", { "rpc.system": "grpc" }],
      ["client", {}],
      ["client", { "db.system": "mysql" }],
      ["client", { "rpc.system": "aws-api" }],
      ["producer", { "messaging.system": "kafka" }],
      ["producer", {}],
      ["consumer", { "messaging.system": "rabbitmq" }],
    ];
    const file = (key: string, value: string) =>
      otlp([
        { service: "web", id: "a", at: [0, 100], resource: { [key]: value } },
        ...kinds.map(([kind, values], i): TestSpan => ({
          service: `s${i}`,
          id: `k${i}`,
          parent: "a",
          kind,
          name: value,
          at: [10, 20],
          values: { ...values, [key]: value },
        })),
      ]);
    expect(ATTRIBUTES).toContain("rpc.service");
    expect(ATTRIBUTES.flatMap((key) => leaks(key, (value) => file(key, value)))).toEqual([]);
  }, 60_000);

  it("a route keeps the parameters that are identifiers, a span's name is never a template", () => {
    const route = (r: string) => operationOf({ method: "GET", route: r });
    expect(route("/orders/{orderId:int}/items/<int:pk>/:sku?/*rest")).toBe(
      "GET /orders/{orderId}/items/<pk>/:sku/*rest",
    );
    expect(route("/v1/[slug]/{name}.json")).toBe("GET /v1/[slug]/{name}.json");
    expect(route("/users/:jane.doe@example.org")).toBe("GET /users/{id}");
    expect(route("/pay/{4111111111111111}")).toBe("GET /pay/{id}");
    expect(route("/host/*203.0.113.7")).toBe("GET /host/{id}");
    expect(route("/customers/Ada-Lovelace")).toBe("GET /customers/{id}");
    expect(operationOf({ name: "GET /customers/Ada-Lovelace/orders/{id}" })).toBe("GET /customers/…");
    expect(operationOf({ name: "GET /products/{id}" })).toBe("GET /products/…");
  });

  it("an address is found anywhere in a host, and names keep their plain shape", () => {
    expect(safeHost("203.0.113.7.nip.io")).toBe("{id}.nip.io");
    expect(safeHost("ec2-10-0-1-2.compute-1.amazonaws.com")).toBe("ec2-{id}.compute-1.amazonaws.com");
    expect(safeHost("jane.doe@example.org")).toBeUndefined();
    for (const name of [
      "orders-api",
      "PaymentsAuthorizationService",
      "Shop::Orders",
      "k8s-events.v2",
      "Order Service",
      "getUserByIdOrNull",
      "Bestellungen Köln",
      "заказы",
      "orders.{region}",
    ])
      expect(safeName(name)).toBe(name);
    expect(safeService("yelp_main/api_proxy")).toBe("yelp_main/api_proxy");
    expect(safeName("persistent://shop/default/orders")).toBe("orders");
    expect(safeName("projects/shop/topics/orders")).toBe("orders");
    expect(safeName("orders-7d9f8b6c5-x2x9k")).toBe("orders-{id}");
  });
});
