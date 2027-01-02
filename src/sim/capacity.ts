import { compileCacheConfiguration } from "./cache/cacheAnalysis";
import { onMiss } from "../model/cacheAside";
import { cacheHitShare, cacheFetchShare } from "./cache/cacheMath";
import { cacheTrackingEligible } from "./cache/tracking";
import { CACHE_LIMITS, type CachePolicy } from "../model/caching";
import { expectedRetries } from "./expectedRetries";
import { revisionAtLeast } from "../model/revisions";
import { compileWaitingPlan, waitingPlan as planWaiting, type CallPlans, type WaitCapacity } from "./waitingPlan";
import { simulationEdges } from "./topology";
import { callPolicy, replyCpuMs } from "./callPolicy";
import { partitionShare, readerLoads } from "./hotKeys";
import { resolvedTiming } from "./timing";
import { resourcePlan, type ResourcePlan } from "./resourcePlanning";
import { replicaRange, resourceCapacity } from "../model/resourceRuntime";
import { englishAssignmentLabel } from "../model/assignmentLabel";
import { recordAssignment, type ConsumerAssignment, type BrokerSpec } from "../model/brokers";
import type { DiagramFile, DiagramNode, SimRole, Simulation } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { resolveProps, type ResolvedProps } from "./defaults";
import { activeUnits } from "../stencils/netDevices";
import { peakRate } from "./scale";
import {
  forwardingShare,
  forwardingTargets,
  outputType,
  allocateGroupReplicas,
  brokerRole,
  compileTopology,
  laneWidth,
  type CompiledEdge,
} from "./topology";
import type { NodeStatus } from "./types";
import { resolveMultiplier } from "./units";
import { iterationBound } from "./iterationBound";
import { admissionPlan, type RoutedDemand } from "./admissionPlanning";
import { quotaRequirements, type QuotaRequirement } from "./admission";
import { budgetRate } from "./budgetRate";
import { byUse } from "./capacityRank";
import type { Quota } from "../model/admission";
import {
  chooseAction,
  compileFilter,
  compileMix,
  compileRoutes,
  compileTable,
  routingCounters,
  type CompiledMatch,
  type CompiledMix,
  type CompiledRoute,
  type CompiledTable,
} from "./routeMatching";
import { routeTableCapable } from "../model/requestRouting";

/** Configured demand for one request route at one node, real requests/s ("" is requests without an address). */
export interface RouteDemand {
  servedFromCache?: number;
  offered: number;
  /** Refused by this router's table: no matching rule and no Default, or no eligible target (404). */
  rejected: number;
  /** Over the matched rule's (or Default's) rate limits: rejected 429 at this router. */
  throttled: number;
}

export interface NodeCapacity {
  waits?: WaitCapacity & { slots: number; ceiling: number };
  resourcePlan?: ResourcePlan;
  managed?: boolean;
  /** p4-w3: what this managed component has no room for waits in the brokers in front of it; nothing is refused. */
  queued?: boolean;
  /** p4-w3: the most it can read from logs alone, one message at a time from each partition assigned to it. */
  laneRate?: number;
  status?: Exclude<NodeStatus, "up">;
  id: string;
  label: string;
  role: SimRole;
  /** All rates are real messages/s. Infinity means no modeled service limit. */
  capacity: number;
  offered: number;
  utilization: number;
  replicas: number;
  activeReplicas: number;
  idleReplicas: number;
  assignment?: BrokerSpec;
  /** A network device: its throughput ceiling sets the capacity (a gateway's otherwise isn't modeled). */
  device?: boolean;
  /** A database that works on this many queries at once, whatever the number of replicas. */
  queryLimit?: number;
  /**
   * A topic with a hot key: the part of its messages its busiest partition gets, what its readers could take with the
   * messages spread evenly, and, by consumer, the most the topic can take before one of its readers is full.
   */
  hotKey?: { share: number; even: number; readers: Record<string, number> };
  /**
   * A service that reads for several groups, a hot key's among them: each finds the others' messages on the threads.
   * How full it is, or its busiest reader, with the smallest fleet it may run on: nobody knows that one scales out.
   */
  sharesThreads?: number;
  /** The service with such threads, here or behind this topic, that may fall behind already: from MAY_LAG of a limit. */
  mayLag?: string;
  /**
   * A topic with a hot key, or the service that reads it: the reader of its busiest partition. Only of the group that
   * limits the topic, and only when one service is all of that group.
   */
  hotRead?: {
    topic: string;
    /** What it gets from that partition a second, and what it can take with nothing else to do. */
    gets: number;
    takes: number;
    /** The key alone is more than it can take, so no number of partitions or replicas is enough. */
    keyFull: boolean;
  };
}
/** How full a service that `sharesThreads` is when playback can begin to fall behind. These sums don't know how far. */
export const MAY_LAG = 0.8;
interface CacheDemand {
  rate: number;
  fetchMs: number;
  hitRatio: number;
  fetchShare?: number;
  /** Cold demand each origin receives with this cache cold, as propagation dispatches it (cache-aside: by each
   * caller's own conditional call); shared by Checks and planning. */
  origins?: Record<string, { rate: number; fetchMs: number; edge: string }>;
}
export interface CapacityAnalysis {
  /** By node, then by rule. */
  cacheDemand?: Record<string, Record<string, CacheDemand>>;
  /** Per-connection configured demand in real msg/s, computed by the same routing pass. */
  connections: Record<string, number>;
  /** The very same resolver metadata playback uses. */
  resolved: Record<string, ResolvedProps>;
  nodes: Record<string, NodeCapacity>;
  bottleneck?: NodeCapacity;
  /** The message types offered at each node (rate above zero). */
  offeredTypes: Record<string, string[]>;
  suggestion: string;
  /** False for an amplifying/unbounded cycle or when the iteration/rate cap is reached. */
  converged: boolean;
  iterations: number;
  /** Request routing: offered and refused demand per route at each node it reaches (routed documents only). */
  routeDemand?: Record<string, Record<string, RouteDemand>>;
}
interface Entry {
  wait?: WaitCapacity;
  input: DiagramNode;
  role: SimRole;
  props: ResolvedProps;
  replicas: number;
  active: number;
  up: boolean;
  /** Down (not just paused): a gateway's health checks route around it. */
  down: boolean;
  unlimitedService?: boolean;
  /** Request routing, compiled once per analysis as playback compiles it. */
  table?: CompiledTable;
  mix?: CompiledMix;
}
interface ConsumerGroup {
  broker: Entry;
  edges: CompiledEdge[];
  allocations: Map<string, number>;
  /** What `resized` made it for: how many replicas each service has. */
  replicas?: (id: string) => number;
}
export type Rates = Map<string, Map<string, number>>;
const RATE_CAP = 1e12;
const BROKER_PLAN_CELL_CAP = 16_384;
const serviceRate = (entry: Entry, replicas = entry.active, endpointId?: string): number =>
  Math.min(entry.wait?.poolCeiling ?? Infinity, uncappedServiceRate(entry, replicas, endpointId));
const uncappedServiceRate = (entry: Entry, replicas: number, endpointId?: string): number => {
  if (!entry.up) return 0;
  const timing = resolvedTiming(entry.props, entry.wait?.callMs, endpointId);
  if (entry.props.admission) {
    const slots = Math.min(
      entry.props.admission.slots ?? Infinity,
      entry.props.admission.api.maxInFlight ?? Infinity,
      entry.props.admission.fixedSlotsPerReplica === undefined
        ? Infinity
        : replicas * entry.props.admission.fixedSlotsPerReplica,
    );
    const time = timing.threadHoldMs;
    const admission = slots === 0 ? 0 : time ? (slots * 1000) / time : Infinity;
    return entry.props.resources
      ? Math.min(admission, replicas * resourceCapacity(entry.props.resources, entry.props.concurrency, time))
      : admission;
  }
  if (entry.role === "processor") {
    if (entry.props.resources)
      return replicas * resourceCapacity(entry.props.resources, entry.props.concurrency, timing.threadHoldMs);
    const slots = replicas * entry.props.concurrency;
    const threadHoldMs = timing.threadHoldMs;
    return !slots ? 0 : threadHoldMs ? (slots * 1000) / threadHoldMs : Infinity;
  }
  // A database's queries at once.
  if (entry.props.concurrency < Infinity)
    return entry.props.latencyMs ? (entry.props.concurrency * 1000) / entry.props.latencyMs : Infinity;
  // A network device's ceiling: per unit, times the units carrying traffic (one in an active-standby pair).
  const device = entry.role === "gateway" ? entry.props.device : undefined;
  if (device) return device.perUnit * activeUnits(device.ha, replicas);
  if (entry.unlimitedService && (entry.role === "gateway" || entry.role === "store")) return Infinity;
  if (entry.role === "gateway" || entry.role === "store")
    return entry.props.latencyMs ? 1000 / entry.props.latencyMs : Infinity;
  return Infinity;
};
const total = (rates: Map<string, number> | undefined) =>
  [...(rates?.values() ?? [])].reduce((sum, rate) => sum + rate, 0);
const ratio = (offered: number, capacity: number) =>
  capacity === 0 ? (offered > 0 ? Infinity : 0) : offered / capacity;

/** Largest common demand multiplier feasible with compatible consumers sharing finite service budgets.
 * Residual min-cuts identify constrained type subsets, avoiding exponential subset enumeration. */
function compatibleScale(demand: { rate: number; consumers: string[] }[], capacities: Map<string, number>): number {
  // Types with an unlimited compatible route can always use that route without consuming finite service.
  const finite = demand.filter((item) => !item.consumers.some((id) => capacities.get(id) === Infinity));
  if (!finite.length) return Infinity;
  const members = [...new Set(finite.flatMap((item) => item.consumers))];
  const total = finite.reduce((sum, item) => sum + item.rate, 0);
  let multiplier = members.reduce((sum, id) => sum + capacities.get(id)!, 0) / total;
  interface Arc {
    to: number;
    remaining: number;
    reverse: number;
  }
  const source = 0,
    sink = 1 + finite.length + members.length;
  const memberIndex = new Map(members.map((id, index) => [id, 1 + finite.length + index]));
  // As the multiplier decreases, source-side minimum cuts are nested (at most one per type).
  for (let iteration = 0; iteration <= finite.length && multiplier > 0; iteration++) {
    const graph: Arc[][] = Array.from({ length: sink + 1 }, () => []);
    function connect(from: number, to: number, remaining: number): void {
      graph[from].push({ to, remaining, reverse: graph[to].length });
      graph[to].push({ to: from, remaining: 0, reverse: graph[from].length - 1 });
    }
    finite.forEach((item, index) => {
      connect(source, 1 + index, item.rate * multiplier);
      for (const id of item.consumers) connect(1 + index, memberIndex.get(id)!, Infinity);
    });
    for (const id of members) connect(memberIndex.get(id)!, sink, capacities.get(id)!);
    let flow = 0;
    let reached: number[] = [];
    for (;;) {
      const parent = Array<number>(graph.length).fill(-1),
        via = Array<number>(graph.length).fill(-1);
      parent[source] = source;
      reached = [source];
      for (let head = 0; head < reached.length && parent[sink] < 0; head++) {
        const from = reached[head];
        graph[from].forEach((arc, index) => {
          if (arc.remaining > 1e-10 && parent[arc.to] < 0) {
            parent[arc.to] = from;
            via[arc.to] = index;
            reached.push(arc.to);
          }
        });
      }
      if (parent[sink] < 0) break;
      let amount = Infinity;
      for (let to = sink; to !== source; to = parent[to])
        amount = Math.min(amount, graph[parent[to]][via[to]].remaining);
      for (let to = sink; to !== source; to = parent[to]) {
        const arc = graph[parent[to]][via[to]];
        arc.remaining -= amount;
        graph[to][arc.reverse].remaining += amount;
      }
      flow += amount;
    }
    if (flow >= total * multiplier - 1e-8 * Math.max(1, total * multiplier)) return multiplier;
    const cut = new Set(reached);
    const constrained = finite.filter((_, index) => cut.has(1 + index));
    const budget = [...new Set(constrained.flatMap((item) => item.consumers))].reduce(
      (sum, id) => sum + capacities.get(id)!,
      0,
    );
    multiplier = budget / constrained.reduce((sum, item) => sum + item.rate, 0);
  }
  return multiplier;
}

export interface CapacityOptions {
  /** A bounded probe can stop early. Discard its estimates unless converged is true. */
  maxIterations?: number;
  /** Planning keeps gateway/store capacity unlimited without erasing cache fetch time. */
  unlimitedService?: boolean;
  /** Already compiled for this effective diagram (Checks share their one static graph). */
  topology?: import("./topology").CompiledTopology;
  /** Current eligible fleet, only for resource-enabled live nodes. Omitted means configured initial capacity. */
  readyReplicas?: Readonly<Record<string, number>>;
  /**
   * Told what a broker hands to a group of readers (`rates`, out of `all`; a deny rule stops the rest), it can `send`
   * more: Monthly use's dead letters (src/cost/traffic.ts).
   */
  onDelivery?: (
    edges: readonly CompiledEdge[],
    message: { type: string; route?: CompiledRoute },
    rates: readonly number[],
    all: number,
    send: (edge: CompiledEdge, type: string, rate: number, route?: CompiledRoute) => void,
  ) => void;
  /** How a group's readers share `rate`, from what each has room for; undefined leaves it to their room. */
  onShare?: (
    edges: readonly CompiledEdge[],
    message: { type: string; route?: CompiledRoute },
    rate: number,
    room: readonly number[],
  ) => number[] | undefined;
  /** Told every class that arrives at a component, on every pass. */
  onArrival?: (
    id: string,
    message: { type: string; route?: CompiledRoute; sync?: boolean },
    rate: number,
    injected: boolean,
  ) => void;
  /**
   * Work through the components in this order, each on what the ones before it send, so that one pass settles all but
   * what comes `back` to an earlier one. `settle` says what to try next for that and how far off it was; nothing
   * when it doesn't settle.
   */
  order?: ReadonlyMap<string, number>;
  settle?: (back: Rates, sent: Rates) => { back: Rates; error: number } | undefined;
  /** What to try first. */
  back?: Rates;
  /** How calls end and how often they're made, where that isn't up to the callee's own failure rate alone. */
  calls?: CallPlans;
  /** Attempts per message of a class that a connection carries, in place of its retry policy's own estimate. */
  onCall?: (
    edge: CompiledEdge,
    message: { type: string; route?: CompiledRoute; sync?: boolean },
    rate: number,
  ) => number;
  /** The share of a class arriving at a component that goes on along `edge`; all of it without this. */
  onPass?: (
    edge: CompiledEdge,
    message: { type: string; route?: CompiledRoute },
    rate: number,
    injected: boolean,
  ) => number;
  /** Node statuses right now (a live run's chaos), overriding the setup's and the diagram's. */
  status?: Readonly<Record<string, NodeStatus | undefined>>;
}

/** Nominal peak-demand planning: setup and multipliers apply; timeline chaos/retries/travel are excluded
 * unless `options.status` passes the run's current statuses in.
 * Demand is not clipped at upstream capacity, so downstream overloads remain visible. */
export function analyzeCapacity(
  diagram: DiagramFile,
  simulation?: Simulation,
  options: CapacityOptions = {},
): CapacityAnalysis {
  diagram = simulationEdges(diagram, simulation);
  const trafficMultiplier = resolveMultiplier(simulation?.multipliers?.traffic);
  const capacityMultiplier = resolveMultiplier(simulation?.multipliers?.capacity);
  const entries = new Map<string, Entry>();
  const routes = compileRoutes(diagram.planning);
  for (const input of diagram.nodes) {
    const role = stencilRole(input.stencil);
    const raw = { ...input.props, ...simulation?.setup?.props?.[input.id] };
    const props = resolveProps(role, input.label, raw, input.stencil, diagram.planning);
    const replicas =
      props.resources && options.readyReplicas?.[input.id] !== undefined
        ? options.readyReplicas[input.id]
        : props.autoscaling?.mode === "on"
          ? replicaRange(props.autoscaling.controller, capacityMultiplier).initial
          : Math.max(1, Math.min(props.resources ? 10_000 : Infinity, Math.round(props.replicas * capacityMultiplier)));
    const status = options.status?.[input.id] ?? simulation?.setup?.status?.[input.id] ?? raw.status;
    entries.set(input.id, {
      input,
      role,
      props,
      replicas,
      active: replicas,
      up: status !== "down" && status !== "paused",
      down: status === "down",
      unlimitedService: options.unlimitedService,
      ...(routes && raw.routeTable !== undefined && routeTableCapable(input.stencil, role)
        ? { table: compileTable(raw.routeTable) }
        : {}),
      ...(routes && role === "source" ? { mix: compileMix(raw.trafficMix, routes) } : {}),
    });
  }
  const compiled = options.topology ?? compileTopology(diagram);
  const compiledEdges = new Map(compiled.edges.map((e) => [e.id, e]));
  const edgeInputs = new Map(diagram.edges.map((edge) => [edge.id, edge]));
  const cacheConfig = compileCacheConfiguration(diagram, simulation);
  const aside = new Map<string, string>();
  const asideCompiledOrigins = new Map<string, CompiledEdge[]>();
  if (revisionAtLeast(diagram.planning?.revision, "p3-w3"))
    for (const edge of compiled.edges) {
      const ref = onMiss(edgeInputs.get(edge.id)!);
      const lookup = ref ? compiledEdges.get(ref) : undefined;
      if (!lookup || lookup.from !== edge.from || !lookup.sync || lookup.dlq) continue;
      if (onMiss(edgeInputs.get(lookup.id)!) || !cacheConfig.tables.has(lookup.to)) continue;
      aside.set(edge.id, lookup.id);
      let origins = asideCompiledOrigins.get(lookup.to);
      if (!origins) asideCompiledOrigins.set(lookup.to, (origins = []));
      origins.push(edge);
    }
  const asideLookups = new Set(aside.values());
  const cacheMatchers = new Map(
    [...cacheConfig.matchers].filter(
      ([id]) => asideCompiledOrigins.has(id) || compiled.outgoing.get(id)?.some((e) => e.sync && !e.dlq),
    ),
  );
  const hasCaches = cacheMatchers.size > 0;
  const cacheTracking = new Map<string, Map<string, number>>();
  function updateCacheTracking() {
    let remaining = CACHE_LIMITS.totalTracked;
    for (const node of diagram.nodes) {
      const table = cacheConfig.tables.get(node.id);
      if (!table || !cacheMatchers.has(node.id)) continue;
      const rules = new Map<string, number>();
      for (const rule of [...table.rules, ...(table.default ? [{ id: "", policy: table.default }] : [])]) {
        const tracked =
          rule.policy.noStore || !cacheTrackingEligible(cacheDemand[node.id]?.[rule.id]?.rate ?? 0, rule.policy.ttlMs!)
            ? 0
            : Math.min(CACHE_LIMITS.tracked, rule.policy.keys ?? 1000, remaining);
        remaining -= tracked;
        rules.set(rule.id, tracked);
      }
      cacheTracking.set(node.id, rules);
    }
  }
  let cacheDemand: NonNullable<CapacityAnalysis["cacheDemand"]> = {};
  const hitMemo = new WeakMap<CachePolicy, { rate: number; fetchMs: number; hit: number }>();
  const fetchMemo = new WeakMap<CachePolicy, { rate: number; fetchMs: number; tracked: number; fetch: number }>();
  let asideMissShares: Record<string, number> = {};
  let asideFetchShares: Record<string, number> = {};
  const waitProps = Object.fromEntries([...entries].map(([id, e]) => [id, e.props]));
  const waitGraph = compileWaitingPlan(diagram, compiled, cacheConfig);
  const waitingPlan = (
    requests: Record<string, number>,
    miss?: Record<string, number>,
    fetch?: Record<string, number>,
  ) => planWaiting(diagram, waitProps, requests, waitGraph, miss, fetch, options.calls);
  let waiting = waitingPlan({});
  const asideWaitSensitive = [...aside.keys()].some((id) => {
    const edge = edgeInputs.get(id)!;
    const source = entries.get(edge.from);
    const target = entries.get(edge.to);
    if (!source || !target) return false;
    const policy = callPolicy(source.input.stencil, edge.props?.caller as import("./types").EdgeSimProps["caller"]);
    return (
      (waiting.nodes.get(edge.to)?.memoryResidenceMs ?? resolvedTiming(target.props).workMs) > 0 ||
      Number(edge.props?.networkDelayMs ?? 0) > 0 ||
      !!policy.pool ||
      policy.replyMs > 0 ||
      (!!source.props.resources && !policy.blocking)
    );
  });
  for (const [id, wait] of waiting.nodes)
    if (entries.get(id)?.role === "processor" || wait.poolCeiling !== undefined) entries.get(id)!.wait = wait;
  for (const entry of entries.values()) {
    if (entry.wait?.replies && entry.props.resources)
      entry.props = {
        ...entry.props,
        resources: {
          ...entry.props.resources,
          cpuMsPerMessage:
            entry.props.resources.cpuMsPerMessage +
            replyCpuMs(entry.props.resources.cpuMsPerMessage, entry.wait.replies),
        },
      };
  }
  function applyAsideWaiting() {
    for (const [id, wait] of waiting.nodes) {
      const entry = entries.get(id)!;
      if (entry.role !== "processor" && wait.poolCeiling === undefined) continue;
      entry.wait = wait;
      const base = waitProps[id].resources;
      if (base && wait.replies !== undefined) {
        const cpuMsPerMessage = base.cpuMsPerMessage + replyCpuMs(base.cpuMsPerMessage, wait.replies);
        if (cpuMsPerMessage !== entry.props.resources!.cpuMsPerMessage)
          entry.props = { ...entry.props, resources: { ...entry.props.resources!, cpuMsPerMessage } };
      }
    }
  }
  const baseIterationCap = iterationBound(
    entries.keys(),
    compiled.edges.filter((edge) => !edge.deny && !edge.dlq),
  );
  // A budget's per-second floor depends on aggregate logical demand on the
  // connection, shared by every traffic class. Allow its next-pass feedback.
  const hasRetryBudget = !options.onCall && [...waiting.amplification.values()].some((r) => r.policy.budget);
  const { order, settle } = options;
  const iterationCap = Math.min(
    256,
    options.maxIterations ?? 256,
    hasCaches || order ? 256 : hasRetryBudget ? baseIterationCap * 2 : baseIterationCap,
  );
  const change = (a = 0, b = 0) => Math.abs(a - b) / (order ? Math.max(a, b) || 1 : 1);
  const outgoing = compiled.outgoing;
  // Request routing on connections, compiled as playback compiles it: a caller's address on its Request, a filter.
  const callerRoute = new Map<string, CompiledRoute>();
  const requestFilter = new Map<string, CompiledMatch>();
  if (routes)
    for (const edge of diagram.edges) {
      const filter = compileFilter(edge.props?.requestFilter);
      if (filter) requestFilter.set(edge.id, filter);
      const role = entries.get(edge.from)?.role;
      const id = edge.props?.requestRouteId;
      if (
        edge.kind === "sync" &&
        typeof id === "string" &&
        (role === "source" || role === "processor" || role === "none") &&
        routes.has(id)
      )
        callerRoute.set(edge.id, routes.get(id)!);
    }
  // A traffic class: the business type plus, in a routed document, the request route and whether an unaddressed
  // request arrives at a router as a Request (sync). Unrouted classes keep the plain type as their key.
  interface TrafficClass {
    type: string;
    route?: CompiledRoute;
    sync?: boolean;
    aside?: boolean;
  }
  const classes = new Map<string, TrafficClass>();
  // Unrouted documents key classes by their type, as before routing; a routed document keys every class by its
  // whole tuple, so no type, route or router name can collide with another class.
  // Interned by type, route and sync flag: each distinct class is serialized once per analysis, not per traversal.
  const interned = new Map<string, Map<CompiledRoute | undefined, string[]>>();
  const classKey = (type: string, route?: CompiledRoute, sync?: boolean, aside = false): string => {
    if (!routes && !hasCaches) return type;
    let byRoute = interned.get(type);
    if (!byRoute) interned.set(type, (byRoute = new Map()));
    let pair = byRoute.get(route);
    if (!pair) byRoute.set(route, (pair = []));
    const slot = (sync ? 1 : 0) + (aside ? 2 : 0);
    let key = pair[slot];
    if (key === undefined) {
      key = pair[slot] = JSON.stringify([type, route?.id ?? null, !!sync, ...(aside ? [true] : [])]);
      classes.set(key, { type, route, sync, ...(aside ? { aside: true } : {}) });
    }
    return key;
  };
  const classOf = (key: string): TrafficClass => classes.get(key) ?? { type: key };
  const takes = (edge: CompiledEdge, c: TrafficClass) =>
    forwardingShare(entries.get(edge.from)!.role, edge, c.type, "routed", requestFilter.get(edge.id), c.route) > 0;
  /** The class leaving along an edge into `to`: an unaddressed Request into a router remembers it was a Request. */
  const along = (edge: CompiledEdge, type: string, route: CompiledRoute | undefined) =>
    classKey(
      type,
      route,
      hasCaches ? edge.sync : !route && edge.sync && !!entries.get(edge.to)?.table,
      asideLookups.has(edge.id),
    );
  const demand = new Map<string, Map<string, RouteDemand>>();
  // A router's decision for a traffic class never changes with rates: decided once per analysis (not per iteration),
  // with its eligible targets, the share they forward (deny targets block theirs before admission, as in playback)
  // and its action's quota buckets.
  interface Decision {
    eligible: CompiledEdge[];
    weights: number[];
    sum: number;
    forwarded: number;
    action: string;
    routedKey: string;
    requirements: QuotaRequirement[];
  }
  const decisions = new Map<string, Map<string, Decision | "legacy">>();
  function decide(
    id: string,
    table: CompiledTable,
    key: string,
    type: string,
    route: CompiledRoute | undefined,
    sync: boolean,
  ): Decision | "legacy" {
    let byClass = decisions.get(id);
    if (!byClass) decisions.set(id, (byClass = new Map()));
    const known = byClass.get(key);
    if (known) return known;
    const choice = chooseAction(table, route, sync);
    let decision: Decision | "legacy" = "legacy";
    if (!("legacy" in choice)) {
      const { eligible, weights } = forwardingTargets(
        "action" in choice ? choice.action.targets : [],
        (edgeId) => (outgoing.get(id) ?? []).find((edge) => edge.id === edgeId),
        (edge) => takes(edge, { type, route }),
      );
      const sum = weights.reduce((a, b) => a + b, 0);
      const action = "action" in choice ? choice.action.key : "";
      decision = {
        eligible,
        weights,
        sum,
        forwarded: sum ? eligible.reduce((total, edge, i) => total + (edge.deny ? 0 : weights[i]), 0) / sum : 0,
        action,
        routedKey: JSON.stringify([id, route?.id ?? "", action]),
        // The same buckets, by the same identities, playback charges (shared quotas are one bucket everywhere).
        requirements: "action" in choice ? actionRequirements(id, choice.action.key, choice.action.quotas) : [],
      };
    }
    byClass.set(key, decision);
    return decision;
  }
  // An action's quota buckets depend on the router and action only, never the traffic class: built once per analysis
  // against one index of the shared quotas.
  const sharedQuotas = new Map((diagram.planning?.sharedQuotas ?? []).map((q) => [q.id, q]));
  const actionBuckets = new Map<string, QuotaRequirement[]>();
  function actionRequirements(router: string, action: string, quotas: readonly Quota[]): QuotaRequirement[] {
    if (!quotas.length) return [];
    const cacheKey = JSON.stringify([router, action]);
    let known = actionBuckets.get(cacheKey);
    if (!known) {
      routingCounters.actionBuckets++;
      actionBuckets.set(cacheKey, (known = quotaRequirements(router, action, quotas, diagram.planning, sharedQuotas)));
    }
    return known;
  }
  // What arrives at each managed table router, by incoming connection and traffic class: its admission workload is
  // what its table forwards from each (no 404s, no deny shares, as in playback), connection by connection.
  const arrivals = new Map<string, Map<string, Map<string, number>>>();
  // What each router's rule quotas are offered, by router, route and action: settled with the rest of the demand,
  // then charged once on the admission ledger (below).
  const routed = new Map<string, { router: string; route: string; demand: RoutedDemand }>();
  const routeDemandAt = (id: string, route: CompiledRoute | undefined): RouteDemand => {
    let byRoute = demand.get(id);
    if (!byRoute) demand.set(id, (byRoute = new Map()));
    const key = route?.id ?? "";
    let d = byRoute.get(key);
    if (!d) byRoute.set(key, (d = { offered: 0, rejected: 0, throttled: 0 }));
    return d;
  };
  const groups = new Map<string, ConsumerGroup[]>();
  const assigned = new Map<string, ConsumerAssignment>();
  for (const [id, compiledGroups] of compiled.groups) {
    const broker = entries.get(id)!;
    groups.set(
      id,
      compiledGroups.map((group) => {
        const allocations = allocateGroupReplicas(
          broker.role,
          broker.props.partitions,
          group.members.map((id) => {
            const target = entries.get(id)!;
            return { id, role: target.role, replicas: target.replicas, lanes: target.props.admission?.lanes };
          }),
          broker.props.broker?.partitioned ?? false,
        );
        for (const [id, count] of allocations) {
          recordAssignment(
            assigned,
            id,
            count,
            broker.props.broker?.partitioned && revisionAtLeast(diagram.planning?.revision, "p2")
              ? broker.props.broker
              : undefined,
          );
        }
        return { broker, edges: group.edges, allocations };
      }),
    );
  }
  for (const [id, entry] of entries) {
    if (compiled.restricted.has(id)) entry.active = Math.min(entry.replicas, assigned.get(id)?.count ?? 0);
  }
  const external: Rates = new Map();
  let rates = external;
  let capped = false;
  let connections: Record<string, number> = Object.create(null);
  let retryRequests: Record<string, number> = Object.create(null);
  let priorRetryRequests: Record<string, number> = Object.create(null);
  function add(into: Rates, id: string, type: string, value: number, edge?: CompiledEdge): void {
    if (!(value > 0)) return;
    const retry = edge && !options.onCall && waiting.amplification.get(edge.id);
    if (edge && options.onCall) value *= options.onCall(edge, classOf(type), value);
    else if (retry) {
      retryRequests[edge!.id] = (retryRequests[edge!.id] ?? 0) + value;
      value *= expectedRetries(retry.policy, retry.probability, priorRetryRequests[edge!.id] ?? Infinity).attempts;
    }
    if (edge && order && order.get(id)! > order.get(edge.from)!) into = rates;
    const types = into.get(id) ?? new Map<string, number>();
    const sum = (types.get(type) ?? 0) + value;
    if (sum > RATE_CAP) capped = true;
    types.set(type, Math.min(RATE_CAP, sum));
    into.set(id, types);
    if (edge) connections[edge.id] = (connections[edge.id] ?? 0) + value;
    if (edge && into !== external) {
      const target = entries.get(id)!;
      if (target.table && target.role === "gateway" && target.props.admission) {
        let byEdge = arrivals.get(id);
        if (!byEdge) arrivals.set(id, (byEdge = new Map()));
        let byClass = byEdge.get(edge.id);
        if (!byClass) byEdge.set(edge.id, (byClass = new Map()));
        byClass.set(type, (byClass.get(type) ?? 0) + value);
      }
    }
  }
  /** A source's traffic: split by its mix's proportions (addressed classes), or one unaddressed class. */
  function enter(id: string, entry: Entry, type: string, rate: number): void {
    if (!entry.mix) {
      add(external, id, classKey(type), rate);
      return;
    }
    entry.mix.routes.forEach((route, i) => add(external, id, classKey(type, route), rate * entry.mix!.proportions[i]));
  }
  if (simulation) {
    for (const profile of simulation.traffic) {
      const entry = entries.get(profile.node);
      if (entry)
        enter(
          profile.node,
          entry,
          profile.messageType ?? entry.props.messageType,
          peakRate(profile.shape) * trafficMultiplier,
        );
    }
  } else {
    for (const [id, entry] of entries)
      if (entry.role === "source") enter(id, entry, entry.props.messageType, entry.props.ratePerSec);
  }
  const groupRate = (group: ConsumerGroup, edge: CompiledEdge) => {
    const target = entries.get(edge.to)!;
    const allocated = group.allocations.get(edge.to) ?? 0;
    if (!allocated) return 0;
    const { admission } = target.props;
    const rate = serviceRate(target, admission?.lanes ? target.active : allocated, edge.endpointId);
    if (!admission?.holds) return rate;
    // What it hands over waits for each limit on calls: the component's, the endpoint's, and those they share.
    const { memoryResidenceMs } = resolvedTiming(
      target.props,
      target.wait?.callMs,
      edge.endpointId,
      target.wait && target.wait.memoryResidenceMs - target.wait.workMs,
    );
    let calls = rate;
    for (const api of [admission.api, admission.endpoints.find((e) => e.id === edge.endpointId)?.behaviour]) {
      const shared = diagram.planning?.sharedAllocations?.find((a) => a.id === api?.sharedConcurrency);
      const limit = Math.min(api?.maxInFlight ?? Infinity, shared?.maxInFlight ?? Infinity);
      if (limit < Infinity) calls = Math.min(calls, limit && (limit * 1000) / Math.max(1, memoryResidenceMs));
    }
    if (!group.broker.props.broker?.partitioned) return calls;
    // A log waits for a rate budget too, and hands each of its parts to one call at a time (p4-w3).
    return Math.min(
      calls,
      laneRate(group, target, edge.endpointId),
      budgetRate(admission, edge.endpointId, diagram.planning?.sharedQuotas, true),
    );
  };
  const laneRate = (group: ConsumerGroup, target: Entry, endpointId?: string) =>
    ((group.allocations.get(target.input.id) ?? 0) * laneWidth(target.role, target.props) * 1000) /
    Math.max(1, resolvedTiming(target.props, target.wait?.callMs, endpointId).threadHoldMs);
  /** What one partition reader of `edge`'s consumer can take. */
  const readerRate = (edge: CompiledEdge) => {
    const target = entries.get(edge.to)!;
    const own = target.props.admission ? Infinity : serviceRate(target, 1, edge.endpointId);
    const { threadHoldMs } = resolvedTiming(target.props, target.wait?.callMs, edge.endpointId);
    // Nothing holds up what takes no time.
    return threadHoldMs ? Math.min(own, (laneWidth(target.role, target.props) * 1000) / threadHoldMs) : own;
  };
  /** Which part of its messages each reader of a topic with a hot key gets; undefined for every other topic. */
  const hotLoads = (group: ConsumerGroup, takes?: (id: string) => boolean) => {
    const { hotKeyShare, partitions } = group.broker.props;
    if (!hotKeyShare) return undefined;
    const members = [...group.allocations]
      .filter(([id, n]) => n > 0 && entries.get(id)!.up && group.edges.some((edge) => edge.to === id && !edge.deny))
      .map(([id, readers]) => ({ id, readers }));
    return members.length ? readerLoads(hotKeyShare, partitions, members, takes) : undefined;
  };
  function send(next: Rates, edge: CompiledEdge, type: string, rate: number, route?: CompiledRoute): void {
    if (!edge.deny) add(next, edge.to, along(edge, edge.emits ?? type, route), rate, edge);
  }
  // Broker filters depend on the traffic class and topology. A change in downstream
  // waiting times only invalidates the weights, including weights for repeated targets.
  interface BrokerPlan {
    accepted: number;
    edges: CompiledEdge[];
    multiplicity: Map<string, number>;
    destinations: string[];
    traffic: TrafficClass;
    version: number;
    shares: number[];
    /** What each can take a second. */
    room: number[];
    /** A topic with a hot key: the part each reader gets of what this class sends (hotLoads). */
    loads?: Map<string, number[]>;
  }
  type ActiveGroups = Map<ConsumerGroup, BrokerPlan>;
  const brokerPlans = new Map<string, Map<string, ActiveGroups>>();
  let remainingCells = BROKER_PLAN_CELL_CAP;
  let waitingVersion = 0;

  function matchGroup(group: ConsumerGroup, traffic: TrafficClass) {
    let accepted = 0;
    let match: Pick<BrokerPlan, "edges" | "multiplicity"> | undefined;
    for (const edge of group.edges) {
      if (!takes(edge, traffic)) continue;
      accepted++;
      if (edge.deny) continue;
      // In a sparse topic most classes do not use this subscription.
      match ??= { edges: [], multiplicity: new Map() };
      match.edges.push(edge);
      const counts = match.multiplicity;
      counts.set(edge.to, (counts.get(edge.to) ?? 0) + 1);
    }
    return match && { accepted, edges: match.edges, multiplicity: match.multiplicity };
  }

  /** A reader's room goes to every class it is handed, by how much there is of each. */
  function roomFor(group: ConsumerGroup, { edges, room }: BrokerPlan, rate: number): number[] {
    const classes = rates.get(edges[0].from);
    if (edges.length === 1 || !classes || classes.size === 1) return room;
    const handed = new Map<string, number>();
    for (const [key, each] of classes)
      for (const edge of matchGroup(group, classOf(key))?.edges ?? [])
        handed.set(edge.id, (handed.get(edge.id) ?? 0) + each);
    return room.map((most, i) => most * Math.min(1, rate / (handed.get(edges[i].id) || rate)));
  }

  function sendGroup(next: Rates, group: ConsumerGroup, plan: BrokerPlan, rate: number) {
    const { edges, accepted, multiplicity, destinations } = plan;
    const blocked = accepted !== edges.length;
    if (plan.version !== waitingVersion) {
      const weights = edges.map((edge) => groupRate(group, edge) / multiplicity.get(edge.to)!);
      plan.room = edges.map((edge, i) => {
        const { admission, concurrency } = entries.get(edge.to)!.props;
        if (!options.onShare || !admission || admission.holds || !entries.get(edge.from)!.props.broker?.partitioned)
          return weights[i];
        // A stream hands each of its parts to one reader at a time, whatever that reader's own limits allow.
        const { threadHoldMs } = resolvedTiming(
          entries.get(edge.to)!.props,
          entries.get(edge.to)!.wait?.callMs,
          edge.endpointId,
        );
        const lanes = ((group.allocations.get(edge.to) ?? 0) * concurrency * 1000) / Math.max(1, threadHoldMs);
        return Math.min(weights[i], lanes / multiplicity.get(edge.to)!);
      });
      if (!blocked) {
        const infinite = weights.filter((weight) => weight === Infinity).length;
        const sum = weights.reduce((value, weight) => value + (Number.isFinite(weight) ? weight : 0), 0);
        for (let i = 0; i < weights.length; i++) {
          weights[i] = infinite
            ? weights[i] === Infinity
              ? 1 / infinite
              : 0
            : sum
              ? weights[i] / sum
              : 1 / edges.length;
        }
      }
      plan.shares = weights;
      plan.version = waitingVersion;
    }
    // Which partition a message is in decides who reads it, whatever room the others have.
    const { loads } = plan;
    const keyed =
      loads &&
      edges.map((edge) => {
        const each = (rate * edges.length) / accepted;
        const most = blocked ? readerRate(edge) : Infinity;
        return (
          (loads.get(edge.to) ?? []).reduce((sum, load) => sum + Math.min(load * each, most), 0) /
          multiplicity.get(edge.to)!
        );
      });
    // Show capacity shares by what readers can take. Monthly use gives them turns, as playback does.
    const turns = keyed || (!blocked && options.onShare?.(edges, plan.traffic, rate, roomFor(group, plan, rate)));
    // A deny rule always has room. Each allowed edge can take at most its
    // round-robin share, capped by its service rate. The rest is blocked.
    const values = edges.map((_, i) =>
      turns ? turns[i] : blocked ? Math.min(rate / accepted, plan.shares[i]) : rate * plan.shares[i],
    );
    for (let i = 0; i < edges.length; i++) add(next, edges[i].to, destinations[i], values[i], edges[i]);
    options.onDelivery?.(edges, plan.traffic, values, rate, send.bind(null, next));
  }

  function propagateBroker(next: Rates, id: string, key: string, rate: number) {
    const subscriptions = groups.get(id);
    if (!subscriptions?.length) return;
    let byClass = brokerPlans.get(id);
    const cached = byClass?.get(key);
    if (cached) {
      for (const [group, plan] of cached) sendGroup(next, group, plan, rate);
      return;
    }
    // Brokers preserve the incoming type. Only an edge can rename the outgoing class.
    const traffic = classOf(key);
    // Charge one cell per class (even an empty one), active group and allowed
    // edge. On overflow discard the partial index and keep sending one group
    // at a time. Earlier complete indexes remain usable until this solve ends.
    let active: ActiveGroups | undefined = remainingCells > 0 ? new Map() : undefined;
    let cells = 1;
    for (const group of subscriptions) {
      const match = matchGroup(group, traffic);
      if (!match) continue;
      const plan: BrokerPlan = {
        ...match,
        destinations: match.edges.map((edge) => along(edge, edge.emits ?? traffic.type, traffic.route)),
        traffic,
        version: -1,
        shares: [],
        room: [],
        loads: hotLoads(group, (id) => match.multiplicity.has(id)),
      };
      sendGroup(next, group, plan, rate);
      cells += 1 + match.edges.length;
      if (cells > remainingCells) {
        remainingCells = 0;
        active = undefined;
      }
      active?.set(group, plan);
    }
    if (active) {
      if (!byClass) brokerPlans.set(id, (byClass = new Map()));
      byClass.set(key, active);
      remainingCells -= cells;
    }
  }
  function cachedRate(
    id: string,
    c: TrafficClass,
    value: number,
    rule: { id: string; policy: CachePolicy } | undefined,
    admitted = 1,
  ): number {
    if (!rule) return value;
    const cache = cacheDemand[id]?.[rule.id];
    const hit = cache?.hitRatio ?? 0;
    const served = cache?.fetchShare === undefined ? hit : 1 - cache.fetchShare;
    if (served && routes) {
      const demand = routeDemandAt(id, c.route);
      demand.servedFromCache = (demand.servedFromCache ?? 0) + value * admitted * served;
    }
    return value * (cache?.fetchShare ?? 1 - hit);
  }
  /** Connection shares for ordinary forwarding and cold-origin projection use the same caller semantics. */
  function connectionShare(edge: CompiledEdge, type: string, injected = false): number {
    return forwardingShare(
      entries.get(edge.from)!.role,
      edge,
      type,
      injected ? "injected" : "output",
      undefined,
      undefined,
      cacheMatchers.has(edge.from),
    );
  }
  // Cold-cache origin demand by cache, rule and origin connection, recorded where propagation dispatches each fetch:
  // a cache records its own forwarding, a cache-aside caller its own conditional call. No parallel projection, so
  // callers sharing one cache, shares, filters, renamed lookups and routing tables all keep propagation's attribution.
  let coldFetches = new Map<string, Map<string, Map<CompiledEdge, number>>>();
  function recordCold(cache: string, rule: string, edge: CompiledEdge, rate: number): void {
    if (!(rate > 0) || !edge.sync || edge.deny || edge.dlq) return;
    let byRule = coldFetches.get(cache);
    if (!byRule) coldFetches.set(cache, (byRule = new Map()));
    let byEdge = byRule.get(rule);
    if (!byEdge) byRule.set(rule, (byEdge = new Map()));
    byEdge.set(edge, (byEdge.get(edge) ?? 0) + rate);
  }
  /** The rule a cache-aside lookup's own traffic class matches at its cache: its type (renamed or not), address, kind. */
  function lookupRule(lookup: CompiledEdge, type: string, route: CompiledRoute | undefined) {
    return cacheMatchers.get(lookup.to)?.(lookup.emits ?? type, branchRoute(lookup, route), lookup.sync);
  }
  /** A conditional origin call sent at `rate` by a router: with its lookup's cache cold, all of it is that cache's. */
  function recordAsideCold(edge: CompiledEdge, type: string, route: CompiledRoute | undefined, rate: number): void {
    const lookup = aside.size ? compiledEdges.get(aside.get(edge.id) ?? "") : undefined;
    const rule = lookup && lookupRule(lookup, type, route);
    if (rule) recordCold(lookup.to, rule.id, edge, rate);
  }
  /** An origin fetch's modeled response time; a cache-aside fetch adds the lookup reply and the caller's dispatch. */
  function originResponse(cache: Entry, edge: CompiledEdge): number {
    const target = entries.get(edge.to)!;
    const delay = edgeInputs.get(edge.id)?.props?.networkDelayMs;
    const lookup = aside.get(edge.id);
    const lookupDelay = lookup && edgeInputs.get(lookup)?.props?.networkDelayMs;
    return (
      10 +
      // The lookup reply and the caller's second dispatch each cross a logical tick.
      (lookup ? 20 + resolvedTiming(cache.props).workMs + (typeof lookupDelay === "number" ? lookupDelay : 0) : 0) +
      (waiting.nodes.get(edge.to)?.memoryResidenceMs ?? resolvedTiming(target.props).workMs) +
      2 * (typeof delay === "number" ? delay : 0)
    );
  }
  function propagate(next: Rates, entry: Entry, key: string, rate: number, injected: boolean): void {
    if (!rate) return;
    const id = entry.input.id;
    const c = classOf(key);
    let type = c.type;
    const route = c.route;
    const arrived = rate;
    const passes = (edge: CompiledEdge) => options.onPass?.(edge, c, arrived, injected) ?? 1;
    options.onArrival?.(id, c, rate, injected);
    if (routes) routeDemandAt(id, route).offered += rate;
    const matcher = hasCaches ? cacheMatchers.get(id) : undefined;
    const rule = typeof matcher === "function" ? matcher(c.type, route, !!c.sync) : undefined;
    type = outputType(entry.role, entry.props.emits, type);
    if (entry.table && entry.role === "gateway") {
      const decision = decide(id, entry.table, key, type, route, !!c.sync);
      if (decision !== "legacy") {
        if (!decision.eligible.length) {
          routeDemandAt(id, route).rejected += rate;
          return;
        }
        // Rule quotas are admission limits like any other: the analysis carries offered demand downstream and
        // reports what the quotas would reject (429) from the settled ledger, never cutting demand mid-solve.
        if (decision.forwarded > 0) {
          const routedKey = decision.routedKey;
          const known = routed.get(routedKey);
          if (known) known.demand.rate += rate * decision.forwarded;
          else
            routed.set(routedKey, {
              router: id,
              route: route?.id ?? "",
              demand: {
                router: id,
                action: decision.action,
                route: route?.id ?? "",
                requirements: decision.requirements,
                rate: rate * decision.forwarded,
              },
            });
        }
        const forwarded = cachedRate(id, c, rate, rule, decision.forwarded);
        if (c.aside) return;
        decision.eligible.forEach((edge, i) => {
          // A deny rule's share is blocked at this router and goes no further.
          send(next, edge, type, ((forwarded * decision.weights[i]) / decision.sum) * passes(edge), route);
          if (rule) recordCold(id, rule.id, edge, (rate * decision.weights[i]) / decision.sum);
          recordAsideCold(edge, type, route, (forwarded * decision.weights[i]) / decision.sum);
        });
        return;
      }
    }
    const offered = rate;
    rate = cachedRate(id, c, rate, rule);
    // A service's lookup replies locally; that service owns the conditional origin call.
    if (c.aside) return;
    if (brokerRole(entry.role)) {
      propagateBroker(next, id, key, rate);
      return;
    }
    const routesOut = (outgoing.get(id) ?? []).filter((edge) => takes(edge, { type, route: branchRoute(edge, route) }));
    if (entry.role === "gateway") {
      // Equal shares; health checks leave out targets that are down while another is up. A deny rule's share is
      // blocked at this node and goes no further.
      const healthy = entry.props.healthChecks ? routesOut.filter((edge) => !entries.get(edge.to)!.down) : routesOut;
      const pool = healthy.length ? healthy : routesOut;
      for (const edge of pool) {
        send(next, edge, type, (rate / pool.length) * passes(edge), route);
        if (rule) recordCold(id, rule.id, edge, offered / pool.length);
        recordAsideCold(edge, type, route, rate / pool.length);
      }
    } else {
      for (const edge of routesOut) {
        if (edge.deny) continue;
        const share = connectionShare(edge, type, injected);
        if (!share) continue;
        const lookupId = aside.get(edge.id);
        let missShare = 1;
        if (lookupId) {
          const lookup = compiledEdges.get(lookupId);
          if (!lookup || !routesOut.includes(lookup)) continue;
          const asideRule = lookupRule(lookup, type, route);
          const cached = asideRule && cacheDemand[lookup.to]?.[asideRule.id];
          const lookupShare = connectionShare(lookup, type, injected);
          missShare = (cached?.fetchShare ?? 1 - (cached?.hitRatio ?? 0)) * lookupShare;
          // With that cache cold every lookup misses: this caller's own conditional call is that cache's cold demand.
          if (asideRule) recordCold(lookup.to, asideRule.id, edge, rate * share * lookupShare);
        }
        send(next, edge, type, rate * share * missShare * passes(edge), branchRoute(edge, route));
        if (rule) recordCold(id, rule.id, edge, offered * share * missShare);
      }
    }
  }
  /** A caller's explicit address on its own Request branch (playback sets it before that branch's filters). */
  function branchRoute(edge: CompiledEdge, route: CompiledRoute | undefined): CompiledRoute | undefined {
    return callerRoute.get(edge.id) ?? route;
  }
  // Another run named these classes, and this one may not have come across them yet.
  if (options.back && (routes || hasCaches))
    for (const types of options.back.values())
      for (const key of types.keys()) {
        const [type, route, sync, isAside] = JSON.parse(key) as [string, string | null, boolean, boolean?];
        classKey(type, route === null ? undefined : routes?.get(route), sync, isAside);
      }
  let back: Rates = options.back ?? new Map(),
    converged = false,
    iterations = 0;
  for (; iterations < iterationCap; iterations++) {
    connections = Object.create(null);
    retryRequests = Object.create(null);
    demand.clear();
    routed.clear();
    arrivals.clear();
    if (hasCaches) {
      coldFetches = new Map();
      cacheDemand = Object.create(null);
      // Rules that share one fetch per item: what each saves depends on the tracking budget, known after every rule.
      const coalesced: { node: string; rule: string; policy: CachePolicy; item: CacheDemand }[] = [];
      for (const [id, matcher] of cacheMatchers) {
        const byRule: Record<string, CacheDemand> = Object.create(null);
        const demands = new Map<string, { policy: CachePolicy; item: CacheDemand }>();
        for (const [key, rate] of rates.get(id) ?? []) {
          const c = classOf(key),
            rule = matcher(c.type, c.route, !!c.sync);
          if (!rule) continue;
          const entry = entries.get(id)!;
          const decision =
            entry.table && entry.role === "gateway"
              ? decide(id, entry.table, key, outputType(entry.role, entry.props.emits, c.type), c.route, !!c.sync)
              : "legacy";
          const admitted = decision === "legacy" ? 1 : decision.forwarded;
          if (!admitted) continue;
          const origins =
            c.aside || decision === "legacy"
              ? (c.aside ? (asideCompiledOrigins.get(id) ?? []) : (outgoing.get(id) ?? [])).filter(
                  (edge) =>
                    edge.sync &&
                    !edge.deny &&
                    !edge.dlq &&
                    takes(edge, { type: c.type, route: branchRoute(edge, c.route) }),
                )
              : decision.eligible;
          const item = (byRule[rule.id] ??= { rate: 0, fetchMs: 0, hitRatio: 0, origins: Object.create(null) });
          let fetchMs = 0;
          // Fetch latency for the hit model; each origin's cold demand is recorded by propagation (recordCold).
          origins.forEach((edge, index) => {
            if (edge.deny) return;
            const response = originResponse(entry, edge);
            if ((entry.role !== "gateway" || c.aside) && !connectionShare(edge, c.type)) return;
            if (entry.role === "gateway" && !c.aside)
              fetchMs +=
                response *
                (decision === "legacy"
                  ? 1 / origins.length
                  : decision.weights[index] / decision.forwarded / decision.sum);
            else fetchMs = Math.max(fetchMs, response);
          });
          item.rate += rate * admitted;
          item.fetchMs += rate * admitted * fetchMs;
          demands.set(rule.id, { policy: rule.policy, item });
        }
        for (const [rule, { policy, item }] of demands) {
          item.fetchMs /= item.rate;
          const prior = hitMemo.get(policy);
          if (prior?.rate === item.rate && prior.fetchMs === item.fetchMs) item.hitRatio = prior.hit;
          else {
            item.hitRatio = cacheHitShare(policy, item.rate, item.fetchMs);
            hitMemo.set(policy, { rate: item.rate, fetchMs: item.fetchMs, hit: item.hitRatio });
          }
          if (policy.coalesce && !policy.noStore) coalesced.push({ node: id, rule, policy, item });
        }
        cacheDemand[id] = byRule;
      }
      // Allocate the shared budget after every rule's demand is known, as Live does.
      updateCacheTracking();
      for (const { node, rule, policy, item } of coalesced) {
        const tracked = cacheTracking.get(node)?.get(rule) ?? 0;
        const prior = fetchMemo.get(policy);
        if (prior?.rate === item.rate && prior.fetchMs === item.fetchMs && prior.tracked === tracked)
          item.fetchShare = prior.fetch;
        else {
          item.fetchShare = cacheFetchShare(policy, item.rate, item.fetchMs, tracked);
          fetchMemo.set(policy, { rate: item.rate, fetchMs: item.fetchMs, tracked, fetch: item.fetchShare });
        }
      }
    }
    let asideWaitChanged = false;
    if (aside.size) {
      const shares: Record<string, number> = {};
      const fetchShares: Record<string, number> = {};
      const lookupShares = new Map<string, { miss: number; fetch: number }>();
      for (const lookupId of asideLookups) {
        const lookup = compiledEdges.get(lookupId)!;
        const entry = entries.get(lookup.from)!;
        let requestRate = 0,
          misses = 0,
          fetches = 0;
        for (const [key, rate] of rates.get(lookup.from) ?? []) {
          const c = classOf(key);
          const type = outputType(entry.role, entry.props.emits, c.type);
          const route = branchRoute(lookup, c.route);
          const injected = external.get(lookup.from)?.get(key) ?? 0;
          const share = (mode: "injected" | "output") =>
            forwardingShare(
              entry.role,
              lookup,
              type,
              mode,
              requestFilter.get(lookup.id),
              route,
              cacheMatchers.has(lookup.from),
            );
          const weight = injected * share("injected") + Math.max(0, rate - injected) * share("output");
          if (!weight || lookup.deny) continue;
          const rule = cacheMatchers.get(lookup.to)?.(lookup.emits ?? type, route, lookup.sync);
          const cached = rule && cacheDemand[lookup.to]?.[rule.id];
          requestRate += weight;
          misses += weight * (1 - (cached?.hitRatio ?? 0));
          fetches += weight * (cached?.fetchShare ?? 1 - (cached?.hitRatio ?? 0));
        }
        lookupShares.set(lookupId, {
          miss: requestRate ? misses / requestRate : 1,
          fetch: requestRate ? fetches / requestRate : 1,
        });
      }
      for (const [edge, lookup] of aside) {
        const share = lookupShares.get(lookup)!;
        shares[edge] = share.miss;
        fetchShares[edge] = share.fetch;
      }
      asideWaitChanged =
        Object.entries(shares).some(([id, value]) => value !== asideMissShares[id]) ||
        Object.entries(fetchShares).some(([id, value]) => value !== asideFetchShares[id]);
      asideMissShares = shares;
      asideFetchShares = fetchShares;
    }
    let next: Rates = new Map([...external].map(([id, types]) => [id, new Map(types)]));
    const prior = rates;
    if (order) {
      rates = next;
      next = new Map();
      for (const [id, types] of back) for (const [key, rate] of types) add(rates, id, key, rate);
    }
    for (const id of order?.keys() ?? rates.keys()) {
      const types = rates.get(id);
      if (!types) continue;
      const entry = entries.get(id)!;
      for (const [key, rate] of types) {
        const injection = external.get(id)?.get(key) ?? 0;
        propagate(next, entry, key, injection, true);
        propagate(next, entry, key, Math.max(0, rate - injection), false);
      }
    }
    // This pass's cold origin demand, timed with the waiting plan its cache demand used.
    for (const [id, byRule] of coldFetches) {
      const entry = entries.get(id)!;
      for (const [ruleId, byEdge] of byRule) {
        const item = cacheDemand[id]?.[ruleId];
        if (!item) continue;
        const origins: NonNullable<typeof item.origins> = Object.create(null);
        for (const [edge, rate] of byEdge) {
          const demand = (origins[edge.to] ??= { rate: 0, fetchMs: 0, edge: edge.id });
          demand.rate += rate;
          demand.fetchMs += rate * originResponse(entry, edge);
        }
        for (const origin of Object.values(origins)) origin.fetchMs /= origin.rate;
        item.origins = origins;
      }
    }
    let error = 0;
    if (order) {
      const settled = settle?.(back, next);
      if (settled) ({ back, error } = settled);
      else if (next.size) break;
    } else rates = next;
    for (const id of new Set([...prior.keys(), ...rates.keys()])) {
      for (const type of new Set([...(prior.get(id)?.keys() ?? []), ...(rates.get(id)?.keys() ?? [])]))
        error = Math.max(error, change(rates.get(id)?.get(type), prior.get(id)?.get(type)));
    }
    if (asideWaitSensitive && asideWaitChanged) {
      waiting = waitingPlan(retryRequests, asideMissShares, asideFetchShares);
      applyAsideWaiting();
      waitingVersion++;
    }
    if (hasRetryBudget) {
      let retryError = 0;
      for (const id of waiting.amplification.keys())
        retryError = Math.max(retryError, change(retryRequests[id], priorRetryRequests[id]));
      error = Math.max(error, retryError);
      if (retryError) {
        priorRetryRequests = retryRequests;
        waiting = waitingPlan(retryRequests, asideMissShares, asideFetchShares);
        for (const [id, wait] of waiting.nodes)
          if (entries.get(id)?.role === "processor" || wait.poolCeiling !== undefined) entries.get(id)!.wait = wait;
        if (aside.size) applyAsideWaiting();
        waitingVersion++;
      }
    }
    if (error < 1e-7 && !capped) {
      converged = true;
      iterations++;
      break;
    }
  }
  if (aside.size && !asideWaitSensitive) {
    // Zero-cost calls cannot change demand or response times. Resolve their reply
    // counts once after rates settle instead of re-walking the graph every pass.
    waiting = waitingPlan(retryRequests, asideMissShares, asideFetchShares);
    applyAsideWaiting();
  }
  const incoming = new Map<string, CompiledEdge[]>();
  for (const edge of compiled.edges) {
    if (edge.deny || (edge.dlq && !options.onDelivery)) continue;
    const list = incoming.get(edge.to) ?? [];
    list.push(edge);
    incoming.set(edge.to, list);
  }
  /** The topics with a hot key: NodeCapacity.hotKey. */
  const hotKeys = new Map<string, NonNullable<NodeCapacity["hotKey"]>>();
  /** By broker, the group that limits what it can take. */
  const slowest = new Map<string, ConsumerGroup | undefined>();
  type Most = (to: string, log: boolean) => number;
  /** As `group`, with this many partitions and replicas. */
  const resized = (group: ConsumerGroup, partitions: number, replicas: (id: string) => number): ConsumerGroup => ({
    ...group,
    replicas,
    broker: { ...group.broker, props: { ...group.broker.props, partitions } },
    allocations: allocateGroupReplicas(
      group.broker.role,
      partitions,
      [...group.allocations.keys()].map((id) => {
        const { role, props } = entries.get(id)!;
        return { id, role, replicas: replicas(id), lanes: props.admission?.lanes };
      }),
    ),
  });
  const offeredTo = (group: ConsumerGroup) => total(rates.get(group.broker.input.id));
  /** By consumer of a topic with a hot key, the part of everything the topic gets that each of its readers reads. */
  const hotParts = (group: ConsumerGroup, offered: number) => {
    const sum = new Map<string, number[]>();
    const count = (part: number, loads?: Map<string, number[]>) => {
      for (const [to, each] of loads ?? []) {
        const so = sum.get(to);
        sum.set(to, so ? so.map((load, i) => load + each[i] * part) : each.map((load) => load * part));
      }
    };
    if (!offered) count(1, hotLoads(group));
    else
      for (const [key, rate] of rates.get(group.broker.input.id) ?? []) {
        const match = matchGroup(group, classOf(key));
        // A deny rule always has room.
        if (match && match.accepted === match.edges.length)
          count(
            rate / offered,
            hotLoads(group, (to) => match.multiplicity.has(to)),
          );
      }
    return sum;
  };
  /**
   * How busy the processors are of the busiest replica that reads a part of `group`'s topic. Each topic and group gives
   * its reader n to replica n, so the hot partitions of several meet on the same one. Other work is spread evenly.
   */
  const processorUse = (id: string, group: ConsumerGroup, parts: number[], offered: number) => {
    const { props, active } = entries.get(id)!;
    const most = resourceCapacity(props.resources, 1, 0);
    if (most === Infinity) return 0;
    const sum = parts.map((part) => part * offered);
    let rest = total(rates.get(id)) - sum.reduce((a, b) => a + b, 0);
    for (const other of [...groups.values()].flat()) {
      if (other.edges === group.edges || !other.allocations.has(id) || !other.broker.props.broker?.partitioned)
        continue;
      const { hotKeyShare, partitions } = other.broker.props;
      const now = group.replicas ? resized(other, partitions, group.replicas) : other;
      const readers = now.allocations.get(id)!;
      const sent = other.edges.reduce((all, edge) => all + (edge.to === id ? (connections[edge.id] ?? 0) : 0), 0);
      const gets = hotKeyShare ? hotParts(now, offeredTo(other)).get(id) : undefined;
      for (let i = 0; i < Math.min(readers, sum.length); i++)
        sum[i] += gets ? gets[i] * offeredTo(other) : sent / readers;
      rest -= sent;
    }
    const spread = Math.max(0, rest) / Math.max(1, group.replicas?.(id) ?? active);
    return Math.max(...sum.map((rate, i) => (parts[i] ? rate + spread : 0))) / most;
  };
  /** By consumer: the most the topic can take before one of its readers is full, and the part of everything it gets. */
  const hotReaders = (group: ConsumerGroup, offered: number) =>
    [...hotParts(group, offered)].flatMap(([id, loads]) => {
      const all = loads.reduce((a, b) => a + b, 0);
      const rate = Math.min(...group.edges.filter((edge) => edge.to === id && !edge.deny).map(readerRate));
      const busiest = Math.max(...loads);
      // What it can take of the topic before the busiest reader is full, or the processors it shares.
      const use = processorUse(id, group, loads, offered);
      return all ? [{ id, all, most: Math.min(rate / busiest, use ? offered / use : Infinity) }] : [];
    });
  /** What a topic with a hot key can take before one of the group's readers is full. */
  const hotLimit = (group: ConsumerGroup, offered: number, most?: Most) =>
    Math.min(
      ...hotReaders(group, offered).map(({ id, most: reads, all }) => {
        const own = group.edges.filter((edge) => edge.to === id && !edge.deny).map((edge) => groupRate(group, edge));
        return Math.min(reads, Math.min(...own, most?.(id, true) ?? Infinity) / all);
      }),
    );
  /** The fewest replicas that a service may run on: an autoscaler's minimum, unless it's known how many are ready. */
  const smallest = (id: string) => {
    const { props, active, replicas } = entries.get(id)!;
    const known = options.readyReplicas?.[id] !== undefined;
    return Math.max(1, (known ? undefined : resourcePlan(props, 0, active, capacityMultiplier)?.min) ?? replicas);
  };
  /** NodeCapacity.hotRead. Undefined when several services share the group: any of them may get that partition next. */
  const hotRead = (group: ConsumerGroup, offered: number): NodeCapacity["hotRead"] => {
    const { partitions, hotKeyShare } = group.broker.props;
    const edges = group.edges.filter((edge) => !edge.deny);
    const [{ to }] = edges;
    const takes = Math.min(resourceCapacity(entries.get(to)!.props.resources, 1, 0), ...edges.map(readerRate));
    if (edges.some((edge) => edge.to !== to || readerRate(edge) !== readerRate(edges[0])) || takes === Infinity)
      return undefined;
    // What the group takes of the topic, as one reader of one partition gets it.
    const all =
      (hotParts(
        resized(group, 1, () => 1),
        offered,
      ).get(to)?.[0] ?? 0) * offered;
    return {
      topic: group.broker.input.id,
      gets: all * partitionShare(0, hotKeyShare!, partitions),
      takes,
      keyFull: all * hotKeyShare! > takes * (1 + 1e-6),
    };
  };
  const noteHotKey = (group: ConsumerGroup, offered: number, even: number) => {
    const { id } = group.broker.input;
    const { hotKeyShare, partitions } = group.broker.props;
    const hot = hotKeys.get(id) ?? { share: partitionShare(0, hotKeyShare!, partitions), even, readers: {} };
    hot.even = Math.min(hot.even, even);
    // A consumer that scales out is measured at its largest: then the busiest reader has the fewest other partitions.
    const widest = resized(group, partitions, (to) => {
      const { props, active, replicas } = entries.get(to)!;
      return resourcePlan(props, 0, active, capacityMultiplier)?.max ?? replicas;
    });
    for (const { id: to, most } of hotReaders(widest, offered))
      hot.readers[to] = Math.min(hot.readers[to] ?? Infinity, most);
    hotKeys.set(id, hot);
  };
  /** What a broker's consumers drain, each at `most` what its own limits leave it. */
  const drained = (id: string, offered: number, most?: Most): number => {
    const byClass = brokerPlans.get(id);
    const limits = (groups.get(id) ?? []).map((group) => {
      const log = !!group.broker.props.broker?.partitioned;
      const capacities = new Map(
        group.edges
          .filter((edge) => !edge.deny)
          .map((edge) => [edge.to, Math.min(groupRate(group, edge), most?.(edge.to, log) ?? Infinity)]),
      );
      // Keep the solver's class order, including uncached classes and those
      // first seen on the last iteration. A matching deny never limits the broker.
      const demands: { rate: number; consumers: string[] }[] = [];
      for (const [key, rate] of rates.get(id) ?? []) {
        const cached = byClass?.get(key);
        const match = cached ? cached.get(group) : matchGroup(group, classOf(key));
        if (match && match.accepted === match.edges.length)
          demands.push({ rate, consumers: [...match.multiplicity.keys()] });
      }
      const even = demands.length
        ? compatibleScale(demands, capacities) * offered
        : offered
          ? Infinity
          : [...capacities.values()].reduce((sum, rate) => sum + rate, 0);
      if (!group.broker.props.hotKeyShare) return even;
      noteHotKey(group, offered, even);
      return Math.min(even, hotLimit(group, offered, most));
    });
    const least = limits.length ? Math.min(...limits) : 0;
    slowest.set(id, groups.get(id)?.[limits.indexOf(least)]);
    return least;
  };
  const nodes: Record<string, NodeCapacity> = Object.create(null);
  for (const [id, entry] of entries) {
    const offered = total(rates.get(id));
    let timing = resolvedTiming(
      entry.props,
      entry.wait?.callMs,
      undefined,
      entry.wait ? entry.wait.memoryResidenceMs - entry.wait.workMs : undefined,
    );
    if (entry.wait && offered > 0) {
      let work = timing.workMs * total(external.get(id));
      let weight = total(external.get(id));
      for (const edge of incoming.get(id) ?? []) {
        const rate = connections[edge.id] ?? 0;
        work += resolvedTiming(entry.props, 0, edge.endpointId).workMs * rate;
        weight += rate;
      }
      if (weight > 0)
        timing = {
          workMs: work / weight,
          threadHoldMs: work / weight + entry.wait.callMs,
          memoryResidenceMs: work / weight + entry.wait.memoryResidenceMs - entry.wait.workMs,
        };
    }
    let capacity = Math.min(
      entry.wait?.poolCeiling ?? Infinity,
      entry.props.admission ? (entry.up ? Infinity : 0) : serviceRate(entry),
    );
    if (brokerRole(entry.role)) capacity = entry.up ? drained(id, offered) : 0;
    nodes[id] = {
      id,
      ...(entry.wait
        ? {
            waits: {
              ...entry.wait,
              ...timing,
              slots: entry.active * entry.props.concurrency,
              ceiling: (entry.active * entry.props.concurrency * 1000) / timing.threadHoldMs,
            },
          }
        : {}),
      label: entry.input.label,
      role: entry.role,
      ...(!entry.up ? { status: entry.down ? ("down" as const) : ("paused" as const) } : {}),
      resourcePlan: resourcePlan(entry.props, offered, entry.active, capacityMultiplier, timing),
      capacity,
      offered,
      utilization: ratio(offered, capacity),
      replicas: entry.replicas,
      activeReplicas: entry.active,
      idleReplicas: entry.replicas - entry.active,
      ...(assigned.get(id)?.spec ? { assignment: assigned.get(id)!.spec } : {}),
      ...(entry.role === "gateway" && entry.props.device ? { device: true } : {}),
      ...(entry.role === "store" && entry.props.concurrency < Infinity ? { queryLimit: entry.props.concurrency } : {}),
      ...(entry.props.admission ? { managed: true } : {}),
    };
  }
  // A managed table router's admission workload, by endpoint and matched action: what its table forwards from each
  // connection's traffic classes (no 404s, no deny shares), each row's transaction carrying its rule's buckets.
  const forwardedRows = (id: string, entry: Entry, endpoint: string | undefined, byClass?: Map<string, number>) => {
    const rows: { id?: string; rate: number; action?: string; route?: string; rule?: readonly QuotaRequirement[] }[] =
      [];
    for (const [key, rate] of byClass ?? []) {
      const c = classOf(key);
      const decision = decide(id, entry.table!, key, c.type, c.route, !!c.sync);
      if (decision === "legacy") rows.push({ id: endpoint, rate });
      else if (decision.eligible.length && decision.forwarded > 0)
        rows.push({
          id: endpoint,
          rate: rate * decision.forwarded,
          action: decision.action,
          route: c.route?.id ?? "",
          rule: decision.requirements,
        });
    }
    return rows;
  };
  const tableRouter = (entry: Entry) => !!entry.table && entry.role === "gateway";
  /** p4-w3: only brokers feed it, so what it has no room for waits or comes back. */
  const fedInTurn = (id: string, { props }: Entry) => {
    const feeds = incoming.get(id);
    return !!props.admission?.holds && !!feeds?.length && feeds.every((e) => brokerRole(entries.get(e.from)!.role));
  };
  const managed = [...entries].flatMap(([id, entry]) =>
    entry.props.admission
      ? [
          {
            id,
            policy: {
              ...entry.props.admission,
              slots:
                entry.props.admission.fixedSlotsPerReplica === undefined
                  ? entry.props.admission.slots
                  : Math.min(
                      entry.props.admission.slots ?? Infinity,
                      entry.active * entry.props.admission.fixedSlotsPerReplica,
                    ),
            },
            offered: nodes[id].offered,
            turns: fedInTurn(id, entry),
            timing: resolvedTiming(
              entry.props,
              entry.wait?.callMs,
              undefined,
              entry.wait ? entry.wait.memoryResidenceMs - entry.wait.workMs : undefined,
            ),
            endpoints: tableRouter(entry)
              ? [
                  ...(incoming.get(id) ?? []).flatMap((e) =>
                    forwardedRows(id, entry, e.endpointId, arrivals.get(id)?.get(e.id)),
                  ),
                  ...forwardedRows(id, entry, undefined, external.get(id)),
                ]
              : [
                  ...(incoming.get(id) ?? []).map((e) => ({ id: e.endpointId, rate: connections[e.id] ?? 0 })),
                  { rate: total(external.get(id)) },
                ],
          },
        ]
      : [],
  );
  const routedDemand = [...routed.values()];
  const plan = admissionPlan(
    managed,
    diagram.planning,
    routedDemand.map((r) => r.demand),
  );
  routedDemand.forEach(({ router, route, demand: d }, i) => {
    const throttled = d.rate * (1 - plan.admitted[i]);
    if (throttled > 0) demand.get(router)!.get(route)!.throttled += throttled;
  });
  /** p4-w3: what each managed consumer can work on, short of a rate budget: beyond it messages wait. */
  const working = new Map<string, number>();
  for (const [id, capacity] of plan.capacities) {
    let works = Math.min(nodes[id].capacity, plan.calling.get(id)!);
    nodes[id].capacity = Math.min(nodes[id].capacity, capacity);
    const entry = entries.get(id)!;
    if (entry.props.resources && entry.up) {
      const policy = entry.props.admission!;
      const baseTime = policy.api.latencyMs ?? entry.props.latencyMs;
      const duration = (incoming.get(id) ?? []).reduce(
        (sum, edge) =>
          sum +
          (connections[edge.id] ?? 0) *
            (policy.endpoints.find((e) => e.id === edge.endpointId)?.behaviour?.latencyMs ?? baseTime),
        total(external.get(id)) * baseTime,
      );
      const meanTime = nodes[id].offered > 0 ? duration / nodes[id].offered : baseTime;
      const processors = entry.active * resourceCapacity(entry.props.resources, entry.props.concurrency, meanTime);
      nodes[id].capacity = Math.min(nodes[id].capacity, processors);
      works = Math.min(works, processors);
    }
    nodes[id].utilization = ratio(nodes[id].offered, nodes[id].capacity);
    if (fedInTurn(id, entry)) {
      const logs = incoming.get(id)!.every((e) => entries.get(e.from)!.props.broker?.partitioned);
      const refusing = plan.refusing.get(id)!;
      // Refused beyond its rate budgets, unless it can't work that fast; and always, when it can't take some call.
      if (refusing > 0 && (logs || works <= refusing * (1 + 1e-9))) nodes[id].queued = true;
      if (logs)
        nodes[id].laneRate = [...groups.values()].flat().reduce((sum, group) => {
          const edge = group.edges.find((e) => e.to === id && !e.deny);
          return sum + (edge ? laneRate(group, entry, edge.endpointId) : 0);
        }, 0);
    }
    if (entry.props.admission!.holds) working.set(id, works);
    // Retained off-thread memory belongs only to requests admitted by the shared ledger.
    if (entry.wait && entry.props.resources)
      nodes[id].resourcePlan = resourcePlan(
        entry.props,
        nodes[id].offered,
        entry.active,
        capacityMultiplier,
        nodes[id].waits,
        Math.min(nodes[id].offered, nodes[id].capacity),
      );
  }
  // A broker drains no quicker than its managed consumers' shares of what they have in common with others. Rate budgets
  // count for a log, which waits for them (unless they can't cover a request at all: then it's refused, and read past).
  const most: Most = (to, log) => {
    const works = working.get(to) ?? Infinity;
    return log && plan.refusing.get(to)! > 0 ? Math.min(works, nodes[to].capacity) : works;
  };
  for (const [id, entry] of entries) {
    const to = working.size && brokerRole(entry.role) && entry.up ? (compiled.outgoing.get(id) ?? []) : [];
    const consumers = to.filter((edge) => !edge.deny && working.has(edge.to)).map((edge) => nodes[edge.to]);
    if (!consumers.length) continue;
    const node = nodes[id];
    node.capacity = drained(id, node.offered, most);
    node.utilization = ratio(node.offered, node.capacity);
    // The same limit by another sum: a rounding error apart isn't busier.
    for (const { utilization } of consumers)
      if (Math.abs(node.utilization / utilization - 1) < 1e-9) node.utilization = utilization;
  }
  for (const [id, hotKey] of hotKeys) nodes[id].hotKey = hotKey;
  if (hotKeys.size)
    for (const [id, { role, props, active }] of entries) {
      const read = [...groups.values()]
        .flat()
        .filter(({ edges }) => edges.some((edge) => edge.to === id && !edge.deny && connections[edge.id] > 0));
      const hot = read.filter(({ broker }) => broker.props.hotKeyShare);
      if (!hot.length) continue;
      const node = nodes[id];
      const shares = role === "processor" && !props.admission && read.length > 1;
      if (shares) node.sharesThreads = node.utilization * Math.max(1, active / smallest(id));
      if (shares && node.sharesThreads! >= MAY_LAG) node.mayLag = id;
      for (const group of hot) {
        const topic = nodes[group.broker.input.id];
        const { offered } = topic;
        // Of another group they'd be true, and not why the topic falls behind.
        const read = slowest.get(topic.id) === group ? hotRead(group, offered) : undefined;
        const worst = (a: typeof read) => (a ? +a.keyFull || a.gets / a.takes / 1e6 : -1);
        for (const each of [node, topic]) if (worst(read) > worst(each.hotRead)) each.hotRead = read;
        if (!shares) continue;
        const least = resized(group, group.broker.props.partitions, smallest);
        const use = offered / (hotReaders(least, offered).find((reader) => reader.id === id)?.most ?? Infinity);
        node.sharesThreads = Math.max(node.sharesThreads!, use);
        if (use >= MAY_LAG) node.mayLag = topic.mayLag = id;
      }
    }
  // Prefer the service over its broker when their limits tie; it is the actionable diagnosis.
  const ranked = Object.values(nodes)
    .filter((node) => node.offered > 0)
    .sort(byUse);
  const bottleneck = ranked[0];
  let suggestion = bottleneck
    ? `${bottleneck.label}: ${Math.round(bottleneck.utilization * 100)}% utilized`
    : "Add entry traffic to analyze capacity.";
  // One reader may be full before the others, and no count is sure to help.
  const behind =
    bottleneck &&
    Number.isFinite(bottleneck.utilization) &&
    (bottleneck.mayLag ||
      (bottleneck.utilization >= 1 &&
        [...groups.values()]
          .flat()
          .some(
            ({ broker, allocations }) =>
              hotKeys.has(broker.input.id) && (broker.input.id === bottleneck.id || allocations.has(bottleneck.id)),
          )));
  if (behind)
    suggestion = bottleneck.hotRead?.keyFull
      ? `${bottleneck.label}: more partitions or replicas won't be enough: spread the key, or make the reader faster.`
      : `${bottleneck.label}: one reader may be full before the others. Spreading the key, a faster reader, or more partitions with readers for them can help.`;
  else if (bottleneck && bottleneck.idleReplicas) {
    const constraint = [...groups.values()]
      .flat()
      .find(
        (group) =>
          group.broker.props.broker?.partitioned &&
          !group.broker.props.hotKeyShare &&
          group.edges.some((edge) => edge.to === bottleneck.id) &&
          (group.allocations.get(bottleneck.id) ?? 0) < bottleneck.replicas,
      );
    if (constraint) {
      const broker = constraint.broker;
      const desired = [...constraint.allocations.keys()].reduce((sum, id) => sum + entries.get(id)!.replicas, 0);
      suggestion = revisionAtLeast(diagram.planning?.revision, "p2")
        ? `${broker.input.sublabel ?? broker.input.label}: ${englishAssignmentLabel(broker.props.broker)} → ${desired}`
        : `${bottleneck.label}: ${bottleneck.idleReplicas} of ${bottleneck.replicas} replicas idle - add partitions to ${broker.input.sublabel ?? broker.input.label} (${broker.props.partitions} -> ${desired})`;
    }
  } else if (bottleneck && bottleneck.utilization >= 1) {
    if (bottleneck.managed) suggestion = `${bottleneck.label}: Increase allocation or Reduce calls.`;
    else if (!Number.isFinite(bottleneck.utilization))
      suggestion = `${bottleneck.label}: resume the node or add a ready consumer.`;
    else if (bottleneck.role === "processor") {
      const desired = Math.max(bottleneck.replicas + 1, Math.ceil(bottleneck.replicas * bottleneck.utilization));
      suggestion = `${bottleneck.label}: raise replicas from ${bottleneck.replicas} to ${desired}.`;
    } else if (entries.get(bottleneck.id)?.props.device)
      suggestion = `${bottleneck.label}: pick a bigger size, or add units to an active-active cluster.`;
    else if (bottleneck.queryLimit)
      suggestion = `${bottleneck.label}: make its queries shorter, or let it work on more of them at once.`;
    else suggestion = `${bottleneck.label}: reduce latency or increase downstream consumer capacity.`;
  }
  if (!converged) suggestion += " Cycle demand did not converge; inspect feedback routes.";
  const offeredTypes: Record<string, string[]> = Object.create(null);
  for (const [id, types] of rates)
    offeredTypes[id] = [...new Set([...types].filter(([, rate]) => rate > 0).map(([key]) => classOf(key).type))];
  return {
    ...(hasCaches ? { cacheDemand } : {}),
    ...(routes
      ? {
          routeDemand: Object.fromEntries(
            [...demand].map(([id, byRoute]) => [id, Object.fromEntries([...byRoute].map(([r, d]) => [r, { ...d }]))]),
          ),
        }
      : {}),
    nodes,
    bottleneck,
    offeredTypes,
    suggestion,
    converged: converged && waiting.converged,
    iterations,
    connections,
    resolved: Object.fromEntries([...entries].map(([id, entry]) => [id, entry.props])),
  };
}
