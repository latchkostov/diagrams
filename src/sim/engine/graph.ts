import { cacheEnabled, CACHE_LIMITS } from "../../model/caching";
import { routeTableCapable } from "../../model/requestRouting";
import { revisionAtLeast } from "../../model/revisions";
import type { DiagramFile } from "../../model/types";
import { quotaRequirements, reconfigureQuotas, type AdmissionState, type QuotaRequirement } from "../admission";
import { createBreaker } from "../breaker";
import type { CacheRuntime } from "../cache/cacheBridge";
import { callPolicy } from "../callPolicy";
import { resolveProps } from "../defaults";
import { Deque } from "../deque";
import { JOINS } from "../joins";
import { createRetryWindow } from "../retryPolicy";
import { compileFilter, compileMix, compileTable, type CompiledRoute } from "../routeMatching";
import { ShedQueue } from "../shedQueue";
import { callEligible, deadLetterRoutes, type CompiledGroup, type CompiledTopology } from "../topology";
import type { EdgeSimProps, EngineOptions, QueuePriority, SimEventKind } from "../types";
import type { Edge, Group, Message, Node, Work } from "./model";

function emptyRetryCounts(edge: Edge) {
  return {
    ...(edge.fallback ? { fallback: 0 } : {}),
    requests: 0,
    attempts: 0,
    retried: 0,
    succeeded: 0,
    budgetDenied: 0,
    shortCircuited: 0,
    ambiguous: 0,
    backingOff: 0,
  };
}
/**
 * The runtime graph's nodes, edges and groups: built on load, compiled from their settings, and emptied on reset.
 * Runs on load, reset and settings edits, never in a tick. The facade still owns every root and the order of phases;
 * call settings and starting cache rates live here because only this configuration reads them.
 */
export function createGraph(
  nodes: Map<string, Node>,
  edges: Edge[],
  faultEdges: Map<string, Edge>,
  roleOf: NonNullable<EngineOptions["roleOf"]>,
  getPlanning: () => DiagramFile["planning"],
  getRoutes: () => Map<string, CompiledRoute> | undefined,
  admission: () => AdmissionState,
  time: () => number,
  scale: () => number,
  seed: () => number,
  waits: () => boolean,
  retries: () => boolean,
  /** A call here retries, trips a breaker or has a fallback: attempts are classified from now on. */
  classify: () => void,
  loadCacheRuntime: () => CacheRuntime,
  travelByConsumer: (routes: CompiledTopology["edges"]) => Map<string, number>,
  initializeFleet: (node: Node) => void,
  log: (kind: SimEventKind, node: Node, message?: Message, detail?: string) => void,
) {
  let callSettings = new Map<string, EdgeSimProps["caller"]>();
  let cacheRates: ReturnType<CacheRuntime["plan"]> | undefined;

  function compileCaches(only?: string): void {
    const planning = getPlanning();
    for (const edge of edges) if (edge.asideLookup) delete edge.asideLookup;
    for (const edge of edges) {
      const ref = callSettings.get(edge.id)?.onMiss;
      const lookup = ref ? faultEdges.get(ref) : undefined;
      if (
        lookup &&
        // Another part's lookup, or a line that asks nothing, never misses here: the call would be dropped for good.
        lookup.from === edge.from &&
        lookup.sync &&
        !lookup.dlq &&
        !callSettings.get(lookup.id)?.onMiss &&
        revisionAtLeast(planning?.revision, "p3-w3") &&
        cacheEnabled(planning, lookup.to.stencil, lookup.to.role, lookup.to.rawProps.cache)
      ) {
        edge.onMiss = ref!;
        lookup.asideLookup = true;
      } else if (edge.onMiss) delete edge.onMiss;
    }
    const retained = only
      ? [...nodes.values()]
          .filter((n) => n.id !== only)
          .reduce((sum, n) => sum + (n.cache?.rules.reduce((s, r) => s + r.tracked, 0) ?? 0), 0)
      : 0;
    const remaining = { value: CACHE_LIMITS.totalTracked - retained };
    for (const node of nodes.values()) {
      if (only && node.id !== only) continue;
      const caching = cacheEnabled(planning, node.stencil, node.role, node.rawProps.cache);
      const aside = caching && edges.some((e) => e.to === node && e.asideLookup);
      if (caching && (node.outgoing.some((e) => e.sync && !e.dlq) || aside)) {
        const cacheRuntime = loadCacheRuntime();
        if (!only || !node.cache || !cacheRuntime.reconfigure(node.cache, node.rawProps.cache)) {
          const peak = node.cache?.peakHerd;
          node.cache = cacheRuntime.compile(
            node.rawProps.cache,
            node.id,
            seed(),
            scale(),
            remaining,
            cacheRates?.[node.id],
          );
          if (peak) node.cache.peakHerd = peak;
        }
        if (aside) node.cache.aside = true;
        else delete node.cache.aside;
      } else node.cache = undefined;
      if (node.role === "store") node.waits = !!node.cache;
      for (const edge of node.outgoing) initializeCall(edge, !!node.cache);
      if (node.cache)
        node.frees = node.outgoing.filter((e) => callEligible(node.role, e, true)).every((e) => !e.policy?.blocking);
    }
  }

  /** Load and cache activation share the same capabilities, preserving live retry/breaker state. */
  function initializeCall(edge: Edge, cache: boolean): void {
    if (!waits() || !callEligible(edge.from.role, edge, cache)) return;
    edge.from.waits = true;
    if (edge.to.role === "processor") edge.to.callTarget = true;
    const { retry, breaker, fallback } = callSettings.get(edge.id) ?? {};
    if (retries() && (retry || breaker || fallback) && !edge.retry) {
      classify();
      edge.retry = {
        policy: structuredClone(retry ?? { maxAttempts: 1, backoffMs: 0, strategy: "fixed", retryOn: [] }),
        window: createRetryWindow(),
      };
      if (breaker) edge.breaker = { policy: structuredClone(breaker), state: createBreaker() };
      if (fallback) edge.fallback = fallback;
      Object.assign(edge.calls, emptyRetryCounts(edge));
    }
  }

  /** Compiles a node's routing settings (load, or a live patch of trafficMix/routeTable): never per tick or message. */
  function compileNodeRouting(node: Node): void {
    const planning = getPlanning(),
      routes = getRoutes();
    const raw = node.rawProps;
    node.table =
      routes && raw.routeTable !== undefined && routeTableCapable(node.stencil, node.role)
        ? compileTable(raw.routeTable)
        : undefined;
    const quotas = new Map<string, QuotaRequirement[]>();
    if (node.table)
      for (const action of [
        ...node.table.rules.map((r) => r.action),
        ...(node.table.fallback ? [node.table.fallback] : []),
      ])
        if (action.quotas.length)
          quotas.set(action.key, quotaRequirements(node.id, action.key, action.quotas, planning));
    node.quotas = quotas;
    for (const requirements of quotas.values()) reconfigureQuotas(admission(), requirements, time());
    node.mix = node.role === "source" ? compileMix(raw.trafficMix, routes) : undefined;
    node.mixCredit = node.mix ? node.mix.routes.map(() => 0) : [];
    node.mixDeficit = node.mix ? node.mix.routes.map(() => 0) : [];
  }

  /** Fills the emptied node map from the document, or adds what it doesn't have yet. */
  function buildNodes(diagram: Pick<DiagramFile, "nodes">, startingCacheRates?: typeof cacheRates): void {
    const planning = getPlanning();
    // A checkpoint from before an addition keeps the settings there were.
    callSettings = new Map(nodes.size ? callSettings : undefined);
    if (!nodes.size) cacheRates = startingCacheRates;
    for (const input of diagram.nodes) {
      const role = roleOf(input.stencil);
      const rawProps = { ...input.props };
      const status = rawProps.status === "paused" || rawProps.status === "down" ? rawProps.status : "up";
      nodes.set(input.id, {
        id: input.id,
        label: input.label,
        stencil: input.stencil,
        role,
        status,
        baseStatus: status,
        outages: new Set(),
        rawProps,
        props: resolveProps(role, input.label, rawProps, input.stencil, planning),
        replicas: 1,
        activeReplicas: 1,
        outgoing: [],
        groups: [],
        brokerPending: 0,
        pending: resolveProps(role, input.label, rawProps, input.stencil, planning).queue
          ? new ShedQueue<Work>()
          : new Deque<Work>(),
        staged: 0,
        pendingUnits: 0,
        stagedUnits: 0,
        queueUnits: 0,
        incomingUnits: 0,
        working: [],
        workingUnits: 0,
        calls: new Map(),
        activeMs: 0,
        threadTails: new Map(),
        threadWeight: { work: 0, wait: 0 },
        threadCount: { work: 0, wait: 0 },
        admitting: false,
        admissionDirty: false,
        residentWeight: 0,
        residentCount: 0,
        requestWeight: 0,
        requestCount: 0,
        heldCalls: 0,
        offThreadCalls: 0,
        freeFlight: 0,
        heldBrokerCalls: 0,
        waitingOn: new Map(),
        resume: new Deque(),
        resumeUnits: 0,
        takeovers: [],
        frees: false,
        waits: false,
        callTarget: false,
        cpuTail: new Set(),
        sampledExecution: false,
        incoming: 0,
        cursor: 0,
        processed: 0,
        failed: 0,
        deadLettered: 0,
        dropped: 0,
        redelivering: 0,
        outageDropped: 0,
        timeoutLosses: new Map(),
        blocked: 0,
        shedLost: 0,
        shed: 0,
        rejected: 0,
        rejectionReasons: Object.create(null),
        throughput: 0,
        completedThisStep: 0,
        trafficCredit: 0,
        serviceCredit: 0,
        holdUntil: 0,
        mixCredit: [],
        mixDeficit: [],
        streams: new Map(),
        routeRejections: Object.create(null),
        quotas: new Map(),
        targets: new Map(),
      });
    }
  }

  /** A consumer group with nothing waiting. Its lines are made by `arrange`, its readers by `assignReplicas`. */
  const newGroup = ({ name, edges, members }: CompiledGroup, edgeById: ReadonlyMap<string, Edge>): Group => ({
    name,
    edges: edges.map((edge) => edgeById.get(edge.id)!),
    members,
    spare: [],
    limit: 0,
    pending: new Deque(),
    pendingUnits: 0,
    active: 0,
    cursor: 0,
    allocations: new Map(),
    drainOwners: new Map(),
    activeByNode: Object.create(null),
    offThread: 0,
    offByNode: new Map(),
    heldByNode: new Map(),
    staged: new Map(),
    travelTo: travelByConsumer(edges),
  });

  /**
   * Joins the built nodes with their edges and consumer groups, once the request routes are compiled. In a running
   * graph, only those of the components in `added` are new: a group that exists keeps what it holds.
   */
  function connectNodes(diagram: DiagramFile, compiled: CompiledTopology, added?: ReadonlySet<Node>): void {
    const planning = getPlanning(),
      routes = getRoutes();
    const edgeProps = routes || waits() ? new Map(diagram.edges.map((e) => [e.id, e.props])) : undefined;
    const edgeById = new Map(faultEdges);
    const deadLetter = deadLetterRoutes(compiled);
    for (const input of compiled.edges) {
      if (faultEdges.has(input.id)) continue;
      const from = nodes.get(input.from)!,
        to = nodes.get(input.to)!;
      const edge: Edge = {
        ...input,
        priority: edgeProps?.get(input.id)?.priority as QueuePriority,
        from,
        to,
        delivered: 0,
        active: 0,
        networkDelayMs: 0,
        poolUsed: 0,
        poolPending: [],
        poolPendingIndices: new Map(),
        poolLeases: new Map(),
        calls: { inFlight: 0, held: 0, timedOut: 0, failed: 0, late: 0 },
      };
      const props = edgeProps?.get(edge.id);
      if (waits()) {
        edge.policy = callPolicy(from.stencil, props?.caller as EdgeSimProps["caller"]);
        const delay = props?.networkDelayMs;
        edge.networkDelayMs = typeof delay === "number" && Number.isFinite(delay) ? Math.max(0, delay) : 0;
      }
      callSettings.set(edge.id, props?.caller as EdgeSimProps["caller"]);
      initializeCall(edge, cacheEnabled(planning, from.stencil, from.role, from.rawProps.cache));
      if (props && routes) {
        // A caller's address belongs to a Request out of a source or service; on a router's edges it's dormant.
        const caller = from.role === "source" || from.role === "processor" || from.role === "none";
        const route =
          caller && edge.sync && typeof props.requestRouteId === "string"
            ? routes.get(props.requestRouteId)
            : undefined;
        if (route) edge.requestRoute = route;
        const filter = compileFilter(props.requestFilter);
        if (filter) edge.requestFilter = filter;
      }
      edges.push(edge);
      faultEdges.set(edge.id, edge);
      edgeById.set(edge.id, edge);
      // The route the dead-letter check reads as effective (deadLetterRoutes, topology.ts).
      if (deadLetter.get(from.id) === input) from.dlq = edge;
      else if (!edge.dlq) {
        from.outgoing.push(edge);
        from.targets.set(edge.id, edge);
      }
    }
    for (const node of added ?? nodes.values()) {
      node.frees =
        node.waits &&
        node.outgoing.filter((e) => callEligible(node.role, e, !!node.cache)).every((e) => !e.policy?.blocking);
      compileNodeRouting(node);
    }
    for (const [id, groups] of compiled.groups) {
      const node = nodes.get(id)!;
      node.groups = groups.map((group) => {
        const made = newGroup(group, edgeById);
        const was = node.groups.find(({ name }) => name === group.name);
        if (!JOINS || !was) return made;
        const { edges, members, travelTo } = made;
        // Who comes to a group has the next turn, if the others just finished a round.
        if (edges.length > was.edges.length && was.edges.some((edge) => edge.delivered))
          was.cursor ||= was.edges.length;
        return Object.assign(was, { edges, members, travelTo });
      });
    }
  }

  function resetNodes(only: Iterable<Node> = nodes.values()): void {
    for (const node of only) {
      node.latency = undefined;
      node.responseLatency = undefined;
      delete node.keys;
      delete node.lanes;
      node.streams = new Map();
      node.mixCredit.fill(0);
      node.mixDeficit.fill(0);
      node.routeRejections = Object.create(null);
      initializeFleet(node);
      node.pending.clear();
      node.resume.clear();
      node.resumeUnits = 0;
      node.takeovers = [];
      node.staged = 0;
      node.brokerPending = 0;
      node.pendingUnits = node.stagedUnits = node.queueUnits = 0;
      node.working.length = 0;
      node.workingUnits = 0;
      node.calls.clear();
      node.inbox = undefined;
      node.threadTails.clear();
      node.cpuTail.clear();
      node.sampledExecution = false;
      node.threadWeight = { work: 0, wait: 0 };
      node.threadCount = { work: 0, wait: 0 };
      node.residentWeight = 0;
      node.residentCount = 0;
      node.requestWeight = node.requestCount = 0;
      node.activeMs = 0;
      node.admittedAt = node.startedAt = undefined;
      node.heldCalls = 0;
      node.offThreadCalls = 0;
      node.freeFlight = 0;
      node.heldBrokerCalls = 0;
      node.waitingOn.clear();
      node.incoming = node.incomingUnits = 0;
      node.cursor = 0;
      node.processed = 0;
      node.failed = 0;
      node.deadLettered = 0;
      node.dropped = 0;
      node.redelivering = 0;
      node.outageDropped = 0;
      node.timeoutLosses.clear();
      node.blocked = 0;
      if (node.degraded) node.degraded = 0;
      if (node.fallbacks) node.fallbacks = 0;
      node.undecided = undefined;
      node.shedLost = 0;
      node.shed = 0;
      node.rejected = 0;
      node.rejectionReasons = Object.create(null);
      node.holdUntil = 0;
      node.throughput = 0;
      node.completedThisStep = 0;
      node.trafficCredit = 0;
      node.serviceCredit = 0;
      for (const group of node.groups) {
        group.pending = new Deque();
        delete group.keyed;
        group.pendingUnits = 0;
        group.active = 0;
        group.offThread = 0;
        group.offByNode.clear();
        group.cursor = 0;
        group.activeByNode = Object.create(null);
        group.heldByNode = new Map();
        group.staged = new Map();
      }
    }
  }

  function resetEdges(only = edges): void {
    for (const edge of only) {
      edge.calls = {
        inFlight: 0,
        held: 0,
        timedOut: 0,
        failed: 0,
        late: 0,
        ...(edge.retry ? emptyRetryCounts(edge) : {}),
      };
      if (edge.breaker) edge.breaker.state = createBreaker();
      if (edge.retry) {
        edge.retry.window = createRetryWindow();
        edge.retry.stream = undefined;
        if (edge.retry.policy.maxAttempts > 10)
          log("status", edge.from, undefined, "Retries capped at 10 attempts per call");
      }
      edge.poolUsed = 0;
      edge.poolPending = [];
      edge.poolPendingIndices.clear();
      edge.poolLeases.clear();
      edge.delivered = 0;
      edge.active = 0;
    }
  }

  return [
    compileCaches,
    compileNodeRouting,
    buildNodes,
    connectNodes,
    resetNodes,
    resetEdges,
    () => {
      const was = callSettings;
      return () => void (callSettings = was);
    },
  ] as const;
}
