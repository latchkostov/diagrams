import { SIM_LIMITS } from "../../model/simLimits";
import { getStencil } from "../../stencils/registry";
import { inferRelation } from "../../stencils/relations";
import { ImportError } from "../infra/yaml";
import { diagnostic, type ImportComponent, type ImportGraph, type ImportLink, type ImportText } from "../infra/graph";
import type { SourceFile } from "../infra/compose";
import { isOutsideHost, productOf } from "../infra/settings";
import { pickFor } from "../infra/stencils";
import { t as tr } from "../../i18n";
import { ENOUGH, keyOf, measure, percentile, type Call, type Measured, type Target, type Work } from "./measure";
import { readSpans } from "./spans";

// Measured traffic → ImportGraph (docs/research/trace-import.md): the same graph the other infrastructure readers
// build, so stencils, layout, boundaries and the Import report are shared. The names were made safe in spans.ts.

/** db.system.name and the older db.system → stencil. */
const DATABASES: Record<string, string> = {
  postgresql: "postgres",
  postgres: "postgres",
  mysql: "mysql",
  mariadb: "mariadb",
  "microsoft.sql_server": "sqlserver",
  mssql: "sqlserver",
  "oracle.db": "oracle.database",
  oracle: "oracle.database",
  sqlite: "sqlite",
  mongodb: "mongodb",
  redis: "redis.cache",
  valkey: "valkey",
  memcached: "memcached",
  cassandra: "cassandra",
  elasticsearch: "elasticsearch",
  opensearch: "opensearch",
  "aws.dynamodb": "aws.dynamodb",
  dynamodb: "aws.dynamodb",
  "aws.redshift": "aws.redshift",
  redshift: "aws.redshift",
  "azure.cosmosdb": "azure.cosmos-db",
  cosmosdb: "azure.cosmos-db",
  "gcp.spanner": "gcp.spanner",
  spanner: "gcp.spanner",
  clickhouse: "clickhouse",
  influxdb: "influxdb",
  couchbase: "couchbase",
  snowflake: "snowflake",
  bigquery: "gcp.bigquery",
};
const CACHES = new Set(["redis", "valkey", "memcached"]);
/** messaging.system.name and the older messaging.system → stencil. */
const BROKERS: Record<string, string> = {
  kafka: "kafka.topic",
  rabbitmq: "rabbitmq.queue",
  "aws.sqs": "aws.sqs",
  aws_sqs: "aws.sqs",
  sqs: "aws.sqs",
  "aws.sns": "aws.sns",
  sns: "aws.sns",
  "azure.servicebus": "azure.service-bus.queue",
  servicebus: "azure.service-bus.queue",
  "azure.eventhubs": "azure.event-hubs",
  eventhubs: "azure.event-hubs",
  "azure.eventgrid": "azure.event-grid",
  eventgrid: "azure.event-grid",
  azqueues: "azure.storage-queue",
  "gcp.pubsub": "gcp.pubsub",
  gcp_pubsub: "gcp.pubsub",
  pulsar: "pulsar.topic",
  nats: "nats.subject",
  mqtt: "mqtt.broker",
  activemq: "activemq.queue",
  kinesis: "aws.kinesis",
  aws_kinesis: "aws.kinesis",
  redis: "redis.stream",
};
/** rpc.service of an AWS SDK call → stencil. */
const AWS: Record<string, string> = {
  s3: "aws.s3",
  dynamodb: "aws.dynamodb",
  sqs: "aws.sqs",
  sns: "aws.sns",
  kinesis: "aws.kinesis",
  lambda: "aws.lambda",
  sfn: "aws.step-functions",
  "secrets manager": "aws.secrets-manager",
  secretsmanager: "aws.secrets-manager",
  ssm: "aws.parameter-store",
  ses: "aws.ses",
  eventbridge: "aws.eventbridge",
  "bedrock runtime": "aws.bedrock",
};
/** telemetry.sdk.language → stencil. */
const LANGUAGES: Record<string, string> = {
  java: "service.java",
  dotnet: "service.dotnet",
  nodejs: "service.node",
  python: "service.python",
  go: "service.go",
  webjs: "client.browser",
  swift: "client.mobile",
};
const PLATFORMS: Record<string, string> = {
  aws_lambda: "aws.lambda",
  "aws.lambda": "aws.lambda",
  azure_functions: "azure.functions",
  "azure.functions": "azure.functions",
  gcp_cloud_run: "gcp.cloud-run",
  gcp_cloud_functions: "gcp.cloud-functions",
};

/** What sources send when the file is too thin to measure a rate: the app's own default. */
const STAND_IN_RATE = 2;
/** Slower than this, and nobody would see a message: "Imported traffic" plays it faster. */
const VISIBLE_RATE = 1;
/** Calls per request from here on are written on the connection. */
const MANY_CALLS = 1.5;
/** The same outside domain under more names than this is one service ("*.shops.example.com"). */
const MANY_HOSTS = 3;
const DEFAULT_CONCURRENCY = 4;

const USERS = "\u0001users";
const UNTRACED = "\u0001untraced";
const scheduleKey = (service: string) => `\u0001schedule:${service}`;

/** Three figures: more would claim a precision no sample has. */
const round = (n: number) => (n > 0 ? Number(n.toPrecision(3)) : 0);
const clampMs = (ms: number) => Math.min(SIM_LIMITS.timeMs, round(ms));
const clampRate = (rate: number) => Math.min(SIM_LIMITS.ratePerSec, round(rate));
const product = (stencil: string) => getStencil(stencil).label;

/** Databases named with less detail in some spans (no host, no name) join the only one they can be. */
function mergeDatabases(calls: Call[]): void {
  type Db = Extract<Target, { kind: "db" }>;
  const all = [...new Map(calls.flatMap((c) => (c.to.kind === "db" ? [[keyOf(c.to), c.to]] : []))).values()] as Db[];
  // Far more than can be drawn: the import stops at its own limit.
  if (all.length > 1000) return;
  const joins = new Map<string, Db>();
  for (const d of all) {
    if (d.host && d.name) continue;
    const fits = all.filter(
      (o) =>
        o !== d &&
        o.system === d.system &&
        (!d.host || o.host === d.host) &&
        (!d.name || o.name === d.name) &&
        Number(!!o.host) + Number(!!o.name) > Number(!!d.host) + Number(!!d.name),
    );
    if (fits.length === 1) joins.set(keyOf(d), fits[0]);
  }
  for (const c of calls) {
    for (let i = 0; i < 2; i++) c.to = joins.get(keyOf(c.to)) ?? c.to;
  }
}

/** A domain called under many names (one per customer, one per bucket) is one outside service. */
function mergeHosts(calls: Call[]): void {
  const parent = (host: string) => host.split(".").slice(1).join(".");
  const names = new Map<string, Set<string>>();
  for (const { to } of calls)
    if (to.kind === "host" && to.host.split(".").length > 2)
      names.set(parent(to.host), (names.get(parent(to.host)) ?? new Set()).add(to.host));
  for (const c of calls)
    if (c.to.kind === "host" && (names.get(parent(c.to.host))?.size ?? 0) > MANY_HOSTS)
      c.to = { kind: "host", host: `*.${parent(c.to.host)}` };
}

export function readTraces(files: readonly SourceFile[]): ImportGraph {
  const file = readSpans(files);
  const m = measure(file);
  mergeDatabases(m.calls);
  mergeHosts(m.calls);
  const components = new Map<string, ImportComponent>();
  const notes: ImportText[] = [];
  const notDrawn: ImportGraph["notDrawn"] = [];

  // ------------------------------------------------ rates: per second, or the stand-in in the measured proportions
  const drawn = m.services.map((s, i) => ({ ...s, i })).filter((s) => s.work.n > 0);
  if (!drawn.length) throw new ImportError(tr("importDetail.tracesOnlyHealthChecks"));
  const isApp = (s: (typeof drawn)[number]) => stencilFor(s)?.startsWith("client.") === true;
  /** Work that enters the system here, by who brings it. */
  const outsideWork = (s: (typeof drawn)[number]) => {
    const o = s.work.origins;
    return isApp(s) ? s.work.weight : o.users.weight + o.untraced.weight + o.schedule.weight;
  };
  const brokerFeeds = new Map<string, number>();
  const produced = new Set(m.calls.filter((c) => c.to.kind === "broker").map((c) => keyOf(c.to)));
  for (const c of m.calls)
    if (c.from.kind === "broker" && !produced.has(keyOf(c.from)))
      brokerFeeds.set(keyOf(c.from), Math.max(brokerFeeds.get(keyOf(c.from)) ?? 0, c.weight));
  const entering =
    drawn.reduce((sum, s) => sum + outsideWork(s), 0) + [...brokerFeeds.values()].reduce((sum, w) => sum + w, 0);
  const perSec = m.rateMeasured ? 1000 / m.windowMs : STAND_IN_RATE / Math.max(entering, 1e-9);

  // ------------------------------------------------ services
  function stencilFor(s: (typeof drawn)[number]): string | undefined {
    if (s.database && DATABASES[s.database]) return DATABASES[s.database];
    return PLATFORMS[s.platform ?? ""] ?? LANGUAGES[s.language ?? ""];
  }
  const calledBy = new Map<string, number>();
  for (const c of m.calls) calledBy.set(keyOf(c.from), (calledBy.get(keyOf(c.from)) ?? 0) + 1);
  const named = new Map<string, number>();
  for (const s of drawn) named.set(s.name ?? "", (named.get(s.name ?? "") ?? 0) + 1);
  const spaces = [...new Set(drawn.flatMap((s) => (s.namespace ? [s.namespace] : [])))];
  let roomFor = 0;
  for (const s of drawn) {
    const key = keyOf({ kind: "service", service: s.i });
    // Persisted diagram content, not UI copy, as are the sources' names below.
    const label = s.name ?? "Unnamed service";
    const w = s.work;
    const hint = { name: label };
    let stencil = stencilFor(s);
    let guess: ImportComponent["guess"];
    if (!stencil) {
      // A gateway shares requests out evenly in Live, so one that calls several services keeps its measured shares
      // as a service, and the gateway is offered in the report.
      const pick = pickFor({ hint });
      const gateway = "id" in pick && getStencil(pick.id).simRole === "gateway" ? pick.id : undefined;
      stencil = gateway && (calledBy.get(key) ?? 0) <= 1 ? gateway : "generic.service";
      if (gateway && stencil !== gateway) guess = { alternatives: [gateway] };
    }
    const enough = w.n >= ENOUGH;
    const mean = w.ms / w.weight;
    const p95 = enough ? percentile(w.times, 0.95) : undefined;
    const errorRate = enough ? w.failed / w.weight : undefined;
    const role = getStencil(stencil).simRole;
    const props: Record<string, unknown> = {};
    if (role === "source") props.ratePerSec = clampRate(w.weight * perSec);
    else {
      props.latencyMs = clampMs(mean);
      // An even spread of ±j puts its 95% mark at 1 + 0.9 j.
      if (p95 !== undefined && mean > 0)
        props.jitter = Math.round(Math.min(1, Math.max(0, (p95 / mean - 1) / 0.9)) * 100) / 100;
    }
    if (role === "processor") {
      if (errorRate) props.failureRate = round(errorRate);
      if (w.instances.size > 1) props.replicas = Math.min(SIM_LIMITS.count, w.instances.size);
      // Requests at once = arrivals per second × seconds each. Twice that is room for the measured load.
      const atOnce = w.weight * perSec * (w.totalMs / w.weight / 1000);
      const slots = Math.ceil((2 * atOnce) / ((props.replicas as number | undefined) ?? 1));
      if (slots > DEFAULT_CONCURRENCY && !PLATFORMS[s.platform ?? ""]) {
        props.concurrency = Math.min(SIM_LIMITS.count, slots);
        roomFor++;
      }
    }
    components.set(key, {
      key,
      label,
      ...((named.get(s.name ?? "") ?? 0) > 1 && s.namespace ? { sublabel: s.namespace } : {}),
      hint,
      stencil,
      ...(guess ? { guess } : {}),
      ...(spaces.length > 1 && s.namespace ? { group: s.namespace, context: s.namespace } : {}),
      props,
      measured: {
        calls: w.n,
        ...(m.rateMeasured && enough ? { ratePerSec: clampRate(w.weight * perSec) } : {}),
        ...(role === "source" ? {} : { ms: round(mean) }),
        ...(p95 !== undefined && role !== "source" ? { p95: round(p95) } : {}),
        ...(errorRate !== undefined ? { errorRate } : {}),
      },
    });
  }

  // ------------------------------------------------ what they call: databases, brokers, outside services
  const targets = new Map<string, { target: Exclude<Target, { kind: "service" }>; w: Work }>();
  for (const c of m.calls)
    for (const [target, into] of [
      [c.to, true],
      [c.from, false],
    ] as const) {
      if (target.kind === "service") continue;
      const at = targets.get(keyOf(target)) ?? {
        target,
        w: { n: 0, weight: 0, failed: 0, ms: 0, operations: new Set<string>() },
      };
      targets.set(keyOf(target), at);
      if (target.kind === "broker" && target.subscription && at.target.kind === "broker") at.target.subscription = true;
      if (!into) continue;
      at.w.n += c.n;
      at.w.weight += c.weight;
      at.w.failed += c.failed;
      at.w.ms += c.ms;
    }
  for (const [key, { target, w }] of targets) {
    const c = componentFor(key, target);
    // A service and its database often share a name. Two boxes called "orders" can't be told apart in a message.
    // Persisted diagram content, not UI copy.
    if (target.kind === "db" && named.has(c.label)) c.label += CACHES.has(target.system) ? " cache" : " database";
    const role = getStencil(stencilOf(c)).simRole;
    const mean = w.weight ? w.ms / w.weight : 0;
    const enough = w.n >= ENOUGH;
    const errorRate = enough ? w.failed / w.weight : undefined;
    const broker = target.kind === "broker" || role === "queue" || role === "topic" || role === "stream";
    if (!broker && w.n) {
      if (role === "store" || role === "processor" || role === "gateway") c.props = { latencyMs: clampMs(mean) };
      if (role === "sink")
        c.props = { api: { latencyMs: clampMs(mean), ...(errorRate ? { errorRate: round(errorRate) } : {}) } };
      if (role === "processor" && errorRate && target.kind !== "aws") c.props!.failureRate = round(errorRate);
    }
    if (w.n)
      c.measured = {
        calls: w.n,
        ...(m.rateMeasured && enough ? { ratePerSec: clampRate(w.weight * perSec) } : {}),
        ...(broker ? {} : { ms: round(mean), ...(errorRate !== undefined ? { errorRate } : {}) }),
      };
    components.set(key, c);
  }

  // ------------------------------------------------ connections
  const links: ImportLink[] = [];
  const many: { from: string; to: string; times: number }[] = [];
  const handled = new Map(drawn.map((s) => [keyOf({ kind: "service", service: s.i }), s.work.weight]));
  const link = (from: string, to: string, async: boolean, props: Record<string, unknown>, label?: string) =>
    links.push({
      from,
      to,
      // Into a secret or config store: read now and then, not on every request.
      relation: inferRelation(stencilOf(components.get(from)!), stencilOf(components.get(to)!)),
      kind: async ? "async" : "sync",
      ...(Object.keys(props).length ? { props } : {}),
      ...(label ? { label } : {}),
      evidence: { source: "spec" },
    });
  for (const c of joined(m.calls)) {
    const from = keyOf(c.from);
    const to = keyOf(c.to);
    if (from === to || !components.has(from) || !components.has(to)) continue;
    const per = c.from.kind === "service" ? c.weight / (handled.get(from) || c.weight) : 1;
    const share = Math.max(0.001, Math.round(per * 1000) / 1000);
    if (per >= MANY_CALLS)
      many.push({
        from: components.get(from)!.label,
        to: components.get(to)!.label,
        times: Number(per.toPrecision(2)),
      });
    link(
      from,
      to,
      c.async,
      { ...(share < 0.995 ? { share } : {}), ...(c.group ? { group: c.group } : {}) },
      per >= MANY_CALLS ? `×${Number(per.toPrecision(2))}` : c.operations.size === 1 ? [...c.operations][0] : undefined,
    );
  }

  // ------------------------------------------------ where it starts: Users, callers outside the file, schedules
  const source = (key: string, label: string, stencil: string, into: [string, Work | number, boolean][]) => {
    const weights = into.map(([, w]) => (typeof w === "number" ? w : w.weight));
    const total = weights.reduce((a, b) => a + b, 0);
    if (!total) return;
    const operations = new Set(into.flatMap(([, w]) => (typeof w === "number" ? [] : [...w.operations])));
    const n = into.reduce((sum, [, w]) => sum + (typeof w === "number" ? 0 : w.n), 0);
    components.set(key, {
      key,
      label,
      hint: { name: label },
      stencil,
      props: {
        ratePerSec: Math.max(1e-6, clampRate(total * perSec)),
        ...(operations.size === 1 ? { messageType: [...operations][0] } : {}),
      },
      ...(m.rateMeasured && n >= ENOUGH ? { measured: { calls: n, ratePerSec: clampRate(total * perSec) } } : {}),
    });
    into.forEach(([to, w, async], i) => {
      const share = Math.max(0.001, Math.round((weights[i] / total) * 1000) / 1000);
      const ops = typeof w === "number" ? [] : [...w.operations];
      if (weights[i])
        link(key, to, async, share < 1 ? { share } : {}, into.length > 1 && ops.length === 1 ? ops[0] : undefined);
    });
  };
  const servers = drawn.filter((s) => !isApp(s));
  const into = (origin: "users" | "untraced") =>
    servers
      .filter((s) => s.work.origins[origin].n)
      .map((s): [string, Work, boolean] => [keyOf({ kind: "service", service: s.i }), s.work.origins[origin], false]);
  source(USERS, "Users", "client.user", into("users"));
  source(UNTRACED, "Untraced callers", "client.user", [
    ...into("untraced"),
    ...[...brokerFeeds].map(([key, w]): [string, number, boolean] => [key, w, true]),
  ]);
  for (const s of servers) {
    const key = keyOf({ kind: "service", service: s.i });
    if (s.work.origins.schedule.n)
      source(scheduleKey(key), "Schedule", "generic.scheduler", [[key, s.work.origins.schedule, true]]);
  }

  // ------------------------------------------------ what the report says
  const spans = file.spans.length;
  notes.push(
    diagnostic("importReport.tracesRead", {
      spans,
      traces: m.traces,
      services: drawn.length,
      calls: m.calls.reduce((sum, c) => sum + c.n, 0),
      minutes: m.coveredMs >= 90_000 ? Math.round(m.coveredMs / 60_000) : 0,
      seconds: Math.max(1, Math.round(m.coveredMs / 1000)),
    }),
  );
  if (!m.rateMeasured) notes.push(diagnostic("importReport.tracesThin", { requests: m.entries, enough: ENOUGH }));
  else
    notes.push(
      m.sampling === "all"
        ? diagnostic("importReport.tracesAllKept")
        : m.sampling === "scaled"
          ? diagnostic("importReport.tracesScaled")
          : m.sampling === "mixed"
            ? diagnostic("importReport.tracesMixed")
            : diagnostic("importReport.tracesUnknownSampling"),
    );
  if (drawn.some((s) => s.work.totalMs > s.work.ms)) notes.push(diagnostic("importReport.tracesOwn"));
  if (many.length) {
    many.sort((a, b) => b.times - a.times);
    notes.push(
      diagnostic("importReport.tracesManyCalls", {
        caller: many[0].from,
        callee: many[0].to,
        times: String(many[0].times),
        more: many.length - 1,
      }),
    );
  }
  if (roomFor) notes.push(diagnostic("importReport.tracesRoom"));
  const skipped = (count: number, name: ImportText, reason: ImportText) => {
    if (count) notDrawn.push({ name, reason });
  };
  skipped(
    m.healthChecks,
    diagnostic("importDetail.tracesHealthChecks", { count: m.healthChecks }),
    diagnostic("importDetail.tracesHealthChecksWhy"),
  );
  skipped(
    m.unknownCalls,
    diagnostic("importDetail.tracesUnknownCalls", { count: m.unknownCalls }),
    diagnostic("importDetail.tracesUnknownCallsWhy"),
  );
  skipped(
    m.lostParents,
    diagnostic("importDetail.tracesLostCallers", { count: m.lostParents }),
    diagnostic("importDetail.tracesLostCallersWhy"),
  );
  for (const [service, count] of m.selfCalls)
    skipped(
      count,
      m.services[service].name ?? diagnostic("importDetail.tracesUnnamed"),
      diagnostic("importDetail.tracesSelfCalls", { count }),
    );
  skipped(
    file.duplicates,
    diagnostic("importDetail.tracesDuplicates", { count: file.duplicates }),
    diagnostic("importDetail.tracesDuplicatesWhy"),
  );
  skipped(file.metrics + file.logs, diagnostic("importDetail.tracesOther"), diagnostic("importDetail.tracesOtherWhy"));
  const unread: ImportGraph["unread"] = [
    ...file.badParts.map((b) => ({
      name: b.file,
      reason: diagnostic("importDetail.tracesBadParts", { count: b.count }),
    })),
    ...file.otherFiles
      .filter((name) => !file.badParts.some((b) => b.file === name))
      .map((name) => ({ name, reason: diagnostic("importDetail.tracesNoneInFile") })),
  ];
  if (file.broken)
    unread.push({
      name: diagnostic("importDetail.tracesBroken", { count: file.broken }),
      reason: diagnostic("importDetail.tracesBrokenWhy"),
    });

  // ------------------------------------------------ slow traffic, sped up so there's something to watch
  const sources = [...components.values()].filter((c) => c.stencil && getStencil(c.stencil).simRole === "source");
  const total = sources.reduce((sum, c) => sum + Number(c.props?.ratePerSec ?? 0), 0);
  const faster =
    m.rateMeasured && total > 0 && total < VISIBLE_RATE ? Math.min(100, Math.ceil(VISIBLE_RATE / total)) : 1;
  if (faster > 1) notes.push(diagnostic("importReport.tracesFaster", { times: faster }));

  return {
    format:
      [...file.formats].length === 1
        ? tr("fileType.tracesFrom", { source: [...file.formats][0] })
        : tr("fileType.traces"),
    title: titleOf(files, drawn),
    description: descriptionOf(spans, m, drawn.length),
    source: files
      .map((f) => f.name)
      .join(", ")
      .slice(0, 200),
    planning: "p4-w2",
    components: [...components.values()],
    links,
    groups: spaces.length > 1 ? spaces.map((s) => ({ key: s, label: s, tone: "neutral" as const })) : [],
    notDrawn,
    unread,
    notes,
    ...(faster > 1
      ? {
          traffic: sources.map((c) => ({
            key: c.key,
            messageType: c.props?.messageType as string | undefined,
            ratePerSec: Number(c.props?.ratePerSec),
          })),
          trafficTimes: faster,
        }
      : {}),
  };
}

function stencilOf(c: ImportComponent): string {
  if (c.stencil) return c.stencil;
  const pick = pickFor(c);
  return "id" in pick ? pick.id : "generic.service";
}

function componentFor(key: string, target: Exclude<Target, { kind: "service" }>): ImportComponent {
  switch (target.kind) {
    case "db": {
      const stencil = DATABASES[target.system];
      const known = stencil ? product(stencil) : undefined;
      const label = target.name ?? target.host ?? known ?? "Database";
      return {
        key,
        label,
        ...(known && known !== label ? { sublabel: known } : {}),
        hint: { name: label },
        stencil: stencil ?? "generic.database",
        ...(stencil ? {} : { guess: { alternatives: ["generic.cache", "generic.search-index"] } }),
      };
    }
    case "broker": {
      let stencil = BROKERS[target.system];
      if (stencil === "azure.service-bus.queue" && target.subscription) stencil = "azure.service-bus.topic";
      const label = target.destination ?? (stencil ? product(stencil) : "Queue");
      return {
        key,
        label,
        hint: { name: label },
        stencil: stencil ?? "generic.queue",
        ...(stencil ? {} : { guess: { alternatives: ["generic.topic", "kafka.topic"] } }),
      };
    }
    case "aws": {
      const stencil = AWS[target.api] ?? "generic.external-api";
      return {
        key,
        label: AWS[target.api] ? product(stencil) : `AWS ${target.api.replace(/[^a-z ]/g, "").slice(0, 40)}`.trim(),
        hint: { name: "aws" },
        stencil,
      };
    }
    case "host": {
      const found = productOf(target.host);
      const outside = isOutsideHost(target.host);
      return {
        key,
        label: target.host,
        hint: { name: target.host, fallback: "generic.service" },
        ...(found || outside ? { stencil: found ?? "generic.external-api" } : {}),
      };
    }
    case "peer":
      return { key, label: target.name, hint: { name: target.name, fallback: "generic.external-api" } };
  }
}

/** One connection per pair, kind and consumer group, after databases and hosts were joined. */
function joined(calls: Call[]): Call[] {
  const out = new Map<string, Call>();
  for (const c of calls) {
    const id = [keyOf(c.from), keyOf(c.to), c.async, c.group ?? ""].join("\u0001");
    const at = out.get(id);
    if (!at) out.set(id, { ...c, operations: new Set(c.operations) });
    else {
      at.n += c.n;
      at.weight += c.weight;
      at.failed += c.failed;
      at.ms += c.ms;
      for (const o of c.operations) at.operations.add(o);
    }
  }
  return [...out.values()];
}

/** The file's name when it says something, else the service where most requests start. */
function titleOf(files: readonly SourceFile[], drawn: Measured["services"]): string {
  const file = files[0].name
    .replace(/^.*[\\/]/, "")
    .replace(/(\.\w{1,6})+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  const plain =
    files.length === 1 && files[0].name !== tr("fileToast.pastedText") && /^[\p{L}][\p{L} ]{2,60}$/u.test(file);
  if (
    plain &&
    !/^(?:(?:exported|sample|my|all)? ?(?:traces?|spans?|otel|otlp|jaeger|tempo|zipkin|export|data|download|untitled|pasted text)(?: |$))+$/i.test(
      file,
    )
  )
    return file;
  const outside = (s: Measured["services"][number]) => s.work.origins.users.n + s.work.origins.schedule.n;
  const first = drawn.reduce((a, b) => (outside(b) > outside(a) ? b : a));
  const others = drawn.length - 1;
  // Persisted diagram content, not UI copy.
  return `${first.name ?? "Traced services"}${others ? ` and ${others} more ${others === 1 ? "service" : "services"}` : ""}`;
}

/** Kept in the file, so whoever opens it later knows where the numbers come from. */
function descriptionOf(spans: number, m: Measured, services: number): string {
  const n = (v: number) => v.toLocaleString("en-US");
  const time =
    m.coveredMs >= 90_000
      ? `${n(Math.round(m.coveredMs / 60_000))} minutes`
      : `${n(Math.max(1, Math.round(m.coveredMs / 1000)))} seconds`;
  const rates = !m.rateMeasured
    ? "Too few requests to measure rates: they are stand-ins."
    : m.sampling === "all" || m.sampling === "scaled"
      ? "Rates allow for sampling."
      : "Rates count only the traces in the file, so real traffic may be higher.";
  return `Drawn from ${n(m.traces)} traces (${n(spans)} spans, ${n(services)} services) covering ${time}. ${rates}`;
}
