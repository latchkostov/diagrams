import type { DiagramFile, DiagramNode, Simulation, TrafficShape } from "../model/types";
import type { CostInputs, NodePrices, UnitPrice } from "../model/prices";
import { revisionAtLeast } from "../model/revisions";
import { analyzeCapacity, type CapacityOptions, type NodeCapacity } from "../sim/capacity";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { resolveProps } from "../sim/defaults";
import { deliveryLimit } from "../sim/retryPolicy";
import { resolvedTiming } from "../sim/timing";
import {
  callEligible,
  compileTopology,
  deadLetterRoutes,
  forwardingShare,
  outputType,
  simulationEdges,
  type CompiledEdge,
} from "../sim/topology";
import type { NodeSimProps, NodeStatus } from "../sim/types";
import { waitingPlan, type WaitCapacity } from "../sim/waitingPlan";
import { stencilRole } from "../stencils/roles";
import { costRule, type CostKind, type CostRule, type DriverId } from "./rules";

// What a diagram would use in a month, in the quantities cloud bills are made of. Every rate comes from the
// analysis behind Show capacity (src/sim/capacityPlanning.ts) with each simulation's traffic held steady and its dead
// letters sent on; this file only multiplies. That analysis takes plain gateways and stores to answer at once. A
// function is billed while it waits for them, so its billed time alone comes from their real response times.
// Pure: the panel, the inspector and describe_diagram read the same report.

/** How cloud price lists turn an hourly price into a month's. */
export const MONTH_HOURS = 730;
export const MONTH_SECONDS = MONTH_HOURS * 3600;
/** The diagram's kB are 1,000 bytes. Vendors' steps of "64 KB" are 1,024 each, and a TiB is 2^40 bytes. */
const KIB = 1.024;
export const KB_PER_TIB = 2 ** 40 / 1000;

export type StepKind =
  | "rate"
  | "seconds"
  | "hours"
  | "attempts"
  | "deliveries"
  | "handled"
  | "batch"
  | "chunks"
  | "duration"
  | "gb"
  | "memory"
  | "tib"
  | "replicas"
  | "shards"
  | "units"
  | "vcpu"
  | "gib"
  | "tokens"
  | "share";
/** One factor of a product. A batch is the messages taken at a time, so it divides. */
export interface Step {
  kind: StepKind;
  value: number;
}
export type TermKind = "all" | "sent" | "received" | "settled" | "published" | "delivered" | "deadLettered";
export interface Term {
  kind: TermKind;
  steps: Step[];
}
/** What the diagram doesn't say yet, and the component setting that would. */
export type Need = "memoryMB" | "messageKB" | "inputTokens" | "outputTokens" | "ingestUnits";
export type Unknown = "noTraffic" | "loop" | "neverSettles" | Need;

export interface CostLine {
  driver: DriverId;
  /** Units in a month; undefined when it can't be worked out, and `unknown` says why. Never 0 for "don't know". */
  quantity?: number;
  unknown?: Unknown;
  /** Their products add up to the quantity. */
  terms: Term[];
  price?: UnitPrice;
  /** Whose price it is: every component of this kind, or this one's own. */
  from?: "kind" | "own";
  cost?: number;
}
export type CostNote =
  | "overloaded"
  | "readersBehind"
  | "autoscaled"
  | "scalesToZero"
  | "sizeAssumed"
  | "deadLetters"
  | "waits"
  | "leastTime";
/** The numbers count traffic that wouldn't be served, so a row says these without being opened. */
export const WARNINGS: ReadonlySet<CostNote> = new Set(["overloaded", "readersBehind"]);
export interface CostRow {
  id: string;
  label: string;
  stencil: string;
  kind: CostKind;
  rule: CostRule;
  lines: CostLine[];
  notes: CostNote[];
  inputs: CostInputs;
  /** The month's cost in `currency`, once any line has a price. */
  cost?: number;
  /** Every line the vendor bills has a price and a quantity. */
  complete: boolean;
  /** This component's own prices are in another currency than the diagram's, so the total leaves it out. */
  currency?: string;
  /** Its own prices were typed for another kind of component, and aren't used. */
  stale?: NodePrices;
}
export interface CostReport {
  rows: CostRow[];
  /** Components this version has no rule for. */
  notCounted: { id: string; label: string; stencil: string }[];
  currency?: string;
  asOf?: string;
  /** Undefined until something has a price. */
  total?: number;
  /** Components the total leaves out, whole or in part. */
  missing: number;
  /** A spike, ramp or burst was read as its steady rate. */
  shaped: boolean;
  traffic: boolean;
}

const FREE_PLAY: Simulation = { id: "", title: "", traffic: [] };

/** The rate a traffic shape settles at: a spike's base, a ramp's last stage. A one-off burst has none. */
export function steadyRate(shape: TrafficShape): number {
  if (shape.kind === "constant") return shape.ratePerSec;
  if (shape.kind === "spike") return shape.baseRate;
  return shape.kind === "ramp" ? (shape.stages.at(-1)?.targetRate ?? shape.startRate ?? 0) : 0;
}

/** The simulation if its steady traffic ran all month: no spikes, no outages, everything up. */
function steady(sim: Simulation): Simulation {
  return {
    ...sim,
    timeline: [],
    traffic: sim.traffic.map((p) => ({
      ...p,
      shape: { kind: "constant", ratePerSec: steadyRate(p.shape), durationMs: 1000 },
    })),
  };
}

const product = (steps: Step[]) =>
  steps.reduce((value, s) => (s.kind === "batch" ? value / s.value : value * s.value), 1);
export const termValue = (term: Term) => product(term.steps);

const ONCE = { to: "", deliveries: 1, attempts: 1, handled: 1, batch: 1, per: 1 };
/** The rest of a rate, without what rounding leaves of it. */
const without = (all: number, part: number) => (all - part > all * 1e-9 ? all - part : 0);

/** 1 + f + f² … up to `limit` deliveries: how often a message that fails with probability `f` is delivered. */
const deliveriesOf = (f: number, limit: number) => (f >= 1 ? limit : (1 - f ** limit) / (1 - f));

export function costReport(diagram: DiagramFile, simulation?: Simulation | null): CostReport {
  const chosen = simulation ?? FREE_PLAY;
  // A simulation that sets one cost input keeps the component's others.
  const props = (n: DiagramNode): NodeSimProps => {
    const setup = chosen.setup?.props?.[n.id];
    const base = n.props as NodeSimProps | undefined;
    return {
      ...base,
      ...setup,
      ...(base?.costInputs && setup?.costInputs ? { costInputs: { ...base.costInputs, ...setup.costInputs } } : {}),
    };
  };
  let sim = steady(chosen);
  const status: Record<string, NodeStatus> = Object.fromEntries(diagram.nodes.map((n) => [n.id, "up"]));
  // Free play has no traffic of its own: every source sends at its own rate, as Live view plays it.
  if (!chosen.traffic.length)
    sim = {
      ...sim,
      traffic: diagram.nodes
        .filter((n) => stencilRole(n.stencil) === "source")
        .map((n) => ({
          id: n.id,
          node: n.id,
          shape: {
            kind: "constant",
            ratePerSec: resolveProps("source", n.label, { ...props(n) }, n.stencil, diagram.planning).ratePerSec,
            durationMs: 1000,
          },
        })),
    };
  const effective = simulationEdges(diagram, sim);
  const topology = compileTopology(effective);
  const dlq = deadLetterRoutes(topology);
  const played = new Map(
    diagram.nodes.map((n) => {
      const role = stencilRole(n.stencil);
      return [n.id, { role, props: resolveProps(role, n.label, { ...props(n) }, n.stencil, diagram.planning) }];
    }),
  );
  /** The share of what `edge` delivers that fails every delivery, and how many there are. */
  const failing = (edge: CompiledEdge) => {
    const reader = played.get(edge.to)!;
    const fails = reader.role === "processor" ? Math.min(1, reader.props.failureRate) : 0;
    const limit = deliveryLimit({ props: played.get(edge.from)!.props, dlq: dlq.get(edge.from) });
    return { fails, limit, dead: fails ** limit };
  };
  const options: CapacityOptions = {
    status,
    // What fails every delivery leaves on the broker's dead-letter route as it was published, as in playback.
    onDelivery(edge, { type, route }, rate, send) {
      const grave = dlq.get(edge.from);
      if (grave && !grave.deny && forwardingShare(played.get(edge.from)!.role, grave, type, "routed"))
        send(grave, type, rate * failing(edge).dead, route);
    },
  };
  let analysis = analyzePlanningCapacity(diagram, sim, options);
  // A call back on a message type that never comes isn't a loop, though the waiting plan takes it for one.
  const unused = unusedCalls();
  const used = (d: DiagramFile): DiagramFile =>
    unused.size ? { ...d, edges: d.edges.filter((e) => !unused.has(e.id)) } : d;
  const trimmed = !analysis.converged && unused.size > 0;
  if (trimmed) analysis = analyzePlanningCapacity(used(diagram), sim, options);
  const analyze = (d: DiagramFile, s: Simulation) => analyzePlanningCapacity(trimmed ? used(d) : d, s, options);
  // The same analysis with every caller's retries off, to say how much of a rate is attempts.
  const retry = (e: DiagramFile["edges"][number]) => (e.props?.caller as { retry?: unknown } | undefined)?.retry;
  const calm = effective.edges.some(retry)
    ? analyze(
        {
          ...effective,
          edges: effective.edges.map((e) =>
            retry(e)
              ? { ...e, props: { ...e.props, caller: { ...(e.props!.caller as object), retry: undefined } } }
              : e,
          ),
        },
        { ...sim, setup: { ...sim.setup, edges: undefined } },
      )
    : analysis;

  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  // How long each function runs, replies included. Waiting changes what a thread can do only from p3-w1, but a bill
  // counts it whatever the file's revision.
  let waits: ((id: string) => Pick<WaitCapacity, "workMs" | "memoryResidenceMs"> | undefined) | undefined;
  const waitOf = (id: string) => {
    if (!waits) {
      const real = analyzeCapacity(used(diagram), sim, { ...options, unlimitedService: true });
      if (revisionAtLeast(diagram.planning?.revision, "p3-w1")) waits = (id) => real.nodes[id].waits;
      else {
        const waiting: DiagramFile = { ...used(effective), planning: { ...effective.planning, revision: "p3-w1" } };
        const { nodes } = waitingPlan(waiting, real.resolved);
        waits = (id) => nodes.get(id);
      }
    }
    return waits(id);
  };
  const inputsOf = (id: string): CostInputs => props(byId.get(id)!).costInputs ?? {};

  /** Failed deliveries: a broker delivers again, which the analysis leaves out of the reader's rate. */
  interface Delivery {
    to: string;
    rate: number;
    /** Deliveries per message, and the times the reader does its work. */
    deliveries: number;
    attempts: number;
    handled: number;
    batch: number;
  }
  const deliveries = new Map<string, Delivery[]>();
  const incoming = new Map<string, Delivery[]>();
  for (const node of diagram.nodes) {
    const broker = analysis.nodes[node.id];
    if (broker.role !== "queue" && broker.role !== "topic" && broker.role !== "stream") continue;
    const list: Delivery[] = [];
    const single = costRule(node.stencil)?.single;
    for (const edge of topology.outgoing.get(node.id) ?? []) {
      const rate = analysis.connections[edge.id] ?? 0;
      if (edge.dlq || edge.deny || !(rate > 0)) continue;
      const reader = analysis.resolved[edge.to];
      const { fails, limit, dead } = failing(edge);
      const attempts = deliveriesOf(fails, limit);
      const inPlace = reader.retry === "inplace" || analysis.resolved[node.id].deadLetter === "skip";
      const delivery: Delivery = {
        to: edge.to,
        rate,
        attempts,
        deliveries: inPlace ? 1 : attempts,
        handled: 1 - dead,
        batch: single ? 1 : Math.max(1, inputsOf(edge.to).batch ?? 1),
      };
      list.push(delivery);
      incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), delivery]);
    }
    deliveries.set(node.id, list);
  }
  /** What arrives at a component on dead-letter routes. */
  const deadLetters = ({ connections }: typeof analysis) => {
    const rates = new Map<string, number>();
    for (const { id, to } of dlq.values()) rates.set(to, (rates.get(to) ?? 0) + (connections[id] ?? 0));
    return rates;
  };
  const buried = deadLetters(analysis);
  const calmlyBuried = deadLetters(calm);

  const prices = diagram.prices;
  const rows: CostRow[] = [];
  const notCounted: CostReport["notCounted"] = [];
  for (const node of diagram.nodes) {
    const rule = costRule(node.stencil);
    if (!rule) {
      notCounted.push({ id: node.id, label: node.label, stencil: node.stencil });
      continue;
    }
    const inputs = inputsOf(node.id);
    const notes = new Set<CostNote>();
    const lines = linesOf(node, rule, inputs, notes);
    const own = inputs.prices;
    const usable = own?.for === node.stencil ? own : undefined;
    const kind = prices && Object.hasOwn(prices.stencils, node.stencil) ? prices.stencils[node.stencil] : undefined;
    // A component's own prices replace its kind's all together: one bill never mixes two lists or two currencies.
    const list = usable?.drivers ?? kind;
    for (const line of lines) {
      if (!list || !Object.hasOwn(list, line.driver)) continue;
      line.price = list[line.driver];
      line.from = usable ? "own" : "kind";
      if (line.quantity !== undefined) line.cost = (line.quantity / line.price.per) * line.price.price;
    }
    const costs = lines.flatMap((l) => (l.cost === undefined ? [] : [l.cost]));
    rows.push({
      id: node.id,
      label: node.label,
      stencil: node.stencil,
      kind: rule.kind,
      rule,
      lines,
      notes: [...notes],
      inputs,
      ...(costs.length ? { cost: costs.reduce((a, b) => a + b, 0) } : {}),
      complete: rule.bills.some((bill) =>
        bill.every((id) => {
          const l = lines.find((l) => l.driver === id);
          // None of something costs nothing, whatever its price would be.
          return l ? l.cost !== undefined || l.quantity === 0 : rule.bills.length === 1;
        }),
      ),
      ...(usable ? { currency: usable.currency } : {}),
      ...(own && !usable ? { stale: own } : {}),
    });
  }

  const priced = rows.filter((r) => r.cost !== undefined);
  const currency = prices?.currency ?? priced[0]?.currency;
  const dates: string[] = [];
  let total: number | undefined;
  let missing = 0;
  for (const row of rows) {
    const foreign = row.currency !== undefined && row.currency !== currency;
    if (!foreign) delete row.currency;
    if (row.cost !== undefined && !foreign) {
      total = (total ?? 0) + row.cost;
      dates.push(row.inputs.prices && !row.stale ? row.inputs.prices.asOf : prices!.asOf);
    }
    if (foreign || !row.complete) missing++;
  }
  return {
    rows,
    notCounted,
    ...(currency ? { currency } : {}),
    ...(dates.length ? { asOf: dates.sort()[0] } : {}),
    ...(total === undefined ? {} : { total }),
    missing,
    shaped: chosen.traffic.some((p) => p.shape.kind !== "constant"),
    traffic: sim.traffic.some((p) => steadyRate(p.shape) > 0),
  };

  function linesOf(node: DiagramNode, rule: CostRule, inputs: CostInputs, notes: Set<CostNote>): CostLine[] {
    const n = analysis.nodes[node.id];
    const resolved = analysis.resolved[node.id];
    const raw = props(node);
    const { offered } = n;
    /** Failed messages moved here, and everything else that arrives. */
    const dead = buried.get(node.id) ?? 0;
    const sent = without(offered, dead);
    const own = Math.min(sent, without(calm.nodes[node.id].offered, calmlyBuried.get(node.id) ?? 0) || sent);
    const month: Step = { kind: "seconds", value: MONTH_SECONDS };
    /** What's sent here, with the callers' retries as their own factor. */
    const arrivals: Step[] =
      sent > own * 1.0005
        ? [{ kind: "rate", value: own }, month, { kind: "attempts", value: sent / own }]
        : [{ kind: "rate", value: sent }, month];
    const moved: Step[] = [{ kind: "rate", value: dead }, month];
    /** Everything that arrives. Dead letters are arrivals like any other, on a line of the working of their own. */
    const inbound = (kind: TermKind, ...steps: Step[]): Term[] => [
      ...(sent || !dead ? [{ kind, steps: [...arrivals, ...steps] }] : []),
      ...(dead ? [{ kind: "deadLettered" as const, steps: [...moved, ...steps] }] : []),
    ];
    // Machines cost the same however much arrives; everything else counts traffic that wouldn't be served.
    if (!["service", "balancer", "database"].includes(rule.kind)) {
      const read = deliveries.get(node.id);
      if (!read && overloaded(n)) notes.add("overloaded");
      if (read?.some((d) => overloaded(analysis.nodes[d.to]))) notes.add("readersBehind");
    }
    const kb = raw.messageKB;
    if (rule.chunkKB && kb === undefined) notes.add("sizeAssumed");
    /** Billed parts of a call that carries this many messages. */
    const partsOf = (messages = 1) =>
      kb === undefined || !rule.chunkKB ? 1 : Math.max(1, Math.ceil((kb * messages) / (rule.chunkKB * KIB) - 1e-9));
    const parts = partsOf();
    const chunks: Step[] = parts > 1 ? [{ kind: "chunks", value: parts }] : [];
    const out: CostLine[] = [];
    const say = (driver: DriverId, terms: Term[]) => {
      const unknown: Unknown | undefined = !analysis.converged
        ? "loop"
        : terms.some((t) => !Number.isFinite(termValue(t)))
          ? "neverSettles"
          : undefined;
      if (unknown) return out.push({ driver, unknown, terms: [] });
      // No message reaches it: nothing to count, which isn't the same as a bill of nothing.
      if (!offered) return out.push({ driver, unknown: "noTraffic", terms: [] });
      if (terms.some((t) => t.kind === "deadLettered")) notes.add("deadLetters");
      const some = terms.filter((t) => termValue(t) > 0);
      // A real zero ("× 0%") keeps the working that says why.
      const shown = some.length ? some : terms.slice(0, 1);
      return out.push({ driver, terms: shown, quantity: shown.reduce((sum, t) => sum + termValue(t), 0) });
    };
    const needs = (driver: DriverId, unknown: Need) =>
      out.push({ driver, unknown: offered ? unknown : "noTraffic", terms: [] });
    const all = (...steps: Step[]) => inbound("all", ...steps);
    const hours = (driver: DriverId, steps: Step[], terms = [{ kind: "all" as const, steps }]) =>
      out.push({ driver, terms, quantity: termValue(terms[0]) });
    const hour: Step = { kind: "hours", value: MONTH_HOURS };

    if (rule.kind === "function") {
      const read = incoming.get(node.id) ?? [];
      /** Work done on messages: arrivals, plus the ones a queue delivers again after a failure. */
      const messages = sent + read.reduce((sum, d) => sum + d.rate * (d.attempts - 1), 0);
      const redelivered: Step[] = messages > sent ? [{ kind: "deliveries", value: messages / sent }] : [];
      // A batch is one invocation; only what comes from a queue, topic or stream is batched.
      const saved = read.reduce((sum, d) => sum + d.rate * d.attempts * (1 - 1 / d.batch), 0);
      const batch: Step[] = saved > 0 ? [{ kind: "batch", value: messages / (messages - saved) }] : [];
      /** `steps` for what's sent here and taken from brokers. Dead letters come once, and one at a time. */
      const runs = (steps: Step[], once: Step[]): Term[] => [
        ...inbound("all", ...steps).filter((t) => t.kind === "all"),
        ...inbound("all", ...once).filter((t) => t.kind === "deadLettered"),
      ];
      say("requests", runs([...redelivered, ...batch], []));
      if (inputs.memoryMB === undefined) needs("gbSeconds", "memoryMB");
      else {
        // Billed until it returns: its own work and every reply it waits for, whether or not a thread is held.
        const wait = waitOf(node.id);
        const ms = wait?.memoryResidenceMs ?? resolvedTiming(resolved).workMs;
        if (wait && ms > wait.workMs) notes.add("waits");
        const billed = (time: number): Step[] => [
          { kind: "duration", value: time / 1000 },
          { kind: "memory", value: inputs.memoryMB! / 1024 },
        ];
        const least = rule.leastMs ?? 0;
        /** A run takes as long as all its messages, and the minimum is a run's. */
        const run = (size: number) => billed(Math.max(size * ms, least));
        const direct = without(
          sent,
          read.reduce((sum, d) => sum + d.rate, 0),
        );
        const sizes = new Set(read.map((d) => d.batch));
        if (direct || !read.length) sizes.add(1);
        if (!Number.isFinite(ms)) out.push({ driver: "gbSeconds", unknown: "loop", terms: [] });
        else if ([...sizes, ...(dead ? [1] : [])].every((size) => size * ms >= least))
          say("gbSeconds", runs([...redelivered, ...billed(ms)], billed(ms)));
        else {
          notes.add("leastTime");
          const [size] = sizes;
          if (sizes.size === 1) say("gbSeconds", runs([...redelivered, ...batch, ...run(size)], run(1)));
          else {
            // Runs of several sizes aren't billed as their average would be, so each kind is counted by itself.
            const kinds = [
              ...read.map((d) => ({ ...d, per: d.attempts })),
              ...(direct ? [{ ...ONCE, rate: direct }] : []),
            ];
            const each = kinds.flatMap((d) =>
              calls("all", "deliveries", [d]).map((t) => ({ ...t, steps: [...t.steps, ...run(d.batch)] })),
            );
            say("gbSeconds", [...each, ...runs([], run(1)).filter((t) => t.kind === "deadLettered")]);
          }
        }
      }
    } else if (rule.kind === "service" || rule.kind === "balancer" || rule.kind === "database") {
      const replicas = steadyReplicas(n, notes);
      if (replicas === undefined) out.push({ driver: "instanceHours", unknown: "loop", terms: [] });
      else {
        const count: Step = { kind: "replicas", value: replicas };
        const r = rule.kind === "service" ? raw.resources : undefined;
        const cpu = r?.cpuRequestMilli ?? r?.cpuLimitMilli;
        const memory = r?.memoryRequestMiB ?? r?.memoryLimitMiB;
        const bySecond = !!rule.drivers.vcpuSeconds;
        const time = bySecond ? month : hour;
        if (!(bySecond && cpu && memory)) hours("instanceHours", [count, hour]);
        if (cpu) hours(bySecond ? "vcpuSeconds" : "vcpuHours", [count, time, { kind: "vcpu", value: cpu / 1000 }]);
        if (memory) hours(bySecond ? "gibSeconds" : "gbHours", [count, time, { kind: "gib", value: memory / 1024 }]);
      }
      // Operations are what the database does, shown beside its hours: most plans don't bill them.
      if (rule.kind === "database" && offered > 0) operations();
    } else if (rule.kind === "store") operations();
    else if (rule.kind === "queue") {
      const read = deliveries.get(node.id) ?? [];
      // Moving a failed message here is one more operation (vendors differ on billing it; counting it errs high).
      const terms = inbound("sent", ...chunks);
      const size = (d: Delivery, most = 1) => Math.min(d.batch, most);
      // Ten big messages don't fit in one receive, and what fits is billed by its size together.
      const fit = kb && rule.receiveKB ? Math.max(1, Math.floor((rule.receiveKB * KIB) / kb + 1e-9)) : Infinity;
      const received = read.map((d) => {
        const batch = Math.min(size(d, rule.receiveBatch), fit);
        return { ...d, per: d.deliveries, batch, parts: partsOf(batch) };
      });
      const settled = read.map((d) => ({
        ...d,
        per: rule.settles === "success" ? d.handled : d.deliveries,
        batch: size(d, rule.deleteBatch),
      }));
      terms.push(...calls("received", "deliveries", received));
      terms.push(...calls("settled", rule.settles === "success" ? "handled" : "deliveries", settled));
      say("operations", terms);
    } else if (rule.kind === "topic") {
      const read = deliveries.get(node.id) ?? [];
      const each = read.map((d) => ({ ...d, per: d.deliveries, batch: 1, parts }));
      if (rule.delivers === "volume") {
        if (kb === undefined) needs("tib", "messageKB");
        else {
          const size: Step = { kind: "tib", value: kb / KB_PER_TIB };
          say("tib", [
            ...inbound("published", size),
            ...calls("delivered", "deliveries", each).map((t) => ({ ...t, steps: [...t.steps, size] })),
          ]);
        }
      } else if (rule.delivers === "operations") {
        const received = calls("delivered", "deliveries", each);
        // A subscription's reader takes a message and then settles it: two operations where the vendor counts both.
        const settled = rule.settles
          ? calls(
              "settled",
              "deliveries",
              each.map((d) => ({ ...d, parts: 1 })),
            )
          : [];
        say("operations", [...inbound("published", ...chunks), ...received, ...settled]);
      } else {
        say(rule.delivers === "outside" ? "requests" : "events", all(...chunks));
        if (rule.delivers === "outside") {
          const outside = each.filter((d) => !["aws.sqs", "aws.lambda"].includes(byId.get(d.to)!.stencil));
          if (outside.length) say("deliveries", calls("delivered", "deliveries", outside));
        }
      }
    } else if (rule.kind === "stream") {
      if (rule.drivers.shardHours) hours("shardHours", [{ kind: "shards", value: resolved.partitions }, hour]);
      else if (raw.ingestUnits === undefined) out.push({ driver: "unitHours", unknown: "ingestUnits", terms: [] });
      else hours("unitHours", [{ kind: "units", value: raw.ingestUnits }, hour]);
      say("events", all(...chunks));
    } else if (rule.kind === "gateway") say("requests", all());
    else if (rule.kind === "cdn") {
      say("requests", all());
      if (kb !== undefined) say("gb", all({ kind: "gb", value: kb / 1e6 }));
    } else if (rule.kind === "model") {
      say("requests", all());
      const cost = resolved.admission ? raw.api?.costPerRequest : undefined;
      for (const driver of ["inputTokens", "outputTokens"] as const) {
        const tokens = inputs[driver] ?? cost?.[driver];
        if (tokens === undefined) needs(driver, driver);
        else say(driver, all({ kind: "tokens", value: tokens }));
      }
    }
    // A stream's or service's hours come before what flows through them, in the rule's own order.
    const order = Object.keys(rule.drivers);
    return out.sort((a, b) => order.indexOf(a.driver) - order.indexOf(b.driver));

    function operations() {
      if (inputs.writePercent === undefined) return void say("operations", all());
      const writes = inputs.writePercent / 100;
      say("reads", all({ kind: "share", value: 1 - writes }));
      say("writes", all({ kind: "share", value: writes }));
    }
    /** Billed calls to readers. Readers that work alike share a line of the working. */
    function calls(kind: TermKind, factor: StepKind, readers: (Delivery & { per: number; parts?: number })[]): Term[] {
      const alike = new Map<string, { rate: number; per: number; batch: number; parts: number }>();
      for (const { rate, per, batch, parts = 1 } of readers) {
        const key = `${per}/${batch}/${parts}`;
        alike.set(key, { rate: (alike.get(key)?.rate ?? 0) + rate, per, batch, parts });
      }
      return [...alike.values()].map(({ rate, per, batch, parts }) => ({
        kind,
        steps: [
          { kind: "rate", value: rate },
          month,
          ...(Math.abs(per - 1) > 1e-9 ? [{ kind: factor, value: per }] : []),
          ...(Math.abs(batch - 1) > 1e-9 ? [{ kind: "batch" as const, value: batch }] : []),
          ...(parts > 1 ? [{ kind: "chunks" as const, value: parts }] : []),
        ],
      }));
    }
  }

  /** Calls whose connection takes only message types that never reach its start. */
  function unusedCalls(): Set<string> {
    const reached = new Set<string>();
    const carried = new Set<string>();
    const queue: [id: string, type: string][] = sim.traffic.map((p) => [
      p.node,
      p.messageType ?? analysis.resolved[p.node]?.messageType,
    ]);
    for (const [id, type] of queue) {
      const props = analysis.resolved[id];
      const key = JSON.stringify([id, type]);
      if (!props || reached.has(key)) continue;
      reached.add(key);
      const { role } = analysis.nodes[id];
      const out = outputType(role, props.emits, type);
      for (const edge of topology.edges) {
        if (edge.from !== id || !forwardingShare(role, edge, out, "injected")) continue;
        carried.add(edge.id);
        if (!edge.deny) queue.push([edge.to, edge.emits ?? out]);
      }
    }
    return new Set(
      topology.edges
        .filter((e) => callEligible(analysis.nodes[e.from].role, e, true) && !carried.has(e.id))
        .map((e) => e.id),
    );
  }

  /** An autoscaled fleet is measured at its largest, not at the size it starts from. */
  function overloaded(n: NodeCapacity): boolean {
    return n.offered > (n.resourcePlan?.max === undefined ? n.capacity : n.resourcePlan.maxCapacity) * 1.0005;
  }

  /** Instances once autoscaling settles; the diagram's count otherwise. */
  function steadyReplicas(n: NodeCapacity, notes: Set<CostNote>): number | undefined {
    const plan = n.resourcePlan;
    if (n.role !== "processor" || plan?.min === undefined || plan.max === undefined) return n.replicas;
    if (!analysis.converged) return undefined;
    notes.add("autoscaled");
    if (plan.min === 0) notes.add("scalesToZero");
    if (!n.offered) return plan.min;
    // A policy whose own target gives a count says how many; one that follows a queue adds until it keeps up.
    const wanted =
      plan.targetReplicas ??
      (plan.perReplica > 0 && Number.isFinite(plan.perReplica) ? Math.ceil(n.offered / plan.perReplica) : plan.initial);
    return Math.min(plan.max, Math.max(plan.min, wanted, 1));
  }
}
