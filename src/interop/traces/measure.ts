import { brokerSystem, databaseSystem } from "./products";
import type { Service, Span, TraceFile } from "./spans";

// Spans → who called whom, how often, how long and how it went (docs/research/trace-import.md § From spans to a
// diagram, § Measured numbers). Every span belongs to the request that caused it in its own service; a request's own
// time is its span minus the time covered by its outgoing calls.

/** Fewer requests than this, and no rate, error rate or p95 is claimed: a rate from 50 is good to about ±14%. */
export const ENOUGH = 50;
/** A rate needs a stretch of time too. */
const ENOUGH_MS = 10_000;

/** The other side of a call or a message, as a key and what's known about it. */
export type Target =
  | { kind: "service"; service: number }
  | { kind: "db"; system: string; name?: string; host?: string }
  | { kind: "aws"; api: string }
  | { kind: "host"; host: string }
  | { kind: "peer"; name: string }
  | { kind: "broker"; system: string; destination?: string; subscription: boolean };

export interface Work {
  /** Spans counted. */
  n: number;
  /** The same, each counted 1 ÷ its sampling probability times. */
  weight: number;
  failed: number;
  /** Weighted milliseconds. */
  ms: number;
  operations: Set<string>;
}

export interface Call extends Work {
  from: Target;
  to: Target;
  async: boolean;
  group?: string;
  /** The part of `weight` taken from a broker with no sender in the file. */
  loose: number;
}

export type Origin = "called" | "users" | "untraced" | "schedule";

export interface ServiceWork extends Work {
  /** Own times, for the percentile. */
  times: number[];
  /** Weighted milliseconds from start to finish, waiting included. */
  totalMs: number;
  origins: Record<Origin, Work>;
  instances: Set<string>;
}

export interface Measured {
  services: (Service & { work: ServiceWork; database?: string })[];
  calls: Call[];
  traces: number;
  /** Requests that enter the system, and the time between the first and the last. */
  entries: number;
  windowMs: number;
  /** From the first span's start to the last one's end. */
  coveredMs: number;
  /** Entry requests and time are enough to call it a rate. */
  rateMeasured: boolean;
  /** How the traces were sampled: every one kept, all known (and scaled up), only some known, or not said. */
  sampling: "all" | "scaled" | "mixed" | "unknown";
  healthChecks: number;
  /** Outgoing calls that don't say what they called. */
  unknownCalls: number;
  /** Requests whose parent isn't in the file, not drawn as a caller of their own. */
  lostParents: number;
  selfCalls: Map<number, number>;
}

const work = (): Work => ({ n: 0, weight: 0, failed: 0, ms: 0, operations: new Set() });

function count(w: Work, weight: number, ms: number, failed: boolean, operation?: string): void {
  w.n++;
  w.weight += weight;
  w.ms += ms * weight;
  if (failed) w.failed += weight;
  if (operation && w.operations.size < 20) w.operations.add(operation);
}

export const keyOf = (t: Target): string => {
  switch (t.kind) {
    case "service":
      return `s:${t.service}`;
    case "db":
      return `d:${t.system}:${t.host ?? ""}:${t.name ?? ""}`;
    case "aws":
      return `a:${t.api}`;
    case "host":
      return `h:${t.host}`;
    case "peer":
      return `p:${t.name}`;
    case "broker":
      return `b:${t.system}:${t.destination ?? ""}`;
  }
};

/** The time covered by `intervals`, each clipped to `from`…`to`; overlaps count once. */
export function covered(intervals: [number, number][], from: number, to: number): number {
  let total = 0;
  let end = from;
  for (const [a, b] of intervals.sort((x, y) => x[0] - y[0])) {
    const start = Math.max(a, end);
    const stop = Math.min(b, to);
    if (stop > start) {
      total += stop - start;
      end = stop;
    }
  }
  return total;
}

/** The value `share` of the sorted `times` are at or under. */
export const percentile = (times: number[], share: number): number =>
  times.sort((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0;

/** One span with its place in the tree. */
interface Node {
  s: Span;
  up?: Node;
  down: Node[];
  /** Its parent isn't in the file. */
  lost: boolean;
  weight: number;
  /** The request it belongs to: itself when it enters its service. */
  owner: Node;
  /** The outermost outgoing call (or send) around it, itself included, in its own service. */
  out?: Node;
  /** On an outgoing call: something in the file answered it. */
  answered?: boolean;
  /** On a request: the calls it waited for. */
  waits: [number, number][];
  callFailed: boolean;
}

const isSend = (s: Span) => s.kind === "producer" || (s.kind !== "consumer" && s.messaging?.action === "send");
const isReceive = (s: Span) => s.kind !== "producer" && s.messaging?.action === "receive";
/** Receiving and settling are part of taking a message, not calls of their own. */
const isOutgoing = (s: Span) =>
  isSend(s) ||
  (s.messaging?.action !== "receive" &&
    s.messaging?.action !== "settle" &&
    (s.kind === "client" || (s.kind === "internal" && (!!s.db || !!s.peer || !!s.aws))));

/** Parents and children. Several spans may share an id (Zipkin's client and server halves). */
function tree(spans: Span[]): { nodes: Node[]; byId: Map<string, Node[]> } {
  const byId = new Map<string, Node[]>();
  const nodes = spans.map((s) => {
    const n = { s, down: [], lost: false, weight: 1, waits: [], callFailed: false } as unknown as Node;
    n.owner = n;
    const key = `${s.trace}\u0000${s.id}`;
    const same = byId.get(key);
    // Two halves are usual; a file with one id on everything mustn't make every lookup long.
    if (same) {
      if (same.length < 8) same.push(n);
    } else byId.set(key, [n]);
    return n;
  });
  for (const n of nodes) {
    const { s } = n;
    // Zipkin's server half hangs under the client half with the same id.
    const half =
      s.kind === "server"
        ? byId.get(`${s.trace}\u0000${s.id}`)!.find((o) => o.s.kind === "client" && o.s.service !== s.service)
        : undefined;
    const ups = (s.parent ? byId.get(`${s.trace}\u0000${s.parent}`) : undefined)?.filter((o) => o !== n);
    n.up =
      half ??
      ups?.find((o) => o.s.service === s.service) ??
      // From another service: the half that called, else whichever is there.
      ups?.find((o) => o.s.kind === "client" || o.s.kind === "producer") ??
      ups?.[0];
    n.lost = !n.up && (!!s.parent || s.shared);
  }
  // A span that is its own ancestor is cut loose, so everything below terminates.
  const state = new Map<Node, 1 | 2>();
  for (const n of nodes) {
    const path: Node[] = [];
    let at: Node | undefined = n;
    while (at && !state.has(at)) {
      state.set(at, 1);
      path.push(at);
      at = at.up;
    }
    if (at && state.get(at) === 1) {
      at.up = undefined;
      at.lost = true;
    }
    for (const p of path) state.set(p, 2);
  }
  for (const n of nodes) n.up?.down.push(n);
  return { nodes, byId };
}

/** Parents before children, without recursion. */
function* topDown(nodes: Node[]): Generator<Node> {
  const stack = nodes.filter((n) => !n.up).reverse();
  while (stack.length) {
    const n = stack.pop()!;
    yield n;
    for (let i = n.down.length - 1; i >= 0; i--) stack.push(n.down[i]);
  }
}

/** Does this span enter its service (a request, a message taken), rather than being work inside another? */
function enters(n: Node): boolean {
  const { s, up } = n;
  if (!up || up.s.service !== s.service) return true;
  // The service called itself, or took its own message.
  if (s.kind === "server") return !!up.out && up.out.s.kind === "client";
  if (s.kind === "consumer") {
    if (isReceive(s)) return false;
    // One message of several received together, its own message, or one taken in the middle of other work.
    return isReceive(up.s) || isSend(up.s) || up.owner.s.kind !== "consumer";
  }
  return false;
}

const RATE = { scaled: true, all: true, mixed: false, unknown: false } as const;

export function measure(file: TraceFile): Measured {
  const { nodes, byId } = tree(file.spans);

  // ------------------------------------------------ sampling: a trace's spans without a probability take its own
  const traces = new Map<string, number | undefined>();
  for (const { s } of nodes) {
    const p = traces.get(s.trace);
    traces.set(s.trace, s.probability === undefined ? p : Math.min(p ?? 1, s.probability));
  }
  const known = [...traces.values()].filter((p) => p !== undefined);
  const sampling: Measured["sampling"] = !known.length
    ? "unknown"
    : known.length < traces.size
      ? "mixed"
      : known.every((p) => p === 1)
        ? "all"
        : "scaled";
  if (RATE[sampling]) for (const n of nodes) n.weight = 1 / (n.s.probability ?? traces.get(n.s.trace) ?? 1);

  const services: Measured["services"] = file.services.map((s) => ({
    ...s,
    work: {
      ...work(),
      times: [],
      totalMs: 0,
      instances: new Set(),
      origins: { called: work(), users: work(), untraced: work(), schedule: work() },
    },
  }));
  const calls = new Map<string, Call>();
  const record = (from: Target, to: Target, async: boolean, group: string | undefined): Call => {
    const id = [keyOf(from), keyOf(to), async, group ?? ""].join("\u0001");
    let c = calls.get(id);
    if (!c) calls.set(id, (c = { ...work(), from, to, async, loose: 0, ...(group ? { group } : {}) }));
    return c;
  };
  const self = (service: number): Target => ({ kind: "service", service });

  /**
   * A client span that enters a service and names no other: a database traced as a service of its own (older Jaeger
   * clients). It is the work, not a call.
   */
  const isItself = (n: Node): boolean => {
    const { s, up } = n;
    if (s.kind !== "client" || !up || up.s.service === s.service || n.down.length) return false;
    const name = services[s.service].name;
    const own = s.peer ? s.peer === name : !s.host && !s.aws && (!s.db || !!databaseSystem(name ?? ""));
    if (!own) return false;
    if (s.db) services[s.service].database ??= s.db.system;
    return true;
  };

  // ------------------------------------------------ which request each span belongs to
  const order: Node[] = [];
  /** Not requests: probes that call nothing, and waiting for messages (each message taken is one, below it). */
  const health = new Set<Node>();
  const idle = new Set<Node>();
  for (const n of topDown(nodes)) {
    order.push(n);
    if (enters(n)) n.owner = n;
    else {
      n.owner = n.up!.owner;
      n.out = n.up!.out;
    }
    if (!n.out && isOutgoing(n.s) && !isItself(n)) n.out = n;
    // A probe that calls nothing.
    if (n.owner === n && n.s.health && !n.down.some((d) => d.s.service !== n.s.service)) health.add(n);
    if (n.owner === n && isReceive(n.s) && (n.down.some((d) => d.s.kind === "consumer") || (!n.up && !n.down.length)))
      idle.add(n);
  }
  const counted = (n: Node) => !health.has(n) && !idle.has(n);

  // ------------------------------------------------ requests, and what brought them
  const entryTimes: number[] = [];
  let lostParents = 0;
  const selfCalls = new Map<number, number>();
  const byName = new Map(file.services.map((s, i) => [s.name?.toLowerCase(), i]));
  const serviceNamed = (name: string | undefined) => (name ? byName.get(name.toLowerCase()) : undefined);
  /** The broker of a message sent or taken: from its own attributes, else the peer, unless that's a service here. */
  const brokerOf = (s: Span): Extract<Target, { kind: "broker" }> | undefined => {
    const m = s.messaging;
    const side = s.peer ?? s.host;
    const peer = side !== undefined && serviceNamed(side) === undefined ? side : undefined;
    const known = peer && brokerSystem(peer);
    // "jms" says how, not what: an ActiveMQ peer says more.
    const vague = !m?.system || (m.system.startsWith("jms") && known !== "jms");
    const system = (vague ? known : undefined) ?? m?.system ?? "";
    // An unknown peer of a sender is where it sends; of a receiver, it may be the sender.
    const destination = m?.destination ?? (system || s.kind === "consumer" ? undefined : peer);
    return system || destination
      ? { kind: "broker", system, destination, subscription: m?.subscription === true }
      : undefined;
  };
  /**
   * Sends by the span they hang under, which needn't be in the file: Brave's consumer may continue the sender's request
   * rather than its send.
   */
  const sends = new Map<string, Node[]>();
  for (const n of order) {
    if (!isSend(n.s) || !n.s.parent) continue;
    const key = `${n.s.trace}\u0000${n.s.parent}`;
    const list = sends.get(key);
    if (!list) sends.set(key, [n]);
    else if (list.length < 50) list.push(n);
  }
  const sentBeside = (s: Span): Node | undefined => {
    const mine = brokerOf(s);
    return sends.get(`${s.trace}\u0000${s.parent}`)?.find((o) => {
      const theirs = brokerOf(o.s);
      return (
        (!mine?.system || !theirs?.system || mine.system === theirs.system) &&
        (!mine?.destination || !theirs?.destination || mine.destination === theirs.destination)
      );
    });
  };
  const lost: Node[] = [];
  for (const n of order) {
    const { s, up } = n;
    if (n.owner !== n || !counted(n)) continue;
    const origins = services[s.service].work.origins;
    const add = (origin: Origin) => {
      count(origins[origin], n.weight, 0, s.error, s.operation);
      if (origin !== "called") entryTimes.push(s.start);
    };
    if (s.kind === "consumer" || (isReceive(s) && !up)) {
      const linked = s.links.flatMap((l) => byId.get(l) ?? []).find((o) => isSend(o.s));
      const producer = up && (up.out ?? up) && isSend((up.out ?? up).s) ? (up.out ?? up) : (linked ?? sentBeside(s));
      if (producer) producer.answered = true;
      const sent = producer && brokerOf(producer.s);
      const broker = brokerOf(s) ?? sent;
      const to = self(s.service);
      if (broker) {
        // Named on one side only: it's the same queue.
        broker.destination ??= sent?.destination;
        broker.system ||= sent?.system ?? "";
        if (producer && (!sent?.destination || !sent.system)) {
          const { system, destination } = {
            ...broker,
            ...(sent?.destination ? { destination: sent.destination } : {}),
          };
          producer.s.messaging = { count: 1, ...producer.s.messaging, system, destination, action: "send" };
          if (sent) sent.system = system;
        }
        const taken = record(broker, to, true, s.messaging?.group);
        count(taken, n.weight, 0, s.error);
        if (!producer) taken.loose += n.weight;
        count(origins.called, n.weight, 0, s.error);
        if (sent?.destination && broker.destination && keyOf(sent) !== keyOf(broker))
          count(record(sent, broker, true, undefined), n.weight, 0, false);
        if (!producer) entryTimes.push(s.start);
      } else if (producer && producer.s.service !== s.service) {
        count(record(self(producer.s.service), to, true, undefined), n.weight, 0, s.error);
        count(origins.called, n.weight, 0, s.error);
      } else add("untraced");
      continue;
    }
    if (up) {
      const call = up.out;
      if (call) call.answered = true;
      if (up.s.service === s.service) {
        selfCalls.set(s.service, (selfCalls.get(s.service) ?? 0) + 1);
        count(origins.called, n.weight, 0, s.error, s.operation);
        continue;
      }
      const async = !!call && isSend(call.s);
      // The caller's clock where there is one: it includes the network, and needs no trust in the callee's.
      const ms = call ? call.s.end - call.s.start : s.end - s.start;
      count(record(self(up.s.service), self(s.service), async, undefined), n.weight, ms, s.error, s.operation);
      count(origins.called, n.weight, 0, s.error, s.operation);
      if (call?.s.db) services[s.service].database ??= call.s.db.system;
      if (s.error) up.owner.callFailed = true;
      if (!call) {
        // No client span: the callee's, moved into the request when its clock is off (as Jaeger does).
        const o = up.owner.s;
        const length = s.end - s.start;
        const outside = s.start < o.start || s.end > o.end;
        const start = outside && length <= o.end - o.start ? o.start + (o.end - o.start - length) / 2 : s.start;
        up.owner.waits.push([start, start + length]);
      }
      continue;
    }
    if (n.lost) lost.push(n);
    else add(s.kind === "server" ? "users" : "schedule");
  }

  // Requests whose caller isn't in the file: a caller of its own when they're a real part of the service's work.
  const perService = new Map<number, Node[]>();
  for (const n of lost) {
    const list = perService.get(n.s.service);
    if (list) list.push(n);
    else perService.set(n.s.service, [n]);
  }
  for (const [service, list] of perService) {
    const { origins } = services[service].work;
    const others = origins.called.n + origins.users.n + origins.schedule.n + origins.untraced.n;
    if (list.length * 9 < others) lostParents += list.length;
    for (const n of list) {
      const origin = list.length * 9 < others ? "called" : n.s.kind === "server" ? "untraced" : "schedule";
      count(origins[origin], n.weight, 0, n.s.error, n.s.operation);
      if (origin !== "called") entryTimes.push(n.s.start);
    }
  }

  // ------------------------------------------------ outgoing calls
  let unknownCalls = 0;
  for (const n of order) {
    if (n.out !== n || !counted(n.owner)) continue;
    const { s, owner } = n;
    const send = isSend(s);
    // Sending has no cost in the simulation, so it stays in the service's own time.
    if (!send) owner.waits.push([s.start, s.end]);
    const broker = send ? brokerOf(s) : undefined;
    if (broker) {
      // Per message: a batch's create spans link to the send, which then only counts what they don't.
      if (s.links.some((l) => byId.get(l)?.some((o) => o !== n && isSend(o.s) && o.s.service === s.service))) continue;
      count(record(self(s.service), broker, true, undefined), n.weight * (s.messaging?.count ?? 1), 0, s.error);
      continue;
    }
    if (n.answered) continue;
    // The outermost call that says what it called: a database client over an HTTP client.
    const named = firstNamed(n);
    const target = named && targetOf(named.s, s.service);
    if (!target) unknownCalls++;
    else {
      // What was sent is never waited for, whatever took it.
      const c = record(self(s.service), target, send, undefined);
      count(c, n.weight, s.end - s.start, s.error, target.kind === "db" ? undefined : s.operation);
      // Outside services can fail in the simulation. A store or a queue can't, so what it broke stays the caller's.
      if (s.error && (target.kind === "host" || target.kind === "peer")) owner.callFailed = true;
    }
  }

  function targetOf(s: Span, from: number): Target | undefined {
    if (s.db) return { kind: "db", system: s.db.system, name: s.db.name, host: s.host };
    if (s.aws) return { kind: "aws", api: s.aws };
    const short = s.host?.split(".")[0];
    const service =
      serviceNamed(s.peer) ?? serviceNamed(s.host) ?? (isInternal(s.host) ? serviceNamed(short) : undefined);
    if (service !== undefined && service !== from) return self(service);
    const database = s.peer && databaseSystem(s.peer);
    if (database) return { kind: "db", system: database };
    if (s.peer) return { kind: "peer", name: s.peer };
    if (s.host) return { kind: "host", host: isInternal(s.host) ? short! : s.host };
    return undefined;
  }

  // ------------------------------------------------ what each request took
  let first = Infinity;
  let last = -Infinity;
  for (const n of order) {
    first = Math.min(first, n.s.start);
    last = Math.max(last, n.s.end);
    if (n.owner !== n || !counted(n)) continue;
    const w = services[n.s.service].work;
    const { total, end } = busy(n);
    const own = Math.max(0, total - covered(n.waits, n.s.start, end));
    // A failure passed on belongs to the service it came from. A call that failed while its callee did well (a
    // timeout) is the caller's own.
    count(w, n.weight, own, n.s.error && !n.callFailed, n.s.operation);
    w.totalMs += total * n.weight;
    w.times.push(own);
    if (n.s.instance) w.instances.add(n.s.instance);
  }

  // A stray clock can stretch the time covered by hours: with enough requests, the outermost 0.5% don't decide it.
  entryTimes.sort((a, b) => a - b);
  const trim = entryTimes.length >= 200 ? Math.floor(entryTimes.length * 0.005) : 0;
  // n requests have n − 1 gaps between them: the time they stand for is n gaps long.
  const gaps = entryTimes.length - 1 - 2 * trim;
  const windowMs =
    gaps > 0 ? ((entryTimes[entryTimes.length - 1 - trim] - entryTimes[trim]) / gaps) * entryTimes.length : 0;
  return {
    services,
    calls: [...calls.values()],
    traces: traces.size,
    entries: entryTimes.length,
    windowMs,
    coveredMs: trim ? windowMs : Math.max(0, last - first),
    rateMeasured: entryTimes.length >= ENOUGH && windowMs >= ENOUGH_MS,
    sampling,
    healthChecks: health.size,
    unknownCalls,
    lostParents,
    selfCalls,
  };
}

/**
 * How long a request took. Taking a message may be a span of a moment with the work in a span below it that starts
 * later (Brave's "poll" and "on-message"): the time covered by both, without the wait between them.
 */
function busy(n: Node): { total: number; end: number } {
  const { s } = n;
  const below = s.kind === "consumer" ? n.down.filter((d) => d.owner === n && d.out !== d && d.s.end > s.end) : [];
  if (!below.length) return { total: s.end - s.start, end: s.end };
  const end = below.reduce((last, d) => Math.max(last, d.s.end), s.end);
  const spans = [n, ...below].map((d): [number, number] => [d.s.start, d.s.end]);
  return { total: covered(spans, s.start, end), end };
}

/** `catalog`, `catalog.shop.svc.cluster.local`: a name inside the cluster. */
const isInternal = (host: string | undefined) =>
  !!host && (!host.includes(".") || /\.(?:svc|local|internal|lan)$|\.svc\./.test(host));

function firstNamed(n: Node): Node | undefined {
  const queue = [n];
  for (const at of queue) {
    if (at.s.db || at.s.aws || at.s.peer || at.s.host) return at;
    queue.push(...at.down.filter((d) => d.s.service === n.s.service));
  }
  return undefined;
}
