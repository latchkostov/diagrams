import { brokerSystem, databaseSystem } from "./products";
import type { Service, Span, TraceFile } from "./spans";

// Spans → who called whom, how often, how long and how it went (docs/research/trace-import.md § From spans to a
// diagram, § Measured numbers). Every span belongs to the request that caused it in its own service; a request's own
// time is its span minus the time covered by its outgoing calls.

/** Fewer requests than this, and no rate, error rate or p95 is claimed: a rate from 50 is good to about ±14%. */
export const ENOUGH = 50;
/** A rate needs a stretch of time too. */
const ENOUGH_MS = 10_000;
/** Sends looked at under one parent: more, and every lookup would be long. */
const MAX_BESIDE = 50;
/** Nothing for this long, and for this many times the usual pause, is a gap between two stretches of traffic. */
const GAP_MS = 60_000;
const GAP_TIMES = 20;

/** The other side of a call or a message, as a key and what's known about it. */
export type Target =
  | { kind: "service"; service: number }
  | { kind: "db"; system: string; name?: string; host?: string }
  | { kind: "aws"; api: string }
  | { kind: "host"; host: string }
  | { kind: "peer"; name: string }
  | { kind: "broker"; system: string; destination?: string; subscription: boolean };

type Broker = Extract<Target, { kind: "broker" }>;

export interface Work {
  /** Spans counted. */
  n: number;
  /** The same, each counted 1 ÷ its sampling probability times. */
  weight: number;
  failed: number;
  /** Weighted milliseconds. */
  ms: number;
  /** Weighted squares of them, for how far apart they lie. */
  squares: number;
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
  /** Own times and what each counts for, for the percentile. */
  times: [ms: number, weight: number][];
  /** All that ended in an error, weighted. `failed` holds the ones that began here: `attribute` finds them. */
  errors: number;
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
  /** From the first span's start to the last one's end, without the gaps between stretches. */
  coveredMs: number;
  /** When the first span started and the last one ended, in ms since 1970. */
  from: number;
  to: number;
  /** Separate stretches of time with nothing for long between them: exports made at different times. */
  stretches: number;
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
  /**
   * Counts every failed request once, where it began, in `work.failed`. `canFail` says whether what's drawn for a target
   * can fail in Live: if so it carries its errors, and if not whoever called it does. A question for once the
   * drawing is known.
   */
  attribute: (canFail: (target: Target) => boolean) => void;
}

export const work = (): Work => ({ n: 0, weight: 0, failed: 0, ms: 0, squares: 0, operations: new Set() });
/** The standard deviation of the times, in ms. */
export const spreadOf = (w: Work): number =>
  w.weight ? Math.sqrt(Math.max(0, w.squares / w.weight - (w.ms / w.weight) ** 2)) : 0;

function count(w: Work, weight: number, ms: number, failed: boolean, operation?: string): void {
  w.n++;
  w.weight += weight;
  w.ms += ms * weight;
  w.squares += ms * ms * weight;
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

/** The time `share` of the requests are at or under, each request counted by its weight. */
export function percentile(times: [ms: number, weight: number][], share: number): number {
  const sorted = [...times].sort((a, b) => a[0] - b[0]);
  // A hair less, so that rounding never asks for one more than there are.
  const wanted = sorted.reduce((sum, [, weight]) => sum + weight, 0) * share * (1 - 1e-9);
  let sum = 0;
  for (const [ms, weight] of sorted) if ((sum += weight) >= wanted) return ms;
  return 0;
}

/**
 * The time some requests stand for, from when each came in. A long silence, far beyond the usual pause between two, is
 * the gap between two exports: it isn't time in which nobody called. A few strays (a clock that's off) are left out.
 */
export function stretchesOf(at: number[]): { windowMs: number; count: number; trimmed: boolean } {
  const times = [...at].sort((a, b) => a - b);
  const pauses = times.slice(1).map((t, i) => t - times[i]);
  const usual = [...pauses].sort((a, b) => a - b)[Math.floor(pauses.length * 0.9)] ?? 0;
  const gap = Math.max(GAP_MS, GAP_TIMES * usual);
  const parts: number[][] = [];
  times.forEach((t, i) => {
    if (!i || pauses[i - 1] > gap) parts.push([t]);
    else parts[parts.length - 1].push(t);
  });
  // Short bursts far apart are how the traffic is, not exports: only parts that last can stand for themselves.
  const lasting = parts.filter((p) => p.length >= 10 && p[p.length - 1] - p[0] >= ENOUGH_MS);
  const strays = times.length - lasting.reduce((sum, p) => sum + p.length, 0);
  const apart = lasting.length > 0 && strays <= times.length * 0.02;
  let windowMs = 0;
  for (const part of apart ? lasting : [times]) {
    // With enough requests, the outermost 0.5% don't decide the length.
    const trim = part.length >= 200 ? Math.floor(part.length * 0.005) : 0;
    // n requests have n − 1 pauses between them: the time they stand for is n pauses long.
    const between = part.length - 1 - 2 * trim;
    if (between > 0) windowMs += ((part[part.length - 1 - trim] - part[trim]) / between) * part.length;
  }
  return {
    windowMs,
    count: apart ? lasting.length : 1,
    trimmed: times.length >= 200 || (apart && parts.length > 1),
  };
}

/** A call that failed, and the request that answered it. */
interface Failure {
  call: Call;
  key: string;
  end: number;
  request?: Node;
}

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
  /** On an outgoing call: the service called itself, which is part of the same request. */
  itself?: boolean;
  /** There's an outgoing call below it, in its own service. */
  inside?: boolean;
  /** On a request: the calls it waited for. */
  waits: [number, number][];
  /** It ended in an error, itself or in the work that goes with it. */
  failed: boolean;
  /** On a request: its calls that failed, and when the last one like it that went well began. */
  failures: Failure[];
  fine: Map<string, number>;
  /** Its failure is counted already, here or further down. */
  carried?: boolean;
}

/** Both are known, and they aren't the same. */
const differ = (a: string | undefined, b: string | undefined) => !!a && !!b && a !== b;
const isSend = (s: Span) => s.kind === "producer" || (s.kind !== "consumer" && s.messaging?.action === "send");
const isReceive = (s: Span) => s.kind !== "producer" && s.messaging?.action === "receive";
/** Receiving and settling are part of taking a message, not calls of their own. */
const isOutgoing = (s: Span) =>
  isSend(s) ||
  (s.messaging?.action !== "receive" &&
    s.messaging?.action !== "settle" &&
    (s.kind === "client" || (s.kind === "internal" && (!!s.db || !!s.peer || s.aws !== undefined))));
/** Does it say what it called? */
const names = (s: Span) => !!s.db || s.aws !== undefined || !!s.peer || !!s.host;

/** Parents and children. Several spans may share an id (Zipkin's client and server halves). */
function tree(spans: Span[]): { nodes: Node[]; byId: Map<string, Node[]> } {
  const byId = new Map<string, Node[]>();
  const nodes = spans.map((s) => {
    const n = {
      s,
      down: [],
      lost: false,
      weight: 1,
      waits: [],
      failed: s.error,
      failures: [],
      fine: new Map(),
    } as unknown as Node;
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
    const halves =
      s.kind === "server" ? byId.get(`${s.trace}\u0000${s.id}`)!.filter((o) => o !== n && o.s.kind === "client") : [];
    const ups = (s.parent ? byId.get(`${s.trace}\u0000${s.parent}`) : undefined)?.filter((o) => o !== n);
    const own = ups?.filter((o) => o.s.service === s.service);
    n.up =
      halves.find((o) => o.s.service !== s.service) ??
      halves[0] ??
      // A service that called itself has both halves: the work hangs under the one that answered.
      own?.find((o) => o.s.kind === "server") ??
      own?.[0] ??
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
  // Its own message, taken. (A request to itself goes on with the one it's in.)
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

  // ------------------------------------------------ sampling: a trace is kept or not as a whole, so it has one probability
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
  if (RATE[sampling]) for (const n of nodes) n.weight = 1 / (traces.get(n.s.trace) ?? 1);

  const services: Measured["services"] = file.services.map((s) => ({
    ...s,
    work: {
      ...work(),
      times: [],
      totalMs: 0,
      errors: 0,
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
    const own = s.peer ? s.peer === name : !s.host && s.aws === undefined && (!s.db || !!databaseSystem(name ?? ""));
    if (!own) return false;
    if (s.db) services[s.service].database ??= s.db.system;
    return true;
  };

  // ------------------------------------------------ which request each span belongs to
  const order = [...topDown(nodes)];
  /** Not requests: probes that call nothing, and waiting for messages (each message taken is one, below it). */
  const health = new Set<Node>();
  const idle = new Set<Node>();
  const selfCalls = new Map<number, number>();
  for (let i = order.length - 1; i >= 0; i--)
    order[i].inside = order[i].down.some(
      (d) =>
        d.s.service === order[i].s.service &&
        d.s.kind !== "server" &&
        d.s.kind !== "consumer" &&
        (d.inside || isOutgoing(d.s)),
    );
  /** A client's span around the calls it makes, which names nothing itself. They are the calls, unless it was answered. */
  const isWrapper = (n: Node) =>
    !!n.inside &&
    !isSend(n.s) &&
    !names(n.s) &&
    !n.down.some((d) => d.s.kind === "server" || d.s.service !== n.s.service);
  for (const n of order) {
    const { s, up } = n;
    if (up?.out && up.s.service === s.service && s.kind === "server" && up.out.s.kind === "client") {
      // The service called itself: one request, whose work and errors count once.
      n.owner = up.owner;
      up.out.itself = true;
      selfCalls.set(s.service, (selfCalls.get(s.service) ?? 0) + 1);
    } else if (enters(n)) n.owner = n;
    else {
      n.owner = up!.owner;
      n.out = up!.out;
    }
    if (!n.out && isOutgoing(s) && !isItself(n) && !isWrapper(n)) n.out = n;
    // A probe that calls nothing.
    if (n.owner === n && n.s.health && !n.down.some((d) => d.s.service !== n.s.service)) health.add(n);
    if (n.owner === n && isReceive(n.s) && (n.down.some((d) => d.s.kind === "consumer") || (!n.up && !n.down.length)))
      idle.add(n);
  }
  const counted = (n: Node) => !health.has(n) && !idle.has(n);
  // Brave's "poll" goes well while the "on-message" below it fails: one request.
  for (const n of order) if (n.owner === n) n.failed ||= workBelow(n).some((d) => d.s.error);
  /** How a call from a request went. The next one like it that goes well makes up for a failure: a retry. */
  const outcome = (owner: Node, call: Call, s: Span, failed: boolean, well: boolean, request?: Node) => {
    const key = `${keyOf(call.to)}\u0001${s.operation ?? ""}`;
    if (failed) owner.failures.push({ call, key, end: s.end, request });
    else if (well) owner.fine.set(key, Math.max(owner.fine.get(key) ?? -Infinity, s.start));
  };

  // ------------------------------------------------ requests, and what brought them
  const entryTimes: number[] = [];
  let lostParents = 0;
  const byName = new Map(file.services.map((s, i) => [s.name?.toLowerCase(), i]));
  const serviceNamed = (name: string | undefined) => (name ? byName.get(name.toLowerCase()) : undefined);
  /** The broker of a message sent or taken: from its own attributes, else the peer, unless that's a service here. */
  const brokerOf = (s: Span): Broker | undefined => {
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
  /** Sends by the span they hang under. */
  const sends = new Map<string, Node[]>();
  for (const n of order) {
    if (!isSend(n.s) || !n.s.parent) continue;
    const key = `${n.s.trace}\u0000${n.s.parent}`;
    const list = sends.get(key);
    if (!list) sends.set(key, [n]);
    else if (list.length < MAX_BESIDE) list.push(n);
  }
  /**
   * The send of a message, when the two hang under the same parent: Brave's consumer may continue the sender's request
   * rather than its send. They must share a broker or a queue, and disagree on neither; between several that could be
   * it, none is. A caller too many outside the file is better than an arrow that isn't true.
   *
   * With the parent in the file there must be one such send only, by another service and no later than the consumer: the
   * parent can have reached the consumer's service with nothing else.
   */
  const sentBeside = ({ s }: Node): Node | undefined => {
    const key = `${s.trace}\u0000${s.parent}`;
    const mine = brokerOf(s);
    if (!mine || !s.parent) return undefined;
    const inFile = byId.has(key);
    const beside = sends.get(key) ?? [];
    const fits = beside.filter((o) => {
      const theirs = brokerOf(o.s);
      if (!theirs || differ(mine.system, theirs.system) || differ(mine.destination, theirs.destination)) return false;
      if (inFile && o.s.service === s.service) return false;
      if ((inFile || o.s.service === s.service) && o.s.start > s.start) return false;
      return (!!mine.system && !!theirs.system) || (!!mine.destination && !!theirs.destination);
    });
    // Two sends to one queue come to the same.
    const exact = inFile ? undefined : fits.find((o) => mine.destination && brokerOf(o.s)!.destination);
    // A full list may have left out another one that fits.
    return exact ?? (fits.length === 1 && beside.length < MAX_BESIDE ? fits[0] : undefined);
  };
  const senderOf = (n: Node): Node | undefined => {
    const call = n.up && (n.up.out ?? n.up);
    if (call && isSend(call.s)) return call;
    const linked = n.s.links.flatMap((l) => byId.get(l) ?? []).find((o) => isSend(o.s));
    return linked ?? sentBeside(n);
  };
  /** Where a send went, when only the messages taken from it say so. One send may reach several queues. */
  const wentTo = new Map<Node, Map<string, Broker>>();
  /** When messages were taken whose sender isn't in the file, by broker and by who took them. */
  const loose = new Map<string, Map<string, number[]>>();
  const lost: Node[] = [];
  for (const n of order) {
    const { s, up } = n;
    if (n.owner !== n || !counted(n)) continue;
    const origins = services[s.service].work.origins;
    const add = (origin: Origin) => {
      count(origins[origin], n.weight, 0, n.failed, s.operation);
      if (origin !== "called") entryTimes.push(s.start);
    };
    if (s.kind === "consumer" || (isReceive(s) && !up)) {
      const producer = senderOf(n);
      if (producer) producer.answered = true;
      const sent = producer && brokerOf(producer.s);
      const mine = brokerOf(s);
      const to = self(s.service);
      // Named on one side only: it's the same queue.
      const same = mine && sent && !differ(mine.system, sent.system);
      const broker: Broker | undefined = same
        ? { ...mine, system: mine.system || sent.system, destination: mine.destination ?? sent.destination }
        : (mine ?? (sent && { ...sent }));
      if (broker) {
        const into = same || !sent ? { ...broker, destination: sent?.destination ?? broker.destination } : sent;
        if (producer && (!sent?.destination || !sent.system)) {
          const list = wentTo.get(producer) ?? new Map<string, Broker>();
          wentTo.set(producer, list.set(keyOf(into), into));
        }
        const taken = record(broker, to, true, s.messaging?.group);
        count(taken, n.weight, 0, n.failed);
        count(origins.called, n.weight, 0, n.failed);
        // An exchange, and the queue behind it.
        if (sent?.destination && broker.destination && keyOf(into) !== keyOf(broker))
          count(record(into, broker, true, undefined), n.weight, 0, false);
        if (!producer) {
          taken.loose += n.weight;
          const takers = loose.get(keyOf(broker)) ?? new Map<string, number[]>();
          loose.set(keyOf(broker), takers);
          const by = `${s.service}\u0001${s.messaging?.group ?? ""}`;
          takers
            .set(by, takers.get(by) ?? [])
            .get(by)!
            .push(s.start);
        }
      } else if (producer && producer.s.service !== s.service) {
        count(record(self(producer.s.service), to, true, undefined), n.weight, 0, n.failed);
        count(origins.called, n.weight, 0, n.failed);
      } else add("untraced");
      continue;
    }
    if (up) {
      const call = up.out;
      if (call) call.answered = true;
      if (up.s.service === s.service) {
        count(origins.called, n.weight, 0, n.failed, s.operation);
        continue;
      }
      const async = !!call && isSend(call.s);
      // The caller's clock where there is one: it includes the network, and needs no trust in the callee's.
      const ms = call ? call.s.end - call.s.start : s.end - s.start;
      const c = record(self(up.s.service), self(s.service), async, undefined);
      count(c, n.weight, ms, n.failed, s.operation);
      count(origins.called, n.weight, 0, n.failed, s.operation);
      if (call?.s.db) services[s.service].database ??= call.s.db.system;
      if (!async)
        outcome(up.owner, c, call ? { ...s, start: call.s.start, end: call.s.end } : s, n.failed, !call?.s.error, n);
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
      count(origins[origin], n.weight, 0, n.failed, n.s.operation);
      if (origin !== "called") entryTimes.push(n.s.start);
    }
  }

  // ------------------------------------------------ outgoing calls
  let unknownCalls = 0;
  for (const n of order) {
    if (n.out !== n || n.itself || !counted(n.owner)) continue;
    const { s, owner } = n;
    const send = isSend(s);
    // Sending has no cost in the simulation, so it stays in the service's own time.
    if (!send) owner.waits.push([s.start, s.end]);
    const direct = send ? brokerOf(s) : undefined;
    const brokers = [...(wentTo.get(n)?.values() ?? (direct ? [direct] : []))];
    if (brokers.length) {
      // Per message: a batch's create spans link to the send, which then only counts what they don't.
      if (s.links.some((l) => byId.get(l)?.some((o) => o !== n && isSend(o.s) && o.s.service === s.service))) continue;
      for (const broker of brokers)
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
      if (!send) outcome(owner, c, s, s.error, true);
    }
  }

  function targetOf(s: Span, from: number): Target | undefined {
    if (s.db) return { kind: "db", system: s.db.system, name: s.db.name, host: s.host };
    if (s.aws !== undefined) return { kind: "aws", api: s.aws };
    const short = s.host?.split(".")[0];
    const service =
      serviceNamed(s.peer) ?? serviceNamed(s.host) ?? (isInternal(s.host) ? serviceNamed(short) : undefined);
    if (service !== undefined && service !== from) return self(service);
    const database = s.peer && databaseSystem(s.peer);
    if (database) return { kind: "db", system: database };
    if (s.peer) return { kind: "peer", name: s.peer };
    const host = isInternal(s.host) ? short : s.host;
    // A pod by its address: nothing to call it by.
    return host && /[a-z]/.test(host.replaceAll("{id}", "")) ? { kind: "host", host } : undefined;
  }

  // Messages whose sender isn't in the file enter here: once each, however many read them. If the file has senders for
  // that broker, theirs count, unless nothing else enters at all.
  const senders = new Set([...calls.values()].map((c) => keyOf(c.to)));
  const others = entryTimes.length > 0;
  for (const [broker, takers] of loose) {
    if (others && senders.has(broker)) continue;
    const most = [...takers.values()].reduce((a, b) => (b.length > a.length ? b : a));
    for (const at of most) entryTimes.push(at);
  }

  // ------------------------------------------------ what each request took
  let first = Infinity;
  let last = -Infinity;
  for (const n of order) {
    first = Math.min(first, n.s.start);
    last = Math.max(last, n.s.end);
    if (n.owner !== n || !counted(n)) continue;
    const w = services[n.s.service].work;
    // A moment to take the message, and the work on it that starts later: without the wait between them.
    const spans = [n, ...workBelow(n)].map((d): [number, number] => [d.s.start, d.s.end]);
    const end = spans.reduce((latest, [, to]) => Math.max(latest, to), 0);
    const total = covered(spans, n.s.start, end);
    // What's covered by the work and the waits, without the waits: only waiting that took time from the work counts.
    const own = Math.max(0, covered([...spans, ...n.waits], n.s.start, end) - covered([...n.waits], n.s.start, end));
    count(w, n.weight, own, false, n.s.operation);
    if (n.failed) w.errors += n.weight;
    w.totalMs += total * n.weight;
    w.times.push([own, n.weight]);
    if (n.s.instance) w.instances.add(n.s.instance);
  }

  const { windowMs, count: stretches, trimmed } = stretchesOf(entryTimes);
  return {
    services,
    calls: [...calls.values()],
    traces: traces.size,
    entries: entryTimes.length,
    windowMs,
    from: first,
    to: last,
    coveredMs: trimmed ? windowMs : Math.max(0, last - first),
    stretches,
    rateMeasured: entryTimes.length >= ENOUGH && windowMs >= ENOUGH_MS,
    sampling,
    healthChecks: health.size,
    unknownCalls,
    lostParents,
    selfCalls,
    attribute,
  };

  function attribute(canFail: (target: Target) => boolean): void {
    // From the inside out: what a request passed on is settled before the request.
    for (let i = order.length - 1; i >= 0; i--) {
      const n = order[i];
      if (n.owner !== n || !n.failed || !counted(n)) continue;
      const passedOn = n.failures.some(
        (f) => (n.fine.get(f.key) ?? -Infinity) < f.end && (f.request ? f.request.carried : canFail(f.call.to)),
      );
      const here = !passedOn && canFail(self(n.s.service));
      if (here) services[n.s.service].work.failed += n.weight;
      n.carried = passedOn || here;
    }
  }
}

/**
 * Taking a message may be a span of a moment, with the work in a span below it that starts later (Brave's "poll" and
 * "on-message"). Those spans.
 */
const workBelow = (n: Node): Node[] =>
  n.s.kind === "consumer" ? n.down.filter((d) => d.owner === n && d.out !== d && d.s.end > n.s.end) : [];

/** `catalog`, `catalog.shop.svc.cluster.local`: a name inside the cluster. */
const isInternal = (host: string | undefined) =>
  !!host && (!host.includes(".") || /\.(?:svc|local|internal|lan)$|\.svc\./.test(host));

function firstNamed(n: Node): Node | undefined {
  const queue = [n];
  for (const at of queue) {
    if (names(at.s)) return at;
    queue.push(...at.down.filter((d) => d.s.service === n.s.service));
  }
  return undefined;
}
