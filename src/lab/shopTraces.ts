import { prng } from "./generators";

// A made-up online shop's traces, as OpenTelemetry's exporters write them: for the Lab and the tests of the import from
// traces. Deterministic, so the measured numbers are known: `expected` in graph.test.ts repeats them.

interface Attribute {
  key: string;
  value: { stringValue: string } | { intValue: string };
}
interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  traceState?: string;
  attributes: Attribute[];
  links?: { traceId: string; spanId: string }[];
  status: { code?: number };
}

const attributes = (values: Record<string, string | number>): Attribute[] =>
  Object.entries(values).map(([key, v]) => ({
    key,
    value: typeof v === "number" ? { intValue: String(v) } : { stringValue: v },
  }));

const LANGUAGES: Record<string, string> = {
  storefront: "nodejs",
  catalog: "go",
  orders: "java",
  payments: "dotnet",
  mailer: "python",
};

/**
 * `requests` visits, spread evenly over `seconds`: seven in ten look at a product, the rest check out. `traceState`
 * goes on every span ("ot=th:c" keeps one trace in four).
 */
export function shopTraces({
  requests = 600,
  seconds = 60,
  traceState,
}: { requests?: number; seconds?: number; traceState?: string } = {}): string {
  const random = prng(7);
  const spans = new Map<string, OtlpSpan[]>(Object.keys(LANGUAGES).map((s) => [s, []]));
  const epoch = 1_790_000_000_000;
  let ids = 0;
  const hex = (n: number, length: number) => n.toString(16).padStart(length, "0");
  const nanos = (ms: number) => `${Math.round((epoch + ms) * 1000)}000`;
  const span = (
    service: string,
    trace: string,
    up: OtlpSpan | undefined,
    kind: number,
    name: string,
    from: number,
    ms: number,
    values: Record<string, string | number> = {},
    failed = false,
  ): OtlpSpan => {
    const s: OtlpSpan = {
      traceId: trace,
      spanId: hex(++ids, 16),
      ...(up ? { parentSpanId: up.spanId } : {}),
      name,
      kind,
      startTimeUnixNano: nanos(from),
      endTimeUnixNano: nanos(from + ms),
      ...(traceState ? { traceState } : {}),
      attributes: attributes(values),
      status: failed ? { code: 2 } : {},
    };
    spans.get(service)!.push(s);
    return s;
  };
  for (let i = 0; i < requests; i++) {
    const at = (i * seconds * 1000) / requests;
    const trace = hex(i + 1, 32);
    const slow = 1 + random();
    if (i % 10 < 7) {
      // 12 ms of its own, around a 30 ms call.
      const page = span("storefront", trace, undefined, 2, "GET /products/{sku}", at, 42, {
        "http.request.method": "GET",
        "http.route": "/products/{sku}",
        "url.path": `/products/${10_000 + i}`,
      });
      const call = span("storefront", trace, page, 3, "GET", at + 6, 30, { "server.address": "catalog" });
      const stock = span("catalog", trace, call, 2, "GET /items/{sku}", at + 8, 26, { "http.route": "/items/{sku}" });
      span("catalog", trace, stock, 3, "GET", at + 9, 2, { "db.system.name": "redis", "server.address": "cache" });
      if (i % 10 < 2)
        span("catalog", trace, stock, 3, "SELECT items", at + 12, 14, {
          "db.system.name": "postgresql",
          "db.namespace": "catalog",
          "server.address": "db.shop.internal",
        });
      continue;
    }
    // One checkout in twenty fails, because Stripe did.
    const failed = i % 200 === 7;
    const page = span(
      "storefront",
      trace,
      undefined,
      2,
      "POST /checkout",
      at,
      300,
      { "http.request.method": "POST", "http.route": "/checkout" },
      failed,
    );
    const call = span("storefront", trace, page, 3, "POST", at + 5, 285, { "server.address": "orders" }, failed);
    const order = span("orders", trace, call, 2, "POST /orders", at + 8, 279, { "http.route": "/orders" }, failed);
    for (let q = 0; q < 3; q++)
      span("orders", trace, order, 3, "INSERT", at + 10 + q * 6, 5, {
        "db.system": "postgresql",
        "db.name": "orders",
        "net.peer.name": "db.shop.internal",
      });
    const pay = span("orders", trace, order, 3, "shop.Payments/Charge", at + 30, 220, { "rpc.system": "grpc" }, failed);
    const charge = span(
      "payments",
      trace,
      pay,
      2,
      "shop.Payments/Charge",
      at + 32,
      214,
      { "rpc.system": "grpc" },
      failed,
    );
    span(
      "payments",
      trace,
      charge,
      3,
      "POST",
      at + 36,
      100 * slow,
      { "http.request.method": "POST", "server.address": "api.stripe.com" },
      failed,
    );
    if (failed) continue;
    const sent = span("orders", trace, order, 4, "send orders.placed", at + 255, 3, {
      "messaging.system": "kafka",
      "messaging.destination.name": "orders.placed",
      "messaging.operation.type": "send",
    });
    const taken = span("mailer", hex(1e9 + i, 32), undefined, 5, "process orders.placed", at + 270, 60, {
      "messaging.system": "kafka",
      "messaging.destination.name": "orders.placed",
      "messaging.operation.type": "process",
      "messaging.consumer.group.name": "mailer",
    });
    taken.links = [{ traceId: sent.traceId, spanId: sent.spanId }];
  }
  return JSON.stringify({
    resourceSpans: [...spans].map(([service, list]) => ({
      resource: {
        attributes: attributes({
          "service.name": service,
          "telemetry.sdk.language": LANGUAGES[service],
          "service.instance.id": `${service}-1`,
        }),
      },
      scopeSpans: [{ scope: { name: "shop" }, spans: list }],
    })),
  });
}
