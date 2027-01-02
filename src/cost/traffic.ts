import type { DiagramFile, DiagramNode, Simulation, TrafficShape } from "../model/types";
import { compileCacheConfiguration } from "../sim/cache/cacheAnalysis";
import { routeTableCapable } from "../model/requestRouting";
import { revisionAtLeast } from "../model/revisions";
import { resolveApiBehaviour } from "../sim/admissionPolicy";
import { budgetRate } from "../sim/budgetRate";
import { callPolicy } from "../sim/callPolicy";
import {
  analyzeCapacity,
  MAY_LAG,
  type CapacityAnalysis,
  type CapacityOptions,
  type NodeCapacity,
  type Rates,
} from "../sim/capacity";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { resolveProps, type ResolvedProps } from "../sim/defaults";
import { deliveryLimit } from "../sim/retryPolicy";
import { expectedRetries } from "../sim/expectedRetries";
import { chooseAction, compileFilter, compileRoutes, compileTable } from "../sim/routeMatching";
import { resolvedTiming } from "../sim/timing";
import { requestResponseMs } from "../sim/responseTime";
import {
  brokerRole,
  callEligible,
  compileTopology,
  deadLetterRoutes,
  isDlqEdge,
  forwardingShare,
  forwardingTargets,
  outputType,
  simulationEdges,
  type CompiledEdge,
} from "../sim/topology";
import type { EdgeSimProps, NodeSimProps, NodeStatus } from "../sim/types";
import { compileWaitingPlan, waitingPlan, type CallPlans } from "../sim/waitingPlan";
import { stencilRole } from "../stencils/roles";
import { flowOrder, loopSettler } from "./loops";
import { unsure, type Unsure } from "./unsure";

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
  /** Components more arrives at than they can handle. */
  full: ReadonlySet<string>;
  /** The same, but only because they wait for their calls, which Show capacity doesn't count for plain stores. */
  stuck: ReadonlySet<string>;
  /** By connection, for the ones out of brokers. */
  deliveries: ReadonlyMap<string, Delivery>;
  /** The share of a component's attempts that fail, over all it's sent. */
  failing(id: string): number;
  /** A second, by the component they are moved to. */
  buried(analysis: CapacityAnalysis): Map<string, number>;
  /** How long a component takes over a message, its own work and in all, waiting for replies. */
  runs(id: string): { workMs: number; ms: number };
  /** Components whose numbers playback would put elsewhere, by why. */
  unsure: Unsure;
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

export type Message = Parameters<NonNullable<CapacityOptions["onArrival"]>>[1];
export const classKey = (id: string, m: Message) => `${id}\0${m.type}\0${m.route?.id ?? ""}\0${m.sync ? 1 : ""}`;
const share = (n: number) => Math.min(1, Math.max(0, n));

/** The diagram as the simulation sets it up: what stays the same however much traffic there is. */
function compile(diagram: DiagramFile, sim: Simulation) {
  const { planning } = diagram;
  const topology = compileTopology(diagram);
  const inputs = new Map(diagram.edges.map((e) => [e.id, e.props]));
  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const stencils = new Map(diagram.nodes.map((n) => [n.id, n.stencil]));
  const routes = compileRoutes(planning);
  const caches = compileCacheConfiguration(diagram, sim);
  const props = Object.fromEntries(
    diagram.nodes.map((n) => [
      n.id,
      resolveProps(roles.get(n.id)!, n.label, { ...propsIn(sim, n) }, n.stencil, planning),
    ]),
  ) as Record<string, ResolvedProps>;
  return {
    diagram,
    sim,
    topology,
    inputs,
    roles,
    stencils,
    routes,
    props,
    caches: caches.tables,
    order: flowOrder(roles.keys(), topology.edges),
    graph: compileWaitingPlan(diagram, topology, caches),
    filters: new Map(
      routes
        ? topology.edges.flatMap((e) => {
            const filter = compileFilter(inputs.get(e.id)?.requestFilter);
            return filter ? [[e.id, filter] as const] : [];
          })
        : [],
    ),
    tables: new Map(
      routes
        ? diagram.nodes.flatMap((n) => {
            const table = routeTableCapable(n.stencil, roles.get(n.id)!) && compileTable(propsIn(sim, n).routeTable);
            return table ? [[n.id, table] as const] : [];
          })
        : [],
    ),
    waits: revisionAtLeast(planning?.revision, "p3-w1"),
    retries: revisionAtLeast(planning?.revision, "p3-w2"),
  };
}
export type Design = ReturnType<typeof compile>;
export const callerOf = (design: Design, edge: CompiledEdge) =>
  design.inputs.get(edge.id)?.caller as EdgeSimProps["caller"];

/** Requests a second by connection and class, as the latest pass of the analysis made them. */
export type Asked = Map<string, { edge: CompiledEdge; classes: Map<string, { m: Message; rate: number }> }>;

/** Everything the analysis reads, and nothing else: not where things are, what they're called or what they cost. */
function readsOf(diagram: DiagramFile, sim: Simulation): string {
  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const sends = new Set(sim.traffic.map((p) => p.node));
  const costless = (props: object | undefined) => ({ ...props, costInputs: undefined });
  return JSON.stringify([
    diagram.planning,
    diagram.nodes.map((n) => [
      n.id,
      n.stencil,
      // What a source sends is named after it until it has a name of its own.
      roles.get(n.id) === "source" || sends.has(n.id) ? n.label : "",
      costless(n.props),
    ]),
    diagram.edges.map((e) => {
      const to = nodes.get(e.to);
      const from = roles.get(e.from);
      // A queue called "dead letters" is one.
      const grave = !!from && !!to && isDlqEdge(e, from, to, roles.get(e.to)!);
      return [e.id, e.from, e.to, e.kind, e.relation, grave, { ...e.props, travelMs: undefined }];
    }),
    sim.traffic.map((p) => [p.node, p.messageType, steadyRate(p.shape)]),
    sim.multipliers,
    sim.setup?.edges,
    Object.entries(sim.setup?.props ?? {}).map(([id, props]) => [id, costless(props)]),
  ]);
}

/** The panel, what it's compared with and the inspector ask for the same few, on every frame of a drag. */
const latest = new Map<string, Traffic>();

export function trafficOf(diagram: DiagramFile, chosen: Simulation): Traffic {
  const key = readsOf(diagram, chosen);
  const traffic = latest.get(key) ?? analyze(diagram, chosen);
  latest.delete(key);
  latest.set(key, traffic);
  for (const old of latest.keys()) if (latest.size > 4) latest.delete(old);
  return traffic;
}

function analyze(diagram: DiagramFile, chosen: Simulation): Traffic {
  const sim = steady(diagram, chosen);
  const status: Record<string, NodeStatus> = Object.fromEntries(diagram.nodes.map((n) => [n.id, "up"]));
  const effective = simulationEdges(diagram, sim);
  const design = compile(effective, sim);
  const { analysis: counted, chances, brokers, asked, back, plans } = solve(design, status);
  const calm = [...plans.values()].some((plan) => plan.attempts > 1 + 1e-9)
    ? solve(
        compile(
          {
            ...effective,
            edges: effective.edges.map((e) =>
              e.props?.caller
                ? { ...e, props: { ...e.props, caller: { ...(e.props.caller as object), retry: undefined } } }
                : e,
            ),
          },
          // The setup's callers are in the connections by now, and mustn't bring the retries back.
          { ...sim, setup: { ...sim.setup, edges: undefined } },
        ),
        status,
        back,
      ).analysis
    : counted;
  const graves = [...deadLetterRoutes(design.topology).values()];
  const { order } = design;
  const deliveries = brokers.deliveries();
  const shown = analyzePlanningCapacity(diagram, sim, {
    status,
    topology: design.topology,
    onDelivery: handOver(chances).onDelivery,
    order,
    settle: loopSettler(),
  });
  /** What arrives, counted each time it's tried. */
  const tried = new Map(Object.values(counted.nodes).map((n) => [n.id, n.offered]));
  for (const d of deliveries.values())
    if (d.attempts < Infinity) tried.set(d.to, tried.get(d.to)! + d.rate * (d.attempts - 1));
  /** An autoscaled fleet is measured at its largest, not at the size it starts from. */
  const room = (n: NodeCapacity) => (n.resourcePlan?.max === undefined ? n.capacity : n.resourcePlan.maxCapacity);
  const over = (n: NodeCapacity, rate: number) => rate > room(n) * 1.0005;
  const busy = new Set<string>();
  const sharedThreads = new Set<string>();
  // Before p4-w5, Show capacity takes plain gateways and stores to answer at once. Waiting for them may leave too little room.
  const stuck = new Set<string>();
  const full = new Set(
    diagram.nodes.flatMap(({ id }) => {
      const n = shown.nodes[id];
      const real = counted.nodes[id];
      // A broker takes what comes. Its readers may not, and they are here themselves.
      if (brokerRole(n.role)) return [];
      if (n.role !== "processor")
        return over(n, real.offered) && (!real.managed || over(real, real.offered)) ? [id] : [];
      const { workMs, threadHoldMs } = { ...resolvedTiming(design.props[id]), ...real.waits };
      // An error of its own comes before the calls it would have waited for.
      const early = threadHoldMs ? (chances.own(id) * (threadHoldMs - workMs)) / threadHoldMs : 0;
      const work = tried.get(id)! * (1 - early);
      // A stream hands each of its parts to one reader at a time, whatever that reader's own limits allow.
      const lanes =
        real.laneRate !== undefined
          ? real.laneRate
          : real.managed && real.assignment?.partitioned
            ? (real.activeReplicas * design.props[id].concurrency * 1000) / Math.max(1, threadHoldMs || workMs)
            : Infinity;
      // Show capacity has the last word, but what it has room for may be for another mix of calls to a shared limit.
      // So does a topic with a hot key, and the one reader that gets it may be full while the others aren't.
      const feeds = new Set(design.topology.edges.filter((e) => e.to === id).map((e) => e.from));
      const hotKey = Math.max(
        ...[...feeds].map(
          (from) => counted.nodes[from].offered / (counted.nodes[from].hotKey?.readers[id] ?? Infinity),
        ),
      );
      const most = hotKey * (real.offered ? work / real.offered : 1);
      if ((over(n, work) && over(real, work)) || work > lanes * 1.0005 || most > 1.0005) return [id];
      // Nobody knows that an autoscaled fleet grows in time, so this one is measured at its smallest.
      if (real.offered && (real.sharesThreads ?? 0) * (work / real.offered) >= MAY_LAG) sharedThreads.add(id);
      const going = (rate: number) => (rate * Math.max(1, threadHoldMs)) / 1000;
      if (over(real, work)) stuck.add(id);
      // One that refuses what it has no room for does so now and then before it's full on average.
      else if (
        design.topology.edges.some((e) => e.to === id && refuses(design, e)) &&
        going(work) + 2 * Math.sqrt(going(work)) > going(room(real))
      )
        busy.add(id);
      else if (work > 0 && real.waits && work >= room(real) * 0.98) busy.add(id);
      return [];
    }),
  );
  // Behind a deny rule a full reader leaves the rest to be stopped, so its rate ends at what it can take.
  for (const { edges } of [...design.topology.groups.values()].flat())
    if (edges.some((e) => e.deny))
      for (const { to } of edges) if (tried.get(to)! > counted.nodes[to].capacity * 0.9995) full.add(to);
  let older: ReturnType<typeof waitingPlan>["nodes"] | undefined;
  return {
    counted,
    calm,
    shown,
    full,
    stuck,
    deliveries,
    failing: brokers.failing,
    buried({ connections }) {
      const rates = new Map<string, number>();
      for (const { id, to } of graves) rates.set(to, (rates.get(to) ?? 0) + (connections[id] ?? 0));
      return rates;
    },
    runs(id) {
      // Waiting changes what a thread can do only from p3-w1, but a bill counts it whatever the file's revision.
      const waiting: DiagramFile = { ...effective, planning: { ...effective.planning, revision: "p3-w1" } };
      const wait = design.waits
        ? counted.nodes[id].waits
        : (older ??= waitingPlan(waiting, counted.resolved).nodes).get(id);
      // Each endpoint may take its own time.
      let calls = 0;
      let work = 0;
      const usual = resolvedTiming(design.props[id]).workMs;
      for (const edge of design.topology.edges) {
        const rate = edge.to === id && edge.endpointId ? (counted.connections[edge.id] ?? 0) : 0;
        calls += rate;
        work += rate * resolvedTiming(design.props[id], 0, edge.endpointId).workMs;
      }
      // One that keeps a failed message is busy until it tries again.
      let kept = 0;
      for (const [edge, d] of deliveries) {
        if (d.to !== id || !(d.attempts > d.deliveries) || d.attempts === Infinity) continue;
        const broker = design.props[design.topology.edges.find((e) => e.id === edge)!.from];
        const pause = broker.deadLetter === "skip" ? (broker.redeliveryMs ?? 0) : 0;
        kept += d.rate * (d.attempts - d.deliveries) * Math.max(design.props[id].retryBackoffMs, pause);
      }
      const all = Math.max(calls, tried.get(id)!);
      const workMs = usual + (all ? (work - calls * usual + kept) / all : 0);
      return { workMs, ms: workMs + (wait ? wait.memoryResidenceMs - wait.workMs : 0) };
    },
    unsure: unsure(design, chances, brokers, asked, new Set([...full, ...stuck]), busy, sharedThreads, (id) =>
      tried.get(id)!,
    ),
    endless: brokers.endless(),
    sent: sim.traffic.some((p) => steadyRate(p.shape) > 0),
  };
}

/**
 * The settled rates. How often calls are made depends on how they end, that on how long replies take, and that on how
 * often calls are made; retry budgets and the mix of messages depend on the rates. So it takes a round or two.
 */
function solve(design: Design, status: Record<string, NodeStatus>, start?: Rates) {
  let plans: CallPlans = new Map();
  let asked: Asked = new Map();
  let back = start;
  for (let round = 0; ; round++) {
    let chances = chancesOf(design, plans, asked);
    for (let i = 0; i < 8; i++) {
      const next = chances.plans();
      if (alike(next, plans)) break;
      plans = next;
      chances = chancesOf(design, plans, asked);
    }
    let asking: Asked = new Map();
    const before = asked;
    const brokers = handOver(chances, (edge, m) => {
      const key = classKey("", m);
      const at = [asking, asked, before].map((pass) => pass.get(edge.id)?.classes.get(key)).find(Boolean);
      return at ? at.rate * chances.attempts(edge, m) : 0;
    });
    const loops = loopSettler();
    const analysis = analyzeCapacity(design.diagram, design.sim, {
      status,
      unlimitedService: true,
      topology: design.topology,
      calls: plans,
      order: design.order,
      back,
      settle(from, sent) {
        asked = asking;
        asking = new Map();
        const settled = loops(from, sent);
        if (settled) back = settled.back;
        return settled;
      },
      onArrival: brokers.onArrival,
      onShare: brokers.onShare,
      onDelivery: brokers.onDelivery,
      onPass: brokers.onPass,
      onCall(edge, m, rate) {
        let at = asking.get(edge.id);
        if (!at) asking.set(edge.id, (at = { edge, classes: new Map() }));
        const key = classKey("", m);
        at.classes.set(key, { m, rate: rate + (at.classes.get(key)?.rate ?? 0) });
        return chances.attempts(edge, m);
      },
    });
    if (round > 8 || alike(chancesOf(design, plans, asked).plans(), plans))
      return { analysis, chances, brokers, asked, back, plans };
  }
}

function alike(a: CallPlans, b: CallPlans): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= 1e-7 * Math.max(1, Math.abs(x));
  return (
    a.size === b.size &&
    [...a].every(([id, x]) => {
      const y = b.get(id);
      return y && near(x.attempts, y.attempts) && near(x.backoffMs, y.backoffMs) && near(x.lost, y.lost);
    })
  );
}

/** How attempts end that don't work. A refusal (404) is never tried again, and no fallback answers for it. */
interface Ends {
  failed: number;
  late: number;
  refused: number;
}
const WELL: Ends = { failed: 0, late: 0, refused: 0 };
const REFUSED: Ends = { ...WELL, refused: 1 };

/** How likely an attempt at a component is to fail: its own errors, and from `p3-w1` its calls' as well. */
function chancesOf(design: Design, plans: CallPlans, asked: Asked) {
  const { diagram, topology, inputs, roles, stencils, routes, filters, tables, caches, props, waits } = design;
  const { nodes: plan } = waitingPlan(diagram, props, {}, design.graph, undefined, undefined, plans);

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
    forwardingShare(
      roles.get(edge.from)!,
      edge,
      m.type,
      routed ? "routed" : "output",
      filters.get(edge.id),
      m.route,
      caches.has(edge.from),
    );
  const isCall = (edge: CompiledEdge) => waits && callEligible(roles.get(edge.from)!, edge, caches.has(edge.from));
  const callerRoute = (edge: CompiledEdge, m: Message): Message => {
    const id = inputs.get(edge.id)?.requestRouteId;
    const route =
      edge.sync && typeof id === "string" && roles.get(edge.from) !== "gateway" ? routes?.get(id) : undefined;
    return route ? { ...m, route } : m;
  };
  /** A message as it arrives at the other end. */
  const along = (edge: CompiledEdge, m: Message): Message => ({
    type: edge.emits ?? m.type,
    route: m.route,
    sync: edge.sync,
  });

  /** Where a gateway sends a message, one connection each time; `refused` by its rules, or stopped by a deny rule. */
  function turns(id: string, out: Message) {
    const edges = topology.outgoing.get(id) ?? [];
    const table = tables.get(id);
    const choice = table && chooseAction(table, out.route, !!out.sync);
    if (!choice || "legacy" in choice) {
      const taken = edges.filter((edge) => carries(edge, out));
      return { taken: taken.map((edge) => ({ edge, part: 1 / taken.length })), refused: 0, stopped: 0 };
    }
    const { eligible, weights } = forwardingTargets(
      "action" in choice ? choice.action.targets : [],
      (edgeId) => edges.find((edge) => edge.id === edgeId),
      (edge) => carries(edge, out) > 0,
    );
    const sum = weights.reduce((a, b) => a + b, 0);
    const taken = eligible.map((edge, i) => ({ edge, part: weights[i] / sum }));
    return {
      taken: taken.filter((t) => !t.edge.deny),
      refused: eligible.length ? 0 : 1,
      // A target that a rule names and a deny rule blocks is stopped on purpose, which isn't a failure.
      stopped: taken.reduce((all, t) => all + (t.edge.deny ? t.part : 0), 0),
    };
  }

  const memo = new Map<string, Ends>();
  /** How a message sent to a component ends, its calls included. `late` is only ever the caller's to say. */
  function ends(id: string, m: Message, endpoint?: string): Ends {
    const mine = own(id, endpoint);
    const alone = { ...WELL, failed: mine };
    // What a cache answers never reaches its origin, so its calls aren't counted against it.
    if (!waits || caches.has(id)) return alone;
    const key = `${classKey(id, m)}\0${endpoint ?? ""}`;
    const known = memo.get(key);
    if (known) return known;
    memo.set(key, alone); // A ring has no answer; the analysis says so.
    const role = roles.get(id)!;
    const out = { ...m, type: outputType(role, props[id].emits, m.type) };
    const callOf = (edge: CompiledEdge) => (isCall(edge) ? callEnds(edge, along(edge, callerRoute(edge, out))) : WELL);
    let all: Ends;
    if (role === "gateway") {
      const { taken, refused, stopped } = turns(id, out);
      const open = 1 - refused - stopped;
      let failed = open * mine;
      let no = refused;
      for (const { edge, part } of taken) {
        const call = callOf(edge);
        failed += (1 - mine) * part * call.failed;
        no += (1 - mine) * part * call.refused;
      }
      all = { failed, late: 0, refused: no };
    } else {
      // Anything else makes all its calls, and one that fails is enough. A refusal is the quickest answer.
      let well = 1;
      let allowed = 1;
      if (!brokerRole(role))
        for (const edge of topology.outgoing.get(id) ?? []) {
          const part = carries(edge, callerRoute(edge, out));
          if (!part) continue;
          const call = callOf(edge);
          well *= 1 - part * (call.failed + call.refused);
          allowed *= 1 - part * call.refused;
        }
      all = { failed: mine + (1 - mine) * (allowed - well), late: 0, refused: (1 - mine) * (1 - allowed) };
    }
    memo.set(key, all);
    return all;
  }
  const fails = (id: string, m: Message, endpoint?: string) => {
    const { failed, refused } = ends(id, m, endpoint);
    return share(failed + refused);
  };

  const replyMs = (id: string, endpoint?: string, networkMs = 0) =>
    requestResponseMs(props[id], plan.get(id), endpoint, networkMs);
  const response = (edge: CompiledEdge) =>
    replyMs(edge.to, edge.endpointId, Number(inputs.get(edge.id)?.networkDelayMs ?? 0));
  const deadline = (edge: CompiledEdge) =>
    callPolicy(stencils.get(edge.from)!, callerOf(design, edge)).deadlineMs ?? Infinity;
  /** One attempt at a call, by what arrives at the other end. */
  function attempt(edge: CompiledEdge, m: Message): Ends {
    if (edge.deny) return REFUSED;
    const answer = ends(edge.to, m, edge.endpointId);
    if (response(edge) < deadline(edge)) return answer;
    // An error of its own comes back before the calls it would have waited for.
    const quick = resolvedTiming(props[edge.to], 0, edge.endpointId).workMs < deadline(edge);
    const failed = quick ? own(edge.to, edge.endpointId) : 0;
    return { failed, late: 1 - failed, refused: 0 };
  }
  const again = (edge: CompiledEdge, { failed, late }: Ends) => {
    const on = callerOf(design, edge)?.retry?.retryOn;
    return on ? share((on.includes("transient") ? failed : 0) + (on.includes("timeout") ? late : 0)) : 0;
  };
  /** Attempts per request before any budget. */
  const wanted = (edge: CompiledEdge, m: Message) =>
    expectedRetries({ ...callerOf(design, edge)!.retry!, budget: undefined }, again(edge, attempt(edge, m)));
  const averages = new Map<string, { part: number; attempts: number; backoffMs: number }>();
  /** Over every class: the retries wanted, and the part of them that the budget lets through. */
  function retriesOf(edge: CompiledEdge) {
    const known = averages.get(edge.id);
    if (known) return known;
    let requests = 0;
    let attempts = 0;
    let backoffMs = 0;
    for (const { m, rate } of asked.get(edge.id)?.classes.values() ?? []) {
      const each = wanted(edge, m);
      requests += rate;
      attempts += rate * each.attempts;
      backoffMs += rate * each.backoffMs;
    }
    const mean = (n: number, none: number) => (requests ? n / requests : none);
    const { budget } = callerOf(design, edge)!.retry!;
    const more = mean(attempts, 1) - 1;
    const allowed = budget
      ? Math.max(budget.percent / 100, requests ? (budget.minPerSec ?? 10) / requests : 0)
      : Infinity;
    const part = more > allowed ? allowed / more : 1;
    const all = { part, attempts: 1 + more * part, backoffMs: mean(backoffMs, 0) * part };
    averages.set(edge.id, all);
    return all;
  }
  const retried = (edge: CompiledEdge) => design.retries && isCall(edge) && !!callerOf(design, edge)?.retry;
  const attempts = (edge: CompiledEdge, m: Message) =>
    retried(edge) ? 1 + (wanted(edge, m).attempts - 1) * retriesOf(edge).part : 1;
  /** A request once its retries are used up, before any fallback. */
  function lastEnds(edge: CompiledEdge, m: Message): Ends {
    const each = attempt(edge, m);
    const tries = attempts(edge, m);
    if (tries <= 1) return { failed: share(each.failed + each.late), late: 0, refused: each.refused };
    const more = again(edge, each);
    const gaveUp = share(1 - tries * (1 - more));
    return {
      failed: share(gaveUp + tries * Math.max(0, each.failed + each.late - more)),
      late: 0,
      refused: share(tries * each.refused),
    };
  }
  /** What a call comes to after its timeout, retries and fallback. */
  function callEnds(edge: CompiledEdge, m: Message): Ends {
    const caller = callerOf(design, edge);
    if (caller?.onMiss) return WELL;
    const last = lastEnds(edge, m);
    return design.retries && caller?.fallback ? { ...last, failed: 0 } : last;
  }
  /** By connection, over everything it carries: what reply times are worked out from. */
  function plansOf(): CallPlans {
    const all = new Map<string, { attempts: number; backoffMs: number; lost: number }>();
    if (!design.retries) return all;
    for (const { edge, classes } of asked.values()) {
      const caller = callerOf(design, edge);
      if (!isCall(edge) || !(caller?.retry || caller?.fallback)) continue;
      let requests = 0;
      let lost = 0;
      for (const { m, rate } of classes.values()) {
        requests += rate;
        lost += rate * lastEnds(edge, m).failed;
      }
      if (!requests) continue;
      const { attempts, backoffMs } = caller.retry ? retriesOf(edge) : { attempts: 1, backoffMs: 0 };
      all.set(edge.id, { attempts, backoffMs, lost: lost / requests });
    }
    return all;
  }
  /** Where a message goes on to from here, and as what. Failed ones go their own way. */
  function sends(id: string, m: Message): { edge: CompiledEdge; m: Message }[] {
    const role = roles.get(id)!;
    const out = { ...m, type: outputType(role, props[id].emits, m.type) };
    const taken =
      role === "gateway"
        ? turns(id, out).taken.map(({ edge }) => edge)
        : (topology.outgoing.get(id) ?? []).filter((edge) => !edge.dlq && carries(edge, callerRoute(edge, out)) > 0);
    return taken.flatMap((edge) => (edge.deny ? [] : [{ edge, m: along(edge, callerRoute(edge, out)) }]));
  }
  return { design, own, fails, carries, sends, isCall, attempt, attempts, replyMs, deadline, plans: plansOf };
}
export type Chances = ReturnType<typeof chancesOf>;
export type Brokers = ReturnType<typeof handOver>;

/**
 * Whether what a component has no room for is refused, rather than left with whoever sent it. A stream waits for the
 * reader of each of its parts, unless that has a limit of its own that is lower. From p4-w3 a queue or topic waits
 * too, unless what's short is a rate.
 */
function refuses(design: Design, edge: CompiledEdge): boolean {
  const { admission, replicas, concurrency } = design.props[edge.to];
  if (admission?.holds && brokerRole(design.roles.get(edge.from)!)) {
    const table = design.tables.get(edge.to);
    return (
      !design.props[edge.from].broker?.partitioned &&
      (budgetRate(admission, edge.endpointId, design.diagram.planning?.sharedQuotas) < Infinity ||
        // A router's rules have rate limits of their own.
        !!(table?.rules.some((r) => r.action.quotas.length) || table?.fallback?.quotas.length))
    );
  }
  if (!admission || !design.props[edge.from].broker?.partitioned) return !!admission;
  const limits = [admission.api, admission.endpoints.find((e) => e.id === edge.endpointId)?.behaviour];
  const most = Math.min(admission.slots ?? Infinity, ...limits.map((l) => l?.maxInFlight ?? Infinity));
  return limits.some((l) => l?.quotas?.length) || most < replicas * concurrency;
}

/** Failed deliveries come back to their broker until it gives up; what's given up on goes to its dead letters. */
function handOver(chances: Chances, called: (edge: CompiledEdge, m: Message) => number = () => 0) {
  const { design, own, fails, carries, isCall } = chances;
  const { topology, props, roles } = design;
  const graves = deadLetterRoutes(topology);
  /** The latest pass of the analysis: messages a second by connection and class, and what became of them. */
  const handed = new Map<string, Delivery & { edge: CompiledEdge; calls: number }>();
  /** The same by who receives them, to tell a delivery from a message sent straight there. */
  const received = new Map<string, Set<string>>();
  /** And everything a component is sent. */
  const arrivals = new Map<string, Map<string, { m: Message; rate: number }>>();
  const onArrival: CapacityOptions["onArrival"] = (id, m, rate, injected) => {
    if (!arrivals.has(id)) arrivals.set(id, new Map());
    arrivals.get(id)!.set(`${classKey(id, m)}${injected ? "\0sent" : ""}`, { m, rate });
  };

  /**
   * What becomes of a group's messages, each handed to one of its readers in turn. A failed one goes back for any of
   * them to take, unless the reader keeps it while it retries; both use up the same count of attempts.
   */
  function settle(edges: readonly CompiledEdge[], m: Message, rates: readonly number[], all: number) {
    const broker = props[edges[0].from];
    const count = broker.maxDeliveryCount;
    const limitOf = (reader?: string) => deliveryLimit({ props: broker, dlq: graves.get(edges[0].from) }, reader);
    const log = broker.deadLetter === "skip";
    const limit = limitOf();
    const readers = edges.map((edge, i) => ({
      // A log's reader has them all to itself, and a Lambda function may never give up.
      count: log ? limitOf(design.stencils.get(edge.to)) : count,
      part: all ? rates[i] / all : 0,
      failed: fails(edge.to, { type: edge.emits ?? m.type, route: m.route }, edge.endpointId),
      keeps: props[edge.to].retry === "inplace" || log,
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
        const tries = r.keeps ? r.count - k : 1;
        // One it never gives up on stays with it, and is neither lost nor handed out again.
        const lost = tries === Infinity ? +(r.failed === 1) : r.failed ** tries;
        r.deliveries += part;
        r.attempts += part && part * (r.failed < 1 ? (1 - lost) / (1 - r.failed) : tries);
        r.handled += part * (1 - lost);
        if (k + tries < count) next += part * lost;
        else if (tries < Infinity) left += part * lost;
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

  /** Endpoints may fail more or less than the rest of a component: `of` over what's sent to each. */
  function mixed(id: string, m: Message, rate: number, of: (endpoint?: string) => number): number {
    if (!rate || !props[id].admission?.endpoints.length) return of();
    let left = rate;
    let sum = 0;
    for (const edge of topology.edges) {
      if (edge.to !== id || !edge.endpointId) continue;
      const part = Math.min(left, called(edge, m));
      left -= part;
      sum += part * of(edge.endpointId);
    }
    return (sum + left * of()) / rate;
  }

  /**
   * Readers take turns. One that is full takes what it can and the others the rest, unless all are full; one that
   * refuses is handed its turn all the same. What fails comes back for another turn, so it's deliveries they share.
   */
  const onShare: CapacityOptions["onShare"] = (edges, m, rate, room) => {
    let shares = edges.map(() => rate / edges.length);
    for (let round = 0; round < 50; round++) {
      const { readers } = settle(edges, m, shares, rate);
      const work = readers.map((r, i) => shares[i] * r.deliveries);
      const all = work.reduce((a, b) => a + b, 0);
      if (!(all > 0) || all === Infinity) return shares;
      const fits = room.map((most, i) => {
        const { deliveries, attempts } = readers[i];
        return refuses(design, edges[i]) ? Infinity : deliveries ? (most * deliveries) / attempts : most;
      });
      let left = all;
      let open = edges.length;
      const turns: number[] = [];
      for (const i of fits.map((_, i) => i).sort((a, b) => fits[a] - fits[b])) {
        turns[i] = Math.min(left / open--, fits[i]);
        left -= turns[i];
      }
      if (left > all * 1e-9) return undefined;
      const next = turns.map((turn) => (turn / all) * rate);
      const moved = next.some((v, i) => Math.abs(v - shares[i]) > rate * 1e-10);
      shares = next;
      if (!moved) break;
    }
    return shares;
  };

  const unending = new Set<string>();
  const onDelivery: CapacityOptions["onDelivery"] = (edges, m, rates, all, send) => {
    const { lost, readers } = settle(edges, m, rates, all);
    edges.forEach((edge, i) => {
      const key = classKey(edge.id, m);
      const calls = readers[i].attempts * (1 - own(edge.to, edge.endpointId)) || 0;
      handed.set(key, { ...readers[i], to: edge.to, rate: rates[i], edge, calls });
      const at = classKey(edge.to, { type: edge.emits ?? m.type, route: m.route });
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
    const failed = (endpoint?: string) => (call ? own(edge.from, endpoint) : fails(edge.from, m, endpoint));
    if (left > 0) on += left * (1 - mixed(edge.from, m, left, failed));
    return rate ? on / rate : 0;
  };
  return {
    onArrival,
    onShare,
    onDelivery,
    onPass,
    /** What a component is sent, one of each kind. */
    arriving: (id: string) => [...(arrivals.get(id)?.values() ?? [])].flatMap(({ m, rate }) => (rate > 0 ? [m] : [])),
    /** The share of a component's attempts that fail, each time a message is tried again included. */
    failing(id: string): number {
      let sum = 0;
      let weight = 0;
      for (const [key, { m, rate }] of arrivals.get(id) ?? []) {
        let read = 0;
        let left = rate;
        for (const k of received.get(key) ?? []) {
          const d = handed.get(k)!;
          left -= d.rate;
          read += d.rate * (d.attempts < Infinity ? d.attempts : 1);
        }
        left = Math.max(0, left);
        sum += read * fails(id, m) + left * mixed(id, m, left, (endpoint) => fails(id, m, endpoint));
        weight += read + left;
      }
      return weight ? sum / weight : own(id);
    },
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
