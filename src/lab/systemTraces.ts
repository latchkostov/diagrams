import { prng } from "./generators";

// Traces of any small made-up system, as OpenTelemetry's exporters write them: a tree of calls, repeated. For the tests
// and the Lab's preview of newer traces on the same diagram. Deterministic: the same `seed` gives the same file.

export interface Call {
  /** A service, or for a store its product: "postgresql", "redis". */
  to: string;
  /** Its own time in ms, around the calls it makes. */
  ms?: number;
  /** The database's name. The call is to a store, and leaves no trace of its own there. */
  db?: string;
  /** The host of a service outside, which leaves no trace of its own. */
  host?: string;
  /** Only in this share of the requests. */
  share?: number;
  /** So many calls for each request. */
  times?: number;
  /** The share of calls that fail. */
  fails?: number;
  calls?: Call[];
}

export interface TracedSystem {
  entry: Call;
  requests?: number;
  seconds?: number;
  seed?: number;
  /** On every span: "ot=th:0" says that nothing was left out. */
  traceState?: string;
  namespaces?: Record<string, string>;
  /** How far a time is from its mean at most, as a share of it. */
  spread?: number;
  /** When the first request came, in ms since 1970. */
  from?: number;
}

export function systemTraces({
  entry,
  requests = 1200,
  seconds = 60,
  seed = 1,
  traceState = "ot=th:0",
  namespaces = {},
  spread = 0.2,
  from: epoch = 1_790_000_000_000,
}: TracedSystem): string {
  const random = prng(seed);
  const spans = new Map<string, unknown[]>();
  let ids = 0;
  const hex = (n: number, length: number) => n.toString(16).padStart(length, "0");
  const nanos = (ms: number) => `${Math.round((epoch + ms) * 1000)}000`;
  const attributes = (values: Record<string, string>) =>
    Object.entries(values).map(([key, stringValue]) => ({ key, value: { stringValue } }));
  const span = (
    service: string,
    trace: string,
    up: string | undefined,
    kind: number,
    from: number,
    ms: number,
    values: Record<string, string>,
    failed: boolean,
  ) => {
    const spanId = hex(++ids, 16);
    if (!spans.has(service)) spans.set(service, []);
    spans.get(service)!.push({
      traceId: trace,
      spanId,
      ...(up ? { parentSpanId: up } : {}),
      name: "work",
      kind,
      startTimeUnixNano: nanos(from),
      endTimeUnixNano: nanos(from + ms),
      traceState,
      attributes: attributes(values),
      status: failed ? { code: 2 } : {},
    });
    return spanId;
  };
  /** One call that `service` receives or makes; returns how long it took. */
  const own = (c: Call) => (c.ms ?? 10) * (1 + spread * (2 * random() - 1));
  const lengthOf = (made: Made): number => made.ms + made.calls.reduce((sum, c) => sum + lengthOf(c) + 1, 0);
  interface Made {
    c: Call;
    ms: number;
    failed: boolean;
    calls: Made[];
  }
  const make = (c: Call): Made => ({
    c,
    ms: own(c),
    failed: random() < (c.fails ?? 0),
    calls: (c.calls ?? []).flatMap((call) =>
      random() < (call.share ?? 1) ? Array.from({ length: call.times ?? 1 }, () => make(call)) : [],
    ),
  });
  const write = (made: Made, trace: string, up: string | undefined, at: number) => {
    const id = span(made.c.to, trace, up, 2, at, lengthOf(made), { "http.route": "/work" }, made.failed);
    let next = at + made.ms / 2;
    for (const call of made.calls) {
      const ms = lengthOf(call);
      const { to, db, host } = call.c;
      const values: Record<string, string> = db
        ? { "db.system.name": to, "db.namespace": db, "server.address": `${db}.internal` }
        : { "server.address": host ?? to };
      const out = span(made.c.to, trace, id, 3, next, ms + 0.5, values, call.failed);
      if (!db && !host) write(call, trace, out, next + 0.2);
      next += ms + 1;
    }
  };
  for (let i = 0; i < requests; i++)
    write(make(entry), hex(seed * 1_000_000 + i + 1, 32), undefined, (i * seconds * 1000) / requests);
  return JSON.stringify({
    resourceSpans: [...spans].map(([service, list]) => ({
      resource: {
        attributes: attributes({
          "service.name": service,
          ...(namespaces[service] ? { "service.namespace": namespaces[service] } : {}),
          "service.instance.id": `${service}-1`,
        }),
      },
      scopeSpans: [{ scope: { name: "made-up" }, spans: list }],
    })),
  });
}

/** A small shop, for a baseline: change a copy of it. */
export const SHOP: Call = {
  to: "storefront",
  ms: 12,
  calls: [
    {
      to: "catalog",
      ms: 20,
      calls: [
        { to: "redis", db: "stock", ms: 1 },
        { to: "postgresql", db: "catalog", ms: 8, share: 0.3 },
      ],
    },
    {
      to: "orders",
      ms: 30,
      share: 0.4,
      fails: 0.02,
      calls: [
        { to: "postgresql", db: "orders", ms: 5, times: 3 },
        { to: "payments", ms: 40, calls: [{ to: "stripe", host: "api.stripe.com", ms: 120 }] },
      ],
    },
  ],
};
