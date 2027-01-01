import { SIM_LIMITS } from "../../model/simLimits";
import { getStencil } from "../../stencils/registry";
import { inferRelation } from "../../stencils/relations";
import { ImportError } from "../infra/yaml";
import { diagnostic, type ImportComponent, type ImportGraph, type ImportLink, type ImportText } from "../infra/graph";
import type { SourceFile } from "../infra/compose";
import { isOutsideHost, productOf } from "../infra/settings";
import { pickFor } from "../infra/stencils";
import { t as tr } from "../../i18n";
import {
  ENOUGH,
  keyOf,
  measure,
  percentile,
  spreadOf,
  work,
  type Call,
  type Measured,
  type Target,
  type Work,
} from "./measure";
import { SCHEDULE, UNTRACED, USERS, writtenBy } from "./traced";
import { BROKERS, CACHES, DATABASES, databaseSystem, isAnySql } from "./products";
import { readSpans } from "./spans";

// Measured traffic → ImportGraph (docs/research/trace-import.md): the same graph the other infrastructure readers
// build, so stencils, layout, boundaries and the Import report are shared. The names were made safe in spans.ts. What
// the file calls things is looked up in Maps only: "constructor" is a property of every object.

/** rpc.service of an AWS SDK call → stencil. */
const AWS = new Map([
  ["s3", "aws.s3"],
  ["dynamodb", "aws.dynamodb"],
  ["sqs", "aws.sqs"],
  ["sns", "aws.sns"],
  ["kinesis", "aws.kinesis"],
  ["lambda", "aws.lambda"],
  ["sfn", "aws.step-functions"],
  ["secrets manager", "aws.secrets-manager"],
  ["secretsmanager", "aws.secrets-manager"],
  ["ssm", "aws.parameter-store"],
  ["ses", "aws.ses"],
  ["eventbridge", "aws.eventbridge"],
  ["bedrock runtime", "aws.bedrock"],
]);
/** telemetry.sdk.language → stencil. */
const LANGUAGES = new Map([
  ["java", "service.java"],
  ["dotnet", "service.dotnet"],
  ["nodejs", "service.node"],
  ["python", "service.python"],
  ["go", "service.go"],
  ["webjs", "client.browser"],
  ["swift", "client.mobile"],
]);
const PLATFORMS = new Map([
  ["aws_lambda", "aws.lambda"],
  ["aws.lambda", "aws.lambda"],
  ["azure_functions", "azure.functions"],
  ["azure.functions", "azure.functions"],
  ["gcp_cloud_run", "gcp.cloud-run"],
  ["gcp_cloud_functions", "gcp.cloud-functions"],
]);

/** What sources send when the file is too thin to measure a rate: the app's own default. */
const STAND_IN_RATE = 2;
/** Slower than this, and nobody would see a message: "Imported traffic" plays it faster. */
const VISIBLE_RATE = 1;
/** Calls per request from here on are written on the connection. */
const MANY_CALLS = 1.5;
/** The same outside domain under more names than this is one service ("*.shops.example.com"). */
const MANY_HOSTS = 3;
const DEFAULT_CONCURRENCY = 4;

const scheduleKey = (service: string) => `${SCHEDULE}${service}`;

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
  const brokerFeeds = new Map<string, Work>();
  /** Every group reads all of a broker's messages: the one that read most says how many there were. */
  const feed = (broker: string, n: number, weight: number) => {
    if (weight > (brokerFeeds.get(broker)?.weight ?? 0)) brokerFeeds.set(broker, { ...work(), n, weight });
  };
  const produced = new Set(m.calls.filter((c) => c.to.kind === "broker").map((c) => keyOf(c.to)));
  for (const c of m.calls)
    if (c.from.kind === "broker" && !produced.has(keyOf(c.from))) feed(keyOf(c.from), c.n, c.weight);
  const outside = drawn.reduce((sum, s) => sum + outsideWork(s), 0);
  // Everything goes round between services and topics: it starts with the messages whose sender isn't in the file.
  if (!outside && !brokerFeeds.size)
    for (const c of m.calls)
      if (c.loose) feed(keyOf(c.from), Math.max(1, Math.round((c.n * c.loose) / c.weight)), c.loose);
  const entering = outside + [...brokerFeeds.values()].reduce((sum, w) => sum + w.weight, 0);
  const perSec = m.rateMeasured ? 1000 / m.windowMs : STAND_IN_RATE / Math.max(entering, 1e-9);

  // ------------------------------------------------ services
  function stencilFor(s: (typeof drawn)[number]): string | undefined {
    const said = s.language ? undefined : databaseSystem(s.name ?? "");
    const database = s.database && !(said && isAnySql(s.database)) ? s.database : said;
    return DATABASES.get(database ?? "") ?? PLATFORMS.get(s.platform ?? "") ?? LANGUAGES.get(s.language ?? "");
  }
  const calls = joined(m.calls);
  const serviceKey = (s: (typeof drawn)[number]) => keyOf({ kind: "service", service: s.i });
  const handled = new Map(drawn.map((s) => [serviceKey(s), s.work.weight]));
  /** Calls per request of the caller. */
  const perRequest = (c: Call) => (c.from.kind === "service" ? c.weight / (handled.get(keyOf(c.from)) || c.weight) : 1);
  const callsFrom = new Map<string, Call[]>();
  for (const c of calls) callsFrom.set(keyOf(c.from), [...(callsFrom.get(keyOf(c.from)) ?? []), c]);

  // ------------------------------------------------ what they call: databases, brokers, outside services
  const subscriptions = new Set<string>();
  const targets = new Map<string, { c: ImportComponent; target: Exclude<Target, { kind: "service" }>; w: Work }>();
  for (const c of m.calls)
    for (const target of [c.to, c.from])
      if (target.kind === "broker" && target.subscription) subscriptions.add(keyOf(target));
  for (const c of m.calls)
    for (const [target, into] of [
      [c.to, true],
      [c.from, false],
    ] as const) {
      if (target.kind === "service") continue;
      const key = keyOf(target);
      const at = targets.get(key) ?? {
        c: componentFor(key, target, subscriptions.has(key)),
        target,
        w: work(),
      };
      targets.set(key, at);
      if (!into) continue;
      at.w.n += c.n;
      at.w.weight += c.weight;
      at.w.failed += c.failed;
      at.w.ms += c.ms;
      at.w.squares += c.squares;
    }

  // ------------------------------------------------ who carries an error: what can fail in Live, else its caller
  const services = new Map(drawn.map((s) => [s.i, s]));
  /** A gateway can't fail in Live, so a service that has errors to carry is never drawn as one: see below. */
  const canFail = (target: Target): boolean => {
    const s = target.kind === "service" ? services.get(target.service) : undefined;
    const at = targets.get(keyOf(target));
    const n = s?.work.n ?? at?.w.n ?? 0;
    // Too few to claim an error rate for it: then it has none in the drawing.
    return n >= ENOUGH && fails(roleOf(s ? (stencilFor(s) ?? "generic.service") : at ? stencilOf(at.c) : ""));
  };
  m.attribute(canFail);
  const named = new Map<string, number>();
  for (const s of drawn) named.set(s.name ?? "", (named.get(s.name ?? "") ?? 0) + 1);
  const spaces = [...new Set(drawn.flatMap((s) => (s.namespace ? [s.namespace] : [])))];
  let roomFor = 0;
  /** How many times the measured traffic they can take, with as much room again: the least of all services. */
  let headroom = Infinity;
  const leaveRoom = (slots: number, atOnce: number) => {
    if (atOnce > 0) headroom = Math.min(headroom, slots / (2 * atOnce));
  };
  for (const s of drawn) {
    const key = serviceKey(s);
    // Persisted diagram content, not UI copy, as are the sources' names below.
    const label = s.name ?? "Unnamed service";
    const w = s.work;
    const hint = { name: label };
    let stencil = stencilFor(s);
    let guess: ImportComponent["guess"];
    if (!stencil) {
      // In Live a gateway passes every request on, shared out evenly, and never fails. One that calls several services,
      // or not each time, or has errors of its own keeps its numbers as a service, and the gateway is offered in the
      // report.
      const pick = pickFor({ hint });
      const gateway = "id" in pick && roleOf(pick.id) === "gateway" ? pick.id : undefined;
      const out = callsFrom.get(key) ?? [];
      const passesOn = !out.length || (out.length === 1 && perRequest(out[0]) >= 0.995);
      stencil = gateway && passesOn && !w.failed ? gateway : "generic.service";
      if (gateway && stencil !== gateway) guess = { alternatives: [gateway] };
    }
    const enough = w.n >= ENOUGH;
    const mean = w.ms / w.weight;
    const p95 = enough ? percentile(w.times, 0.95) : undefined;
    const role = roleOf(stencil);
    // Its own errors, or all it answered with when its callers carry them.
    const errorRate = enough ? (fails(role) ? w.failed : w.errors) / w.weight : undefined;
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
      if (slots > DEFAULT_CONCURRENCY && !PLATFORMS.has(s.platform ?? "")) {
        props.concurrency = Math.min(SIM_LIMITS.count, slots);
        roomFor++;
      }
      leaveRoom(Number(props.concurrency ?? DEFAULT_CONCURRENCY) * Number(props.replicas ?? 1), atOnce);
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
      ...(s.namespace ? { namespace: s.namespace } : {}),
      sample: {
        calls: w.n,
        spread: spreadOf(w),
        ...(w.instances.size ? { instances: Math.min(SIM_LIMITS.count, w.instances.size) } : {}),
      },
      measured: {
        calls: w.n,
        ...(m.rateMeasured && enough ? { ratePerSec: clampRate(w.weight * perSec) } : {}),
        ...(role === "source" ? {} : { ms: round(mean) }),
        ...(p95 !== undefined && role !== "source" ? { p95: round(p95) } : {}),
        ...(errorRate !== undefined ? { errorRate } : {}),
      },
    });
  }

  // ------------------------------------------------ the numbers of what they call
  for (const [key, { c, target, w }] of targets) {
    // A service and its database often share a name. Two boxes called "orders" can't be told apart in a message.
    // Persisted diagram content, not UI copy.
    const role = roleOf(stencilOf(c));
    if (named.has(c.label)) {
      if (target.kind === "db") c.label += CACHES.has(target.system) ? " cache" : " database";
      if (target.kind === "broker") c.label += role === "topic" || role === "stream" ? " topic" : " queue";
    }
    const mean = w.weight ? w.ms / w.weight : 0;
    const enough = w.n >= ENOUGH;
    const errorRate = enough ? w.failed / w.weight : undefined;
    const broker = target.kind === "broker" || role === "queue" || role === "topic" || role === "stream";
    if (!broker && w.n) {
      if (role === "store" || role === "processor" || role === "gateway") c.props = { latencyMs: clampMs(mean) };
      if (role === "sink")
        c.props = { api: { latencyMs: clampMs(mean), ...(errorRate ? { errorRate: round(errorRate) } : {}) } };
      if (role === "processor") {
        if (errorRate) c.props!.failureRate = round(errorRate);
        leaveRoom(DEFAULT_CONCURRENCY, w.weight * perSec * (mean / 1000));
      }
    }
    if (w.n) c.sample = { calls: w.n, spread: spreadOf(w) };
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
  const link = (
    from: string,
    to: string,
    async: boolean,
    props: Record<string, unknown>,
    label: string | undefined,
    sample: ImportLink["sample"],
  ) => {
    // Into a secret or config store: read now and then, not on every request.
    const relation = inferRelation(stencilOf(components.get(from)!), stencilOf(components.get(to)!));
    links.push({
      from,
      to,
      relation,
      ...(relation === "flow" ? {} : { inferred: true as const }),
      kind: async ? "async" : "sync",
      ...(Object.keys(props).length ? { props } : {}),
      ...(label ? { label } : {}),
      evidence: { source: "spec" },
      ...(sample ? { sample } : {}),
    });
  };
  for (const c of calls) {
    const from = keyOf(c.from);
    const to = keyOf(c.to);
    if (from === to || !components.has(from) || !components.has(to)) continue;
    const per = perRequest(c);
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
      c.from.kind === "service" && services.has(c.from.service)
        ? { requests: services.get(c.from.service)!.work.n, calls: c.n, perRequest: per }
        : undefined,
    );
  }

  // ------------------------------------------------ where it starts: Users, callers outside the file, schedules
  const source = (key: string, label: string, stencil: string, into: [string, Work, boolean][]) => {
    const total = into.reduce((sum, [, w]) => sum + w.weight, 0);
    if (!total) return;
    const operations = new Set(into.flatMap(([, w]) => [...w.operations]));
    const n = into.reduce((sum, [, w]) => sum + w.n, 0);
    components.set(key, {
      key,
      label,
      hint: { name: label },
      stencil,
      props: {
        ratePerSec: Math.max(1e-6, clampRate(total * perSec)),
        ...(operations.size === 1 ? { messageType: [...operations][0] } : {}),
      },
      sample: { calls: n },
      ...(m.rateMeasured && n >= ENOUGH ? { measured: { calls: n, ratePerSec: clampRate(total * perSec) } } : {}),
    });
    into.forEach(([to, w, async]) => {
      const share = Math.max(0.001, Math.round((w.weight / total) * 1000) / 1000);
      const ops = [...w.operations];
      if (w.weight)
        link(key, to, async, share < 1 ? { share } : {}, into.length > 1 && ops.length === 1 ? ops[0] : undefined, {
          requests: n,
          calls: w.n,
          perRequest: w.weight / total,
        });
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
    ...[...brokerFeeds].map(([key, w]): [string, Work, boolean] => [key, w, true]),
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
  const aboutRates = !m.rateMeasured
    ? diagnostic("importReport.tracesThin", { requests: m.entries, enough: ENOUGH })
    : m.sampling === "all"
      ? diagnostic("importReport.tracesAllKept")
      : m.sampling === "scaled"
        ? diagnostic("importReport.tracesScaled")
        : m.sampling === "mixed"
          ? diagnostic("importReport.tracesMixed")
          : diagnostic("importReport.tracesUnknownSampling");
  notes.push(aboutRates);
  if (m.stretches > 1) notes.push(diagnostic("importReport.tracesStretches", { count: m.stretches }));
  if (drawn.some((s) => s.work.totalMs > s.work.ms)) notes.push(diagnostic("importReport.tracesOwn"));
  if (many.length) {
    many.sort((a, b) => b.times - a.times);
    notes.push(
      diagnostic("importReport.tracesManyCalls", {
        caller: many[0].from,
        callee: many[0].to,
        times: many[0].times,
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
  // Never faster than the services can take: what kept up in the traces keeps up here.
  const faster =
    m.rateMeasured && total > 0 && total < VISIBLE_RATE
      ? Math.max(1, Math.min(100, Math.ceil(VISIBLE_RATE / total), Math.floor(headroom)))
      : 1;
  if (faster > 1) notes.push(diagnostic("importReport.tracesFaster", { times: faster }));

  // Kept in the diagram, so that a newer file can be compared with it (src/tracesUpdate).
  for (const c of components.values())
    if (c.sample) c.props = { ...c.props, traced: writtenBy(c.props ?? {}, countedFor(c, m.rateMeasured)) };
  for (const l of links) if (l.sample) l.props = { ...l.props, traced: writtenBy(l.props ?? {}, l.sample.requests) };

  const only = file.formats.size === 1 ? [...file.formats][0] : undefined;
  return {
    format: only ? `${only} traces` : "Traces",
    // Told in the reader's language, also after they change it.
    formatName: only ? diagnostic("fileType.tracesFrom", { source: only }) : diagnostic("fileType.traces"),
    title: titleOf(files, drawn),
    description: descriptionOf(spans, m, drawn.length),
    source: files
      .map((f) => f.name)
      .join(", ")
      .slice(0, 200),
    coverage: {
      from: m.from,
      to: m.to,
      ms: m.coveredMs,
      requests: m.entries,
      traces: m.traces,
      services: drawn.length,
      rates: m.rateMeasured ? m.sampling : "none",
      note: aboutRates,
    },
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

/** The requests its numbers rest on; none for a stand-in rate, which rests on nothing. */
const countedFor = (c: ImportComponent, rateMeasured: boolean) =>
  rateMeasured || c.props?.ratePerSec === undefined ? c.sample?.calls : undefined;

export function stencilOf(c: ImportComponent): string {
  if (c.stencil) return c.stencil;
  const pick = pickFor(c);
  return "id" in pick ? pick.id : "generic.service";
}

const roleOf = (stencil: string) => getStencil(stencil).simRole;
/** What can fail in Live: a service by its failure rate, an outside one by its API's error rate. */
const fails = (role: string | undefined) => role === "processor" || role === "sink";

function componentFor(
  key: string,
  target: Exclude<Target, { kind: "service" }>,
  subscription: boolean,
): ImportComponent {
  switch (target.kind) {
    case "db": {
      const stencil = DATABASES.get(target.system);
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
      let stencil = BROKERS.get(target.system);
      if (stencil === "azure.service-bus.queue" && subscription) stencil = "azure.service-bus.topic";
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
      const known = AWS.get(target.api);
      const stencil = known ?? "generic.external-api";
      return {
        key,
        label: known ? product(stencil) : `AWS ${target.api}`.trim(),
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
      at.squares += c.squares;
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
  const n = (v: number, one: string) => `${v.toLocaleString("en-US")} ${one}${v === 1 ? "" : "s"}`;
  const time =
    m.coveredMs >= 90_000
      ? n(Math.round(m.coveredMs / 60_000), "minute")
      : n(Math.max(1, Math.round(m.coveredMs / 1000)), "second");
  const rates = !m.rateMeasured
    ? "Too few requests to measure rates: they are stand-ins."
    : m.sampling === "all" || m.sampling === "scaled"
      ? "Rates allow for sampling."
      : "Rates count only the traces in the file, so real traffic may be higher.";
  return `Drawn from ${n(m.traces, "trace")} (${n(spans, "span")}, ${n(services, "service")}) covering ${time}. ${rates}`;
}
