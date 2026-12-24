import type { DiagramFile, DiagramNode, Simulation, TrafficShape } from "../model/types";
import type { CostInputs, NodePrices, UnitPrice } from "../model/prices";
import type { NodeCapacity } from "../sim/capacity";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { resolveProps } from "../sim/defaults";
import { deliveryLimit } from "../sim/retryPolicy";
import { resolvedTiming } from "../sim/timing";
import { compileTopology, deadLetterRoutes, simulationEdges } from "../sim/topology";
import type { NodeSimProps, NodeStatus } from "../sim/types";
import { stencilRole } from "../stencils/roles";
import { costRule, type CostKind, type CostRule, type DriverId } from "./rules";

// What a diagram would use in a month, in the quantities cloud bills are made of. Every rate comes from the
// capacity analysis (src/sim/capacity.ts) with each simulation's traffic held steady; this file only multiplies.
// Pure: the panel, the inspector and describe_diagram read the same report.

/** How cloud price lists turn an hourly price into a month's. */
export const MONTH_HOURS = 730;
export const MONTH_SECONDS = MONTH_HOURS * 3600;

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
export type CostNote = "overloaded" | "autoscaled" | "scalesToZero" | "sizeAssumed" | "deadLetters" | "waits";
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
  /** Every driver of a whole bill has a price and a quantity. */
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

/** 1 + f + f² … up to `limit` deliveries: how often a message that fails with probability `f` is delivered. */
const deliveriesOf = (f: number, limit: number) => (f >= 1 ? limit : (1 - f ** limit) / (1 - f));

export function costReport(diagram: DiagramFile, simulation?: Simulation | null): CostReport {
  const chosen = simulation ?? FREE_PLAY;
  const props = (n: DiagramNode): NodeSimProps => ({ ...n.props, ...chosen.setup?.props?.[n.id] });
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
  const analysis = analyzePlanningCapacity(diagram, sim, { status });
  // The same analysis with every caller's retries off, to say how much of a rate is attempts.
  const effective = simulationEdges(diagram, sim);
  const retry = (e: DiagramFile["edges"][number]) => (e.props?.caller as { retry?: unknown } | undefined)?.retry;
  const calm = effective.edges.some(retry)
    ? analyzePlanningCapacity(
        {
          ...effective,
          edges: effective.edges.map((e) =>
            retry(e)
              ? { ...e, props: { ...e.props, caller: { ...(e.props!.caller as object), retry: undefined } } }
              : e,
          ),
        },
        { ...sim, setup: { ...sim.setup, edges: undefined } },
        { status },
      )
    : analysis;

  const topology = compileTopology(effective);
  const dlq = deadLetterRoutes(topology);
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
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
  const deadLetters = new Map<string, number>();
  for (const node of diagram.nodes) {
    const broker = analysis.nodes[node.id];
    if (broker.role !== "queue" && broker.role !== "topic" && broker.role !== "stream") continue;
    const list: Delivery[] = [];
    const limit = deliveryLimit({ props: analysis.resolved[node.id], dlq: dlq.get(node.id) });
    for (const edge of topology.outgoing.get(node.id) ?? []) {
      const rate = analysis.connections[edge.id] ?? 0;
      if (edge.dlq || edge.deny || !(rate > 0)) continue;
      const reader = analysis.resolved[edge.to];
      const fails = analysis.nodes[edge.to].role === "processor" ? Math.min(1, reader.failureRate) : 0;
      const attempts = deliveriesOf(fails, limit);
      const inPlace = reader.retry === "inplace" || analysis.resolved[node.id].deadLetter === "skip";
      const dead = fails ** limit;
      const delivery: Delivery = {
        to: edge.to,
        rate,
        attempts,
        deliveries: inPlace ? 1 : attempts,
        handled: 1 - dead,
        batch: Math.max(1, inputsOf(edge.to).batch ?? 1),
      };
      list.push(delivery);
      incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), delivery]);
      const grave = dlq.get(node.id)?.to;
      if (grave && dead > 0) deadLetters.set(grave, (deadLetters.get(grave) ?? 0) + rate * dead);
    }
    deliveries.set(node.id, list);
  }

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
      // None of something costs nothing, whatever its price would be.
      complete: rule.bills.some((bill) =>
        bill.every((id) => lines.some((l) => l.driver === id && (l.cost !== undefined || l.quantity === 0))),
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
    const arrived = deadLetters.get(node.id) ?? 0;
    const offered = n.offered;
    const own = offered > 0 ? Math.min(offered, calm.nodes[node.id]?.offered || offered) : 0;
    const month: Step = { kind: "seconds", value: MONTH_SECONDS };
    /** Everything that arrives, with the callers' retries as their own factor. */
    const arrivals: Step[] = [
      { kind: "rate", value: own },
      month,
      ...(own && offered / own > 1.0005 ? [{ kind: "attempts" as const, value: offered / own }] : []),
    ];
    if (own && arrivals.length === 2) arrivals[0] = { kind: "rate", value: offered };
    // An autoscaled fleet is measured at its largest, not at the size it starts from.
    const most = n.resourcePlan?.max === undefined ? n.capacity : n.resourcePlan.maxCapacity;
    if (n.role === "processor" && offered > most * 1.0005) notes.add("overloaded");
    const kb = raw.messageKB;
    const chunks: Step[] = [];
    if (rule.chunkKB) {
      if (kb === undefined) notes.add("sizeAssumed");
      else if (kb > rule.chunkKB) chunks.push({ kind: "chunks", value: Math.ceil(kb / rule.chunkKB) });
    }
    const out: CostLine[] = [];
    const say = (driver: DriverId, terms: Term[]) => {
      const unknown: Unknown | undefined = !analysis.converged
        ? "loop"
        : terms.some((t) => !Number.isFinite(termValue(t)))
          ? "neverSettles"
          : undefined;
      if (unknown) return out.push({ driver, unknown, terms: [] });
      const real = terms.filter((t) => termValue(t) > 0);
      // No message reaches it: nothing to count, which isn't the same as a bill of nothing.
      if (!offered && !arrived) return out.push({ driver, unknown: "noTraffic", terms: [] });
      return out.push({ driver, terms: real, quantity: real.reduce((sum, t) => sum + termValue(t), 0) });
    };
    const needs = (driver: DriverId, unknown: Need) =>
      out.push({ driver, unknown: offered || arrived ? unknown : "noTraffic", terms: [] });
    const all = (...steps: Step[]): Term[] => [{ kind: "all", steps: [...arrivals, ...steps] }];
    const hours = (driver: DriverId, steps: Step[], terms = [{ kind: "all" as const, steps }]) =>
      out.push({ driver, terms, quantity: termValue(terms[0]) });
    const hour: Step = { kind: "hours", value: MONTH_HOURS };

    /** Work done on messages: arrivals, plus the ones a queue delivers again after a failure. */
    const again = (incoming.get(node.id) ?? []).reduce((sum, d) => sum + d.rate * (d.attempts - 1), 0);
    const redelivered: Step[] =
      again > 0 && offered > 0 ? [{ kind: "deliveries", value: (offered + again) / offered }] : [];

    if (rule.kind === "function") {
      // A batch is one invocation; only what comes from a queue, topic or stream is batched.
      const fromBrokers = (incoming.get(node.id) ?? []).reduce((sum, d) => sum + d.rate * d.attempts, 0);
      const size = Math.max(1, inputs.batch ?? 1);
      const messages = offered + again;
      const calls = messages - fromBrokers + fromBrokers / size;
      const batch: Step[] = size > 1 && fromBrokers > 0 ? [{ kind: "batch", value: messages / calls }] : [];
      say("requests", all(...redelivered, ...batch));
      if (inputs.memoryMB === undefined) needs("gbSeconds", "memoryMB");
      else {
        const ms = n.waits?.threadHoldMs ?? resolvedTiming(resolved).workMs;
        if (n.waits && n.waits.callMs > 0) notes.add("waits");
        say(
          "gbSeconds",
          all(...redelivered, { kind: "duration", value: ms / 1000 }, { kind: "gb", value: inputs.memoryMB / 1024 }),
        );
      }
    } else if (rule.kind === "service" || rule.kind === "balancer" || rule.kind === "database") {
      const replicas = steadyReplicas(n, resolved.replicas, notes);
      if (replicas === undefined) out.push({ driver: "instanceHours", unknown: "loop", terms: [] });
      else {
        const count: Step = { kind: "replicas", value: replicas };
        hours("instanceHours", [count, hour]);
        if (rule.kind === "service") {
          const r = raw.resources;
          const cpu = r?.cpuRequestMilli ?? r?.cpuLimitMilli;
          const memory = r?.memoryRequestMiB ?? r?.memoryLimitMiB;
          if (cpu) hours("vcpuHours", [count, hour, { kind: "vcpu", value: cpu / 1000 }]);
          if (memory) hours("gbHours", [count, hour, { kind: "gib", value: memory / 1024 }]);
        }
      }
      // Operations are what the database does, shown beside its hours: most plans don't bill them.
      if (rule.kind === "database" && offered > 0) operations();
    } else if (rule.kind === "store") operations();
    else if (rule.kind === "queue") {
      const read = deliveries.get(node.id) ?? [];
      const terms: Term[] = [{ kind: "sent", steps: [...arrivals, ...chunks] }];
      // Moving a failed message here is one more operation (vendors differ on billing it; counting it errs high).
      if (arrived) {
        notes.add("deadLetters");
        terms.push({ kind: "deadLettered", steps: [{ kind: "rate", value: arrived }, month, ...chunks] });
      }
      const size = (d: Delivery, most = 1) => Math.min(d.batch, most);
      const received = read.map((d) => {
        const batch = size(d, rule.receiveBatch);
        const perCall = kb === undefined || !rule.chunkKB ? 1 : Math.ceil((kb * batch) / rule.chunkKB);
        return { ...d, per: d.deliveries, batch: batch / perCall };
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
      const each = read.map((d) => ({ ...d, per: d.deliveries, batch: 1 }));
      if (rule.delivers === "volume") {
        if (kb === undefined) needs("gb", "messageKB");
        else {
          const size: Step = { kind: "gb", value: kb / 1e6 };
          say("gb", [
            { kind: "published", steps: [...arrivals, size] },
            ...calls("delivered", "deliveries", each).map((t) => ({ ...t, steps: [...t.steps, size] })),
          ]);
        }
      } else if (rule.delivers === "operations") {
        const received = calls("delivered", "deliveries", each);
        // A subscription's reader takes a message and then settles it: two operations where the vendor counts both.
        const settled = rule.settles ? calls("settled", "deliveries", each) : [];
        say("operations", [
          { kind: "published", steps: [...arrivals, ...chunks] },
          ...[...received].map((t) => ({ ...t, steps: [...t.steps, ...chunks] })),
          ...settled,
        ]);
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
    function calls(kind: TermKind, factor: StepKind, readers: (Delivery & { per: number })[]): Term[] {
      const alike = new Map<string, { rate: number; per: number; batch: number }>();
      for (const d of readers) {
        const key = `${d.per}/${d.batch}`;
        alike.set(key, { rate: (alike.get(key)?.rate ?? 0) + d.rate, per: d.per, batch: d.batch });
      }
      return [...alike.values()].map(({ rate, per, batch }) => ({
        kind,
        steps: [
          { kind: "rate", value: rate },
          month,
          ...(Math.abs(per - 1) > 1e-9 ? [{ kind: factor, value: per }] : []),
          ...(Math.abs(batch - 1) > 1e-9 ? [{ kind: "batch" as const, value: batch }] : []),
        ],
      }));
    }
  }

  /** Instances once autoscaling settles; the diagram's count otherwise. */
  function steadyReplicas(n: NodeCapacity, authored: number, notes: Set<CostNote>): number | undefined {
    const plan = n.resourcePlan;
    if (n.role !== "processor") return authored;
    if (plan?.min === undefined || plan.max === undefined) return n.replicas;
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
