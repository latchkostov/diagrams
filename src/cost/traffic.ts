import type { DiagramFile, DiagramNode, Simulation, TrafficShape } from "../model/types";
import { compileCacheConfiguration } from "../sim/cache/cacheAnalysis";
import { revisionAtLeast } from "../model/revisions";
import { resolveApiBehaviour } from "../sim/admissionPolicy";
import { callPolicy } from "../sim/callPolicy";
import { analyzeCapacity, type CapacityAnalysis, type CapacityOptions } from "../sim/capacity";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { resolveProps, type ResolvedProps } from "../sim/defaults";
import { deliveryLimit, expectedRetries } from "../sim/retryPolicy";
import { compileFilter, compileRoutes, type CompiledRoute } from "../sim/routeMatching";
import { requestResponseMs } from "../sim/timing";
import {
  brokerRole,
  callEligible,
  compileTopology,
  deadLetterRoutes,
  forwardingShare,
  outputType,
  simulationEdges,
  type CompiledEdge,
} from "../sim/topology";
import type { EdgeSimProps, NodeSimProps, NodeStatus } from "../sim/types";
import { waitingPlan } from "../sim/waitingPlan";
import { stencilRole } from "../stencils/roles";

// The steady rates Monthly use counts: arrivals, attempts, deliveries and dead letters on every connection, as
// playback would settle at. The capacity analysis (src/sim/capacity.ts) routes the traffic; what it leaves out is
// here: which attempts fail, how often a broker delivers again, and what goes on from there. The two are compared
// on random diagrams in playback.heavy.test.ts; docs/COST.md lists where they differ on purpose.

/** What a broker hands along one connection. */
export interface Delivery {
  to: string;
  /** Messages a second, each counted once however often it's delivered. */
  rate: number;
  /** Deliveries per message, and the times the reader does its work: more than that when it retries in place. */
  deliveries: number;
  attempts: number;
  /** Handled here in the end: more than one when it takes over what other readers of the queue fail. */
  handled: number;
}
export interface Traffic {
  counted: CapacityAnalysis;
  /** The same with every caller's retries off, to say how much of a rate is attempts. */
  calm: CapacityAnalysis;
  /** What Show capacity goes by, dead letters included: instance counts and "more than it can handle" only. */
  shown: CapacityAnalysis;
  /** By connection, for the ones out of brokers. */
  deliveries: ReadonlyMap<string, Delivery>;
  /** The share of a component's attempts that fail, over all it's sent. */
  failing(id: string): number;
  /** A second, by the component they are moved to. */
  buried(analysis: CapacityAnalysis): Map<string, number>;
  /** Called again and again by a reader whose messages always come back. */
  endless: ReadonlySet<string>;
  sent: boolean;
}

/** The rate a traffic shape settles at: a spike's base, a ramp's last stage. A one-off burst has none. */
export function steadyRate(shape: TrafficShape): number {
  if (shape.kind === "constant") return shape.ratePerSec;
  if (shape.kind === "spike") return shape.baseRate;
  return shape.kind === "ramp" ? (shape.stages.at(-1)?.targetRate ?? shape.startRate ?? 0) : 0;
}

/** A component's settings in a simulation. One that sets one cost input keeps the component's others. */
export function propsIn(sim: Simulation, n: DiagramNode): NodeSimProps {
  const setup = sim.setup?.props?.[n.id];
  const base = n.props as NodeSimProps | undefined;
  return {
    ...base,
    ...setup,
    ...(base?.costInputs && setup?.costInputs ? { costInputs: { ...base.costInputs, ...setup.costInputs } } : {}),
  };
}

/** The simulation if its steady traffic ran all month: no spikes, no outages, everything up. */
function steady(diagram: DiagramFile, sim: Simulation): Simulation {
  const constant = (ratePerSec: number) => ({ kind: "constant" as const, ratePerSec, durationMs: 1000 });
  return {
    ...sim,
    timeline: [],
    traffic: sim.traffic.length
      ? sim.traffic.map((p) => ({ ...p, shape: constant(steadyRate(p.shape)) }))
      : // Free play has no traffic of its own: every source sends at its own rate, as Live view plays it.
        diagram.nodes
          .filter((n) => stencilRole(n.stencil) === "source")
          .map((n) => ({
            id: n.id,
            node: n.id,
            shape: constant(
              resolveProps("source", n.label, { ...propsIn(sim, n) }, n.stencil, diagram.planning).ratePerSec,
            ),
          })),
  };
}

interface Message {
  type: string;
  route?: CompiledRoute;
}
const classKey = (id: string, m: Message) => `${id}\0${m.type}\0${m.route?.id ?? ""}`;
const share = (n: number) => Math.min(1, Math.max(0, n));

export function trafficOf(diagram: DiagramFile, chosen: Simulation): Traffic {
  const sim = steady(diagram, chosen);
  const status: Record<string, NodeStatus> = Object.fromEntries(diagram.nodes.map((n) => [n.id, "up"]));
  const effective = simulationEdges(diagram, sim);
  const { analysis: counted, chances, deliveries, endless, failing } = solve(diagram, effective, sim, status);
  const retries = (e: DiagramFile["edges"][number]) => !!(e.props?.caller as EdgeSimProps["caller"])?.retry;
  const withoutRetries = {
    ...effective,
    edges: effective.edges.map((e) =>
      retries(e) ? { ...e, props: { ...e.props, caller: { ...(e.props!.caller as object), retry: undefined } } } : e,
    ),
  };
  const calm = effective.edges.some(retries)
    ? solve(withoutRetries, withoutRetries, { ...sim, setup: { ...sim.setup, edges: undefined } }, status).analysis
    : counted;
  const graves = [...deadLetterRoutes(compileTopology(effective)).values()];
  return {
    counted,
    calm,
    shown: analyzePlanningCapacity(diagram, sim, { status, onDelivery: brokers(chances).onDelivery }),
    deliveries,
    failing,
    buried({ connections }) {
      const rates = new Map<string, number>();
      for (const { id, to } of graves) rates.set(to, (rates.get(to) ?? 0) + (connections[id] ?? 0));
      return rates;
    },
    endless,
    sent: sim.traffic.some((p) => steadyRate(p.shape) > 0),
  };
}

type Chances = ReturnType<typeof chancesOf>;

/** The settled rates. A call's outcome depends on reply times and those on retries, so it takes a round or two. */
function solve(diagram: DiagramFile, effective: DiagramFile, sim: Simulation, status: Record<string, NodeStatus>) {
  let nested: Record<string, Partial<NodeSimProps>> = {};
  let analysis: CapacityAnalysis | undefined;
  for (let round = 0; ; round++) {
    const chances = chancesOf(effective, sim, nested, analysis);
    const { onDelivery, deliveries, onPass, endless, failing } = brokers(chances);
    // A callee whose own calls fail answers with an error too, which the plan for retries reads as its failure rate.
    const setup = { ...sim.setup, props: { ...sim.setup?.props } };
    for (const [id, props] of Object.entries(nested)) setup.props[id] = { ...setup.props[id], ...props };
    const { onArrival } = chances;
    const hooks = { onArrival, onDelivery, onPass };
    analysis = analyzeCapacity(diagram, { ...sim, setup }, { status, unlimitedService: true, ...hooks });
    const next = chances.nested();
    if (round > 5 || JSON.stringify(next) === JSON.stringify(nested))
      return { analysis, chances, deliveries: deliveries(), endless: endless(), failing };
    nested = next;
  }
}

/** How likely an attempt at a component is to fail: its own errors, and from `p3-w1` its calls' as well. */
function chancesOf(
  diagram: DiagramFile,
  sim: Simulation,
  nested: Record<string, Partial<NodeSimProps>>,
  before: CapacityAnalysis | undefined,
) {
  const { planning } = diagram;
  const topology = compileTopology(diagram);
  const inputs = new Map(diagram.edges.map((e) => [e.id, e]));
  const routes = compileRoutes(planning);
  const caches = compileCacheConfiguration(diagram, sim).tables;
  const resolve = (more: Record<string, Partial<NodeSimProps>>) =>
    Object.fromEntries(
      diagram.nodes.map((n) => {
        const props = { ...propsIn(sim, n), ...more[n.id] };
        return [n.id, resolveProps(stencilRole(n.stencil), n.label, props, n.stencil, planning)];
      }),
    ) as Record<string, ResolvedProps>;
  const props = resolve({});
  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const stencils = new Map(diagram.nodes.map((n) => [n.id, n.stencil]));
  const waits = revisionAtLeast(planning?.revision, "p3-w1");
  const retries = revisionAtLeast(planning?.revision, "p3-w2");
  const { nodes: plan } = waitingPlan(diagram, resolve(nested), before?.connections);
  const filters = new Map(
    routes
      ? diagram.edges.flatMap((e) => (e.props?.requestFilter ? [[e.id, compileFilter(e.props.requestFilter)]] : []))
      : [],
  );

  /** Its own errors, as playback draws them: an API's rate before the component's. */
  function own(id: string, endpoint?: string): number {
    const { admission, failureRate } = props[id];
    if (roles.get(id) !== "processor" && !admission) return 0;
    const api =
      admission &&
      resolveApiBehaviour(
        admission.api,
        admission.endpoints.find((e) => e.id === endpoint),
      );
    return share(api?.errorRate ?? failureRate);
  }
  /** The share of a message a connection carries, by its filters. */
  const carries = (edge: CompiledEdge, m: Message, routed = false) =>
    forwardingShare(roles.get(edge.from)!, edge, m.type, routed ? "routed" : "output", filters.get(edge.id), m.route);
  const isCall = (edge: CompiledEdge) => waits && callEligible(roles.get(edge.from)!, edge, caches.has(edge.from));
  const callerRoute = (edge: CompiledEdge, m: Message): Message => {
    const role = roles.get(edge.from);
    const id = inputs.get(edge.id)?.props?.requestRouteId;
    const route = edge.sync && typeof id === "string" && role !== "gateway" ? routes?.get(id) : undefined;
    return route ? { ...m, route } : m;
  };

  const memo = new Map<string, number>();
  function fails(id: string, m: Message, endpoint?: string): number {
    const mine = own(id, endpoint);
    // What a cache answers never reaches its origin, so its calls aren't counted against it.
    if (!waits || caches.has(id)) return mine;
    const key = `${classKey(id, m)}\0${endpoint ?? ""}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    memo.set(key, mine); // A ring has no answer; the analysis says so.
    const role = roles.get(id)!;
    const out = { ...m, type: outputType(role, props[id].emits, m.type) };
    const taken = (topology.outgoing.get(id) ?? []).flatMap((edge) => {
      const sent = callerRoute(edge, out);
      const part = brokerRole(role) ? 0 : carries(edge, sent);
      return part ? [{ part, failed: isCall(edge) ? callFails(edge, sent) : 0 }] : [];
    });
    // A gateway takes one connection a message. Anything else makes all its calls, and one failure is enough.
    const calls =
      role === "gateway"
        ? taken.reduce((sum, c) => sum + c.failed / taken.length, 0)
        : 1 - taken.reduce((ok, c) => ok * (1 - c.part * c.failed), 1);
    const all = 1 - (1 - mine) * (1 - calls);
    memo.set(key, all);
    return all;
  }
  /** What a call comes to after its timeout, retries and fallback. */
  function callFails(edge: CompiledEdge, m: Message): number {
    const input = inputs.get(edge.id)!.props;
    if (input?.onMiss) return 0;
    if (edge.deny) return 1;
    const caller = input?.caller as EdgeSimProps["caller"];
    const { deadlineMs = Infinity } = callPolicy(stencils.get(edge.from)!, caller);
    const response = requestResponseMs(
      props[edge.to],
      plan.get(edge.to),
      edge.endpointId,
      Number(input?.networkDelayMs ?? 0),
    );
    const late = response >= deadlineMs;
    let failed = late ? 1 : fails(edge.to, { ...m, type: edge.emits ?? m.type }, edge.endpointId);
    if (retries && caller?.retry?.retryOn.includes(late ? "timeout" : "transient")) {
      const { attempts } = expectedRetries(caller.retry, failed, before?.connections[edge.id] ?? Infinity);
      // Each retry follows a failed attempt, so the other failures are the calls that failed in the end.
      failed = share(failed - (attempts - 1) * (1 - failed));
    }
    return retries && caller?.fallback ? 0 : failed;
  }
  /** Messages a second by component and class, as the analysis goes along. */
  const arrivals = new Map<string, Map<string, { m: Message; rate: number }>>();
  const onArrival: CapacityOptions["onArrival"] = (id, m, rate) => {
    if (!arrivals.has(id)) arrivals.set(id, new Map());
    arrivals.get(id)!.set(classKey(id, m), { m, rate });
  };
  /** Over everything a component is sent, counted as often as `times` says. */
  function average(id: string, endpoint?: string, times: (key: string) => number = () => 0): number {
    let sum = 0;
    let weight = 0;
    for (const [key, { m, rate }] of arrivals.get(id) ?? []) {
      const all = rate + times(key);
      sum += all * fails(id, m, endpoint);
      weight += all;
    }
    return weight ? sum / weight : own(id, endpoint);
  }
  /** Settings that say what a component's failed calls do to its own answers. */
  function overrides(): Record<string, Partial<NodeSimProps>> {
    if (!retries) return {};
    return Object.fromEntries(
      diagram.nodes.flatMap(({ id }): [string, Partial<NodeSimProps>][] => {
        const all = average(id);
        if (all - own(id) < 1e-9) return [];
        const { admission } = props[id];
        if (!admission) return [[id, { failureRate: all }]];
        const endpoints = admission.endpoints.map((e) => ({
          ...e,
          behaviour: { ...e.behaviour, errorRate: average(id, e.id) },
        }));
        return [[id, { api: { ...admission.api, errorRate: all }, ...(endpoints.length ? { endpoints } : {}) }]];
      }),
    );
  }
  return { topology, props, roles, own, fails, carries, isCall, average, onArrival, nested: overrides };
}

/** Failed deliveries come back to their broker until it gives up; what's given up on goes to its dead letters. */
function brokers(chances: Chances) {
  const { topology, props, roles, own, fails, carries, isCall, average } = chances;
  const graves = deadLetterRoutes(topology);
  /** The latest pass of the analysis: messages a second by connection and class, and what became of them. */
  const handed = new Map<string, Delivery & { edge: CompiledEdge; calls: number }>();
  /** The same by who receives them, to tell a delivery from a message sent straight there. */
  const received = new Map<string, Set<string>>();

  /**
   * What becomes of a group's messages, each handed to one of its readers in turn. A failed one goes back for any of
   * them to take, unless the reader keeps it while it retries; both use up the same count of attempts.
   */
  function settle(edges: readonly CompiledEdge[], m: Message, rates: readonly number[], all: number) {
    const broker = props[edges[0].from];
    const count = broker.maxDeliveryCount;
    const limit = deliveryLimit({ props: broker, dlq: graves.get(edges[0].from) });
    const readers = edges.map((edge, i) => ({
      part: all ? rates[i] / all : 0,
      failed: fails(edge.to, { ...m, type: edge.emits ?? m.type }, edge.endpointId),
      keeps: props[edge.to].retry === "inplace" || broker.deadLetter === "skip",
      deliveries: 0,
      attempts: 0,
      handled: 0,
    }));
    let left = 0;
    // The share of messages with `k` failures behind them when the broker hands them out.
    for (let k = 0, now = 1; k < count && now; k++) {
      let next = 0;
      for (const r of readers) {
        const part = now * r.part;
        const tries = r.keeps ? count - k : 1;
        const lost = r.failed ** tries;
        r.deliveries += part;
        r.attempts += part * (r.failed < 1 ? (1 - lost) / (1 - r.failed) : tries);
        r.handled += part * (1 - lost);
        if (k + tries < count) next += part * lost;
        else left += part * lost;
      }
      now = next;
    }
    // A broker that never gives up starts over with what's left.
    const rounds = limit === Infinity ? (left > 1 - 1e-9 ? Infinity : 1 / (1 - left)) : 1;
    return {
      lost: limit === Infinity ? 0 : left,
      readers: readers.map(({ part, deliveries, attempts, handled }) => {
        const each = (n: number) => (n && part ? (n / part) * rounds : 0);
        return { deliveries: each(deliveries), attempts: each(attempts), handled: each(handled) };
      }),
    };
  }

  const unending = new Set<string>();
  const onDelivery: CapacityOptions["onDelivery"] = (edges, m, rates, all, send) => {
    const { lost, readers } = settle(edges, m, rates, all);
    edges.forEach((edge, i) => {
      const key = classKey(edge.id, m);
      const calls = readers[i].attempts * (1 - own(edge.to, edge.endpointId)) || 0;
      handed.set(key, { ...readers[i], to: edge.to, rate: rates[i], edge, calls });
      const at = classKey(edge.to, { ...m, type: edge.emits ?? m.type });
      if (!received.has(at)) received.set(at, new Set());
      received.get(at)!.add(key);
    });
    const grave = graves.get(edges[0].from);
    if (grave && !grave.deny && carries(grave, m, true)) send(grave, m.type, all * lost, m.route);
  };
  /** The share of what arrives that goes on along `edge`. A call is made on every attempt, the rest once it worked. */
  const onPass: CapacityOptions["onPass"] = (edge, m, rate, injected) => {
    const call = roles.get(edge.from) === "gateway" || isCall(edge);
    let left = rate;
    let on = 0;
    if (!injected)
      for (const key of received.get(classKey(edge.from, m)) ?? []) {
        const d = handed.get(key)!;
        const part = Math.min(left, d.rate);
        left -= part;
        if (d.calls === Infinity && call) unending.add(edge.to);
        on += part * (call ? (d.calls === Infinity ? 1 : d.calls) : d.handled);
      }
    // Sent straight here, each has one attempt.
    if (left > 0) on += left * (1 - (call ? own(edge.from) : fails(edge.from, m)));
    return rate ? on / rate : 0;
  };
  /** Times a message is tried again, by the class it arrives as. */
  const again = (key: string) => {
    const times = [...(received.get(key) ?? [])].map((k) => handed.get(k)!.rate * (handed.get(k)!.attempts - 1));
    const sum = times.reduce((a, b) => a + b, 0);
    return Number.isFinite(sum) ? sum : 0;
  };
  return {
    onDelivery,
    onPass,
    failing: (id: string) => average(id, undefined, again),
    endless() {
      for (const id of unending) for (const e of topology.outgoing.get(id) ?? []) unending.add(e.to);
      return unending;
    },
    /** Every class together. */
    deliveries() {
      const all = new Map<string, Delivery>();
      for (const { edge, rate, ...d } of handed.values()) {
        if (!(rate > 0)) continue;
        const was = all.get(edge.id) ?? { to: edge.to, rate: 0, deliveries: 0, attempts: 0, handled: 0 };
        const sum = was.rate + rate;
        const mean = (a: number, b: number) => (a === b ? a : (a * was.rate + b * rate) / sum);
        all.set(edge.id, {
          to: edge.to,
          rate: sum,
          deliveries: mean(was.deliveries, d.deliveries),
          attempts: mean(was.attempts, d.attempts),
          handled: mean(was.handled, d.handled),
        });
      }
      return all;
    },
  };
}
