import { t as tr } from "../../i18n";
import { ImportError, isMap, list, own } from "../infra/yaml";
import type { SourceFile } from "../infra/compose";
import { isHealthCheck, operationOf, safeHost, safeName } from "./names";
import { databaseOfPeer } from "./products";

// Trace files → spans (docs/research/trace-import.md § Formats). OTLP JSON (one object, an array, or one per line),
// Tempo, Jaeger and Zipkin v2 all end as the same small Span. Attributes are read against a list of the ones the
// diagram needs; nothing else is copied, so a URL, an SQL text or a user's id never leaves this module.

export type SpanKind = "internal" | "server" | "client" | "producer" | "consumer";

export interface Service {
  name?: string;
  namespace?: string;
  language?: string;
  platform?: string;
}

export interface Span {
  trace: string;
  id: string;
  parent?: string;
  /** Spans this one continues, as `trace\u0000id`. */
  links: string[];
  /** An index in TraceFile.services. */
  service: number;
  /** service.instance.id (or the pod, or the host): counted, never shown. */
  instance?: string;
  kind: SpanKind;
  /** Milliseconds. */
  start: number;
  end: number;
  error: boolean;
  /** Zipkin: this server half shares its id with the client's half. */
  shared: boolean;
  health: boolean;
  operation?: string;
  db?: { system: string; name?: string };
  messaging?: {
    system: string;
    destination?: string;
    action?: "send" | "receive" | "process" | "settle";
    group?: string;
    subscription?: boolean;
    count: number;
  };
  /** An AWS SDK call's service ("S3"). */
  aws?: string;
  peer?: string;
  host?: string;
  /** The probability this span was kept with, when the trace says so. */
  probability?: number;
}

export interface TraceFile {
  spans: Span[];
  services: Service[];
  formats: Set<string>;
  /** Spans listed twice. */
  duplicates: number;
  /** Spans without an id or times. */
  broken: number;
  /** Lines (or parts) that aren't JSON. */
  badParts: { file: string; count: number }[];
  /** Files that hold no traces. */
  otherFiles: string[];
  metrics: number;
  logs: number;
}

type Field =
  | "service"
  | "namespace"
  | "language"
  | "platform"
  | "instance"
  | "kind"
  | "error"
  | "errorFlag"
  | "status"
  | "method"
  | "route"
  | "path"
  | "db"
  | "dbName"
  | "msg"
  | "destination"
  | "template"
  | "temporary"
  | "action"
  | "group"
  | "subscription"
  | "batch"
  | "rpc"
  | "rpcService"
  | "peer"
  | "host"
  | "url"
  | "tracestate"
  | "probability"
  | "sampler"
  | "samplerParam";

/** The attributes read, by field, the newest name first. An attribute that isn't here is never looked at. */
const NAMES: Record<Field, string[]> = {
  service: ["service.name"],
  namespace: ["service.namespace", "k8s.namespace.name"],
  language: ["telemetry.sdk.language"],
  platform: ["cloud.platform"],
  instance: ["service.instance.id", "k8s.pod.name", "container.id", "host.name", "hostname"],
  kind: ["span.kind"],
  error: ["otel.status_code"],
  errorFlag: ["error"],
  status: ["http.response.status_code", "http.status_code"],
  method: ["http.request.method", "http.method"],
  route: ["http.route"],
  path: ["url.path", "http.target", "http.path"],
  db: ["db.system.name", "db.system", "db.type"],
  dbName: ["db.namespace", "db.name", "db.instance", "cassandra.keyspace"],
  msg: ["messaging.system.name", "messaging.system"],
  // The rest are Brave's (Zipkin). A queue says more than the exchange before it; with the default exchange (its name is
  // empty) the routing key is the queue.
  destination: [
    "messaging.destination.name",
    "messaging.destination",
    "message_bus.destination",
    "kafka.topic",
    "rabbit.queue",
    "rabbit.exchange",
    "rabbit.routing_key",
    "jms.queue",
    "jms.topic",
  ],
  template: ["messaging.destination.template"],
  temporary: ["messaging.destination.temporary", "messaging.destination.anonymous", "messaging.temp_destination"],
  action: ["messaging.operation.type", "messaging.operation", "messaging.operation.name"],
  group: [
    "messaging.consumer.group.name",
    "messaging.kafka.consumer.group",
    "messaging.eventhubs.consumer.group",
    "messaging.rocketmq.client_group",
  ],
  subscription: ["messaging.destination.subscription.name", "messaging.servicebus.destination.subscription_name"],
  batch: ["messaging.batch.message_count"],
  rpc: ["rpc.system.name", "rpc.system"],
  rpcService: ["rpc.service"],
  peer: ["service.peer.name", "peer.service"],
  host: ["server.address", "net.peer.name", "peer.hostname", "net.sock.peer.name", "http.host", "peer.address"],
  url: ["url.full", "http.url"],
  tracestate: ["w3c.tracestate"],
  probability: ["sampling.probability"],
  sampler: ["sampler.type"],
  samplerParam: ["sampler.param"],
};
const FIELD = new Map<string, [Field, number]>(
  Object.entries(NAMES).flatMap(([field, names]) =>
    names.map((name, rank) => [name, [field as Field, rank]] as [string, [Field, number]]),
  ),
);

/**
 * Attributes whose being there says which product was called. Older instrumentation has no attribute for it. The value
 * (a query, a key) is never read.
 */
const SAYS = new Map<string, [Field, string]>([
  ["sql.query", ["db", "sql"]],
  ["cql.query", ["db", "cassandra"]],
  ["cassandra.query", ["db", "cassandra"]],
  ["cassandra.keyspace", ["db", "cassandra"]],
  ["mongodb.collection", ["db", "mongodb"]],
  ["redis.command", ["db", "redis"]],
  ["kafka.topic", ["msg", "kafka"]],
  ["rabbit.queue", ["msg", "rabbitmq"]],
  ["rabbit.exchange", ["msg", "rabbitmq"]],
  ["rabbit.routing_key", ["msg", "rabbitmq"]],
  ["jms.queue", ["msg", "jms"]],
  ["jms.topic", ["msg", "jms.topic"]],
]);

type Values = Partial<Record<Field, string>>;

const text = (v: unknown): string | undefined =>
  typeof v === "string" ? v.slice(0, 2_048) : typeof v === "number" || typeof v === "boolean" ? String(v) : undefined;

/** The wanted attributes of a `[key, value]` list. */
class Reader {
  readonly values: Values = {};
  private readonly ranks: Partial<Record<Field, number>> = {};
  take(key: unknown, value: () => unknown): void {
    if (typeof key !== "string") return;
    const says = SAYS.get(key);
    if (says && this.ranks[says[0]] === undefined) {
      this.values[says[0]] = says[1];
      this.ranks[says[0]] = Infinity;
    }
    const field = FIELD.get(key);
    const rank = field && this.ranks[field[0]];
    if (!field || (rank !== undefined && rank <= field[1])) return;
    const v = text(value());
    if (v === undefined || v === "") return;
    this.values[field[0]] = v;
    this.ranks[field[0]] = field[1];
  }
}

/** OTLP attributes: `{ key, value: { stringValue | intValue | … } }`. */
function otlpValues(attributes: unknown): Values {
  const r = new Reader();
  for (const a of list(attributes))
    r.take(own(a, "key"), () => {
      const v = own(a, "value");
      return own(v, "stringValue") ?? own(v, "intValue") ?? own(v, "doubleValue") ?? own(v, "boolValue");
    });
  return r.values;
}

/** Jaeger tags: `{ key, type, value }`. */
function jaegerValues(...tags: unknown[]): Values {
  const r = new Reader();
  for (const tag of tags.flatMap(list)) r.take(own(tag, "key"), () => own(tag, "value"));
  return r.values;
}

/** The sampling probability in a tracestate's `ot=th:…` (OpenTelemetry's tracestate handling). */
export function tracestateProbability(state: string | undefined): number | undefined {
  const ot = state
    ?.split(",")
    .map((m) => m.trim())
    .find((m) => m.startsWith("ot="));
  const th = ot && /(?:^ot=|;)th:([0-9a-f]{1,14})(?:;|$)/.exec(ot)?.[1];
  return th ? 1 - parseInt(th.padEnd(14, "0"), 16) / 2 ** 56 : undefined;
}

function probabilityOf(v: Values): number | undefined {
  const p =
    tracestateProbability(v.tracestate) ??
    (v.probability !== undefined ? Number(v.probability) : undefined) ??
    (v.sampler === "probabilistic" ? Number(v.samplerParam) : undefined) ??
    (v.sampler === "const" && (v.samplerParam === "true" || v.samplerParam === "1") ? 1 : undefined);
  return p !== undefined && p > 0 && p <= 1 ? p : undefined;
}

const ACTIONS: [RegExp, NonNullable<NonNullable<Span["messaging"]>["action"]>][] = [
  [/^(?:send|publish|create|enqueue|produce)/i, "send"],
  [/^(?:receive|poll|consume_batch|dequeue)/i, "receive"],
  [/^(?:process|deliver|consume|handle)/i, "process"],
  [/^(?:settle|ack|nack|commit|complete|abandon|delete|reject)/i, "settle"],
];

const KINDS: SpanKind[] = ["internal", "internal", "server", "client", "producer", "consumer"];
/** 3, "3", "SPAN_KIND_CLIENT", "CLIENT", "client". */
function kindOf(v: unknown): SpanKind | undefined {
  if (typeof v === "number" || (typeof v === "string" && /^\d$/.test(v))) return KINDS[Number(v)];
  const name = typeof v === "string" ? v.toLowerCase().replace(/^span_kind_/, "") : "";
  return (KINDS as string[]).includes(name) ? (name as SpanKind) : undefined;
}

/** What every format has in common, from its own names for things. */
interface RawSpan {
  trace: unknown;
  id: unknown;
  parent?: unknown;
  links?: string[];
  name: unknown;
  kind?: SpanKind;
  start: number;
  duration: number;
  error?: boolean;
  shared?: boolean;
  tracestate?: string;
  /** Zipkin names the other side outside the tags. */
  remote?: string;
}

/** Hex ids compare without case; Tempo's base64 ids don't. */
const idText = (v: unknown): string | undefined => {
  if (typeof v !== "string" || !v || v.length > 64) return undefined;
  const id = /^[0-9a-f]+$/i.test(v) ? v.toLowerCase() : v;
  return /^0+$|^A+={0,2}$/.test(id) ? undefined : id;
};
/** Jaeger and Zipkin drop leading zeros of 64-bit ids at times. */
const spanId = (v: unknown) => {
  const id = idText(v);
  return id && /^[0-9a-f]{1,15}$/.test(id) ? id.padStart(16, "0") : id;
};
const linkId = (trace: unknown, id: unknown): string[] => {
  const t = idText(trace);
  const s = spanId(id);
  return t && s ? [`${t}\u0000${s}`] : [];
};

const num = (v: unknown): number =>
  typeof v === "number" ? v : typeof v === "string" && /^\d{1,20}$/.test(v) ? Number(v) : NaN;

class Collector {
  readonly out: TraceFile = {
    spans: [],
    services: [],
    formats: new Set(),
    duplicates: 0,
    broken: 0,
    badParts: [],
    otherFiles: [],
    metrics: 0,
    logs: 0,
  };
  private readonly services = new Map<string, number>();
  private readonly seen = new Set<string>();

  service(v: Values): number {
    // Names that differ in an id only ("report-job-8f14e45f") are one service.
    const name = safeName(v.service);
    const namespace = safeName(v.namespace);
    const key = `${namespace ?? ""}\u0000${name ?? ""}`;
    let at = this.services.get(key);
    if (at === undefined) {
      at = this.out.services.length;
      this.services.set(key, at);
      this.out.services.push({ name, namespace });
    }
    const s = this.out.services[at];
    s.language ??= v.language?.toLowerCase();
    s.platform ??= v.platform?.toLowerCase();
    return at;
  }

  add(raw: RawSpan, service: number, resource: Values, v: Values): void {
    const trace = idText(raw.trace);
    const id = spanId(raw.id);
    if (!trace || !id || !(raw.start > 0) || !(raw.duration >= 0) || !Number.isFinite(raw.duration)) {
      this.out.broken++;
      return;
    }
    const kind = raw.kind ?? kindOf(v.kind) ?? "internal";
    const key = `${trace}\u0000${id}\u0000${service}\u0000${kind}`;
    if (this.seen.has(key)) {
      this.out.duplicates++;
      return;
    }
    this.seen.add(key);
    const parent = spanId(raw.parent);
    const status = Number(v.status);
    const http = {
      method: v.method,
      route: v.route,
      path: v.path,
      name: text(raw.name),
      rpc: !!v.rpc && v.rpc !== "aws-api",
    };
    const span: Span = {
      trace,
      id,
      ...(parent ? { parent } : {}),
      links: raw.links ?? [],
      service,
      instance: resource.instance,
      kind,
      start: raw.start,
      end: raw.start + raw.duration,
      error:
        raw.error === true ||
        v.error?.toUpperCase() === "ERROR" ||
        (v.errorFlag !== undefined && v.errorFlag !== "false") ||
        status >= 500,
      shared: raw.shared === true,
      health: kind !== "client" && isHealthCheck(http),
      probability: probabilityOf({ ...v, tracestate: raw.tracestate ?? v.tracestate }),
    };
    if (!span.health && (kind === "server" || kind === "client" || kind === "internal") && !v.db && !v.msg)
      span.operation = operationOf(http);
    const peer = safeName(v.peer ?? raw.remote);
    if (v.db) {
      span.db = { system: v.db.toLowerCase(), name: safeName(v.dbName) };
      // Only SQL, or no database name: the peer may say more.
      const from = peer ? databaseOfPeer(peer) : {};
      if (/^(?:other_)?sql$/.test(span.db.system) && from.system) span.db.system = from.system;
      if (!v.dbName && !v.host && (!from.system || from.system === span.db.system)) span.db.name = from.name;
    }
    if (v.msg || v.destination) {
      const batch = Number(v.batch);
      span.messaging = {
        system: (v.msg ?? "").toLowerCase(),
        destination: v.temporary === "true" ? undefined : safeName(v.template ?? v.destination),
        action: ACTIONS.find(([re]) => re.test(v.action ?? ""))?.[1],
        group: safeName(v.group ?? v.subscription),
        subscription: v.subscription !== undefined,
        count: batch >= 1 && batch <= 1e6 ? Math.floor(batch) : 1,
      };
    }
    if (kind !== "server") {
      if (v.rpc === "aws-api") span.aws = v.rpcService?.toLowerCase();
      span.peer = peer;
      span.host = safeHost(v.host) ?? safeHost(v.url);
    }
    this.out.spans.push(span);
  }

  /** A `resourceSpans` list (or Tempo's `batches`). */
  otlp(resourceSpans: unknown, format: string): void {
    this.out.formats.add(format);
    for (const rs of list(resourceSpans)) {
      const resource = otlpValues(own(own(rs, "resource"), "attributes"));
      const service = this.service(resource);
      for (const scope of [...list(own(rs, "scopeSpans")), ...list(own(rs, "instrumentationLibrarySpans"))])
        for (const s of list(own(scope, "spans"))) {
          const start = num(own(s, "startTimeUnixNano")) / 1e6;
          const code = own(own(s, "status"), "code");
          this.add(
            {
              trace: own(s, "traceId"),
              id: own(s, "spanId"),
              parent: own(s, "parentSpanId"),
              links: list(own(s, "links")).flatMap((l) => linkId(own(l, "traceId"), own(l, "spanId"))),
              name: own(s, "name"),
              kind: kindOf(own(s, "kind")),
              start,
              // A clock set back while the span ran.
              duration: Math.max(0, num(own(s, "endTimeUnixNano")) / 1e6 - start),
              error: code === 2 || code === "2" || code === "STATUS_CODE_ERROR",
              tracestate: text(own(s, "traceState")),
            },
            service,
            resource,
            otlpValues(own(s, "attributes")),
          );
        }
    }
  }

  jaeger(trace: unknown): void {
    this.out.formats.add("Jaeger");
    const processes = own(trace, "processes");
    const known = new Map<unknown, { service: number; values: Values }>();
    const process = (p: unknown) => {
      const values = jaegerValues(own(p, "tags"));
      values.service = text(own(p, "serviceName")) ?? values.service;
      return { service: this.service(values), values };
    };
    for (const s of list(own(trace, "spans"))) {
      const pid = own(s, "processID");
      let from = known.get(pid);
      if (!from) {
        from = process(own(s, "process") ?? (typeof pid === "string" ? own(processes, pid) : undefined));
        if (pid !== undefined) known.set(pid, from);
      }
      const traceId = own(s, "traceID");
      const refs = list(own(s, "references"));
      const inTrace = (r: unknown) => idText(own(r, "traceID")) === idText(traceId);
      const parent =
        refs.find((r) => own(r, "refType") === "CHILD_OF" && inTrace(r)) ??
        refs.find((r) => own(r, "refType") === "FOLLOWS_FROM" && inTrace(r));
      this.add(
        {
          trace: traceId,
          id: own(s, "spanID"),
          parent: own(parent, "spanID") ?? own(s, "parentSpanID"),
          links: refs.filter((r) => r !== parent).flatMap((r) => linkId(own(r, "traceID"), own(r, "spanID"))),
          name: own(s, "operationName"),
          start: num(own(s, "startTime")) / 1e3,
          duration: num(own(s, "duration")) / 1e3,
        },
        from.service,
        from.values,
        jaegerValues(own(s, "tags")),
      );
    }
  }

  zipkin(spans: unknown[]): void {
    this.out.formats.add("Zipkin");
    for (const s of spans) {
      const r = new Reader();
      const tags = own(s, "tags");
      if (isMap(tags)) for (const key of Object.keys(tags)) r.take(key, () => tags[key]);
      const v = r.values;
      // An `error` tag says what went wrong; that it's there is enough.
      if (isMap(tags) && Object.hasOwn(tags, "error")) v.errorFlag = tags.error === "false" ? "false" : "true";
      const local = own(s, "localEndpoint");
      const resource: Values = { ...v, service: text(own(local, "serviceName")) ?? v.service };
      this.add(
        {
          trace: own(s, "traceId"),
          id: own(s, "id"),
          parent: own(s, "parentId"),
          name: own(s, "name"),
          kind: kindOf(own(s, "kind")),
          start: num(own(s, "timestamp")) / 1e3,
          duration: num(own(s, "duration") ?? 0) / 1e3,
          shared: own(s, "shared") === true,
          remote: text(own(own(s, "remoteEndpoint"), "serviceName")),
        },
        this.service(resource),
        resource,
        v,
      );
    }
  }

  /** One JSON value: an export, a list of them, or an API's answer around one. False when it holds no telemetry. */
  value(v: unknown, depth = 0): boolean {
    if (depth > 4) return false;
    if (Array.isArray(v)) {
      if (v.some((s) => isMap(s) && typeof own(s, "traceId") === "string" && typeof own(s, "id") === "string")) {
        this.zipkin(v);
        return true;
      }
      return v.map((item) => this.value(item, depth + 1)).some(Boolean);
    }
    if (!isMap(v)) return false;
    let found = false;
    if (Array.isArray(own(v, "resourceSpans"))) {
      this.otlp(v.resourceSpans, "OpenTelemetry");
      found = true;
    }
    if (Array.isArray(own(v, "batches"))) {
      this.otlp(v.batches, "Tempo");
      found = true;
    }
    if (Array.isArray(own(v, "spans")) && (own(v, "traceID") !== undefined || isMap(own(v, "processes")))) {
      this.jaeger(v);
      found = true;
    }
    for (const [key, count] of [
      ["resourceMetrics", "metrics"],
      ["resourceLogs", "logs"],
    ] as const)
      if (Array.isArray(own(v, key))) {
        this.out[count] += list(v[key]).length;
        found = true;
      }
    for (const key of ["data", "trace", "traces", "result", "results"])
      if (typeof own(v, key) === "object" && this.value(v[key], depth + 1)) found = true;
    return found;
  }
}

/** Every top-level JSON value in `source`, when it isn't one: a value per line, or values one after another. */
function* parts(source: string): Generator<string> {
  const lines = source.split(/\r?\n/).filter((l) => l.trim());
  // A log's first line may be cut off, so the first few are tried. Otherwise the values are found by their braces.
  const whole = (line: string) => {
    try {
      const v: unknown = JSON.parse(line);
      return isMap(v) && Object.keys(v).length > 0;
    } catch {
      return false;
    }
  };
  if (lines.length > 1 && lines.slice(0, 3).some(whole)) return yield* lines;
  let depth = 0;
  let from = -1;
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (quoted) {
      if (c === 92) i++;
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 123 || c === 91) {
      if (!depth++) from = i;
    } else if ((c === 125 || c === 93) && depth && !--depth) yield source.slice(from, i + 1);
  }
  if (depth) yield source.slice(from);
}

/** The spans in some files. Throws ImportError when there are none; never quotes what it read. */
export function readSpans(files: readonly SourceFile[]): TraceFile {
  const c = new Collector();
  for (const file of files) {
    const source = file.text.replace(/^\uFEFF/, "").trim();
    let found = false;
    let bad = 0;
    try {
      // JSON.parse quotes the text in its error, so the error is never passed on.
      found = c.value(JSON.parse(source));
    } catch {
      for (const part of parts(source))
        try {
          if (c.value(JSON.parse(part))) found = true;
        } catch {
          bad++;
        }
    }
    if (bad) c.out.badParts.push({ file: file.name, count: bad });
    if (!found) c.out.otherFiles.push(file.name);
  }
  if (!c.out.spans.length)
    throw new ImportError(
      c.out.broken
        ? tr("importDetail.tracesNoUsableSpans")
        : c.out.metrics || c.out.logs
          ? tr("importDetail.tracesOnlyMetricsOrLogs")
          : c.out.badParts.length && c.out.otherFiles.length
            ? tr("importDetail.tracesNotJson")
            : tr("importDetail.tracesNoSpans"),
    );
  return c.out;
}
