import { createWork } from "./engine/model";
import { cacheEnabled } from "../model/caching";
import { requireCacheRuntime, type CacheRuntime } from "./cache/cacheBridge";
import type { AsideFetch } from "./cache/cacheAside";
import { joinCover, shareCovers } from "./covers";
import { createResources } from "./engine/resources";
import { createBroker } from "./engine/broker";
import { cutOnce, doneBefore, onceMore } from "./once";
import { createExecutionReservations } from "./executionReservations";
import { revisionAtLeast } from "../model/revisions";
import { keepsRefusedDeliveries } from "../model/deliveryPolicy";
import { faultProblem, type DeployFault, type Fault } from "../model/faults";
import { faultTopology, faultActive, faultKey } from "../model/faultRuntime";
import { shiftWorkDeadlines, createCpuPartBudget, ownsCpu, cancelCpu } from "./resourceWork";
import { LifecycleBudgetError, resourceBudgetExceeded, MAX_LIFECYCLE_REPLICAS } from "../model/resourceBudget";
import { validateAllocationActions } from "./allocation";
import { t } from "../i18n/core";
import { createFleet, configureConcurrency, fleetReadout, resourceReadout } from "./autoscaling";
import { controllerSyncMs, replicaRange } from "../model/resourceRuntime";
import { deployable } from "../model/deployable";
import { assertScaling, requireScalingRuntime } from "./scalingBridge";
import type { DiagramFile } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { messageColor } from "./colors";
import { resolveProps, type ResolvedProps } from "./defaults";
import { activeUnits } from "../stencils/netDevices";
import { pushDue, popDue, removeDue } from "./dueHeap";
import { SampledLedger, type Reservation } from "./ledger";
import { raceReply, settleOnce, type Attempt, type LogicalBranch } from "./attempt";
import { ShedQueue } from "./shedQueue";
import { admissionCeiling, admissionRoom, queueGrant, rateRoom, setAside, throttleSplit } from "./admission";
import { Deque } from "./deque";
import { createLineage } from "./lineage";
import { createLatencyBudget, createLatencyRecorder, recordLatency, latencyMetrics } from "./latency";
import { JOINS } from "./joins";
import { LUCK } from "./luck";
import { mulberry32 } from "./rng";
import { forwardingShare, forwardingTargets, outputType, compileTopology, type CompiledTopology } from "./topology";
import { resolveScale, resolveMultiplier, representedOf, unitsOf, roundDots, roundCounts, roundRoute } from "./units";
import {
  attemptAdmission,
  admissionSlots,
  type AdmissionPolicy,
  reconfigureAdmission,
  emptyAdmission,
  releaseAdmission,
  type AdmissionLease,
} from "./admission";
import {
  chooseAction,
  compileRoutes,
  drawStream,
  nextByDeficit,
  pickWeighted,
  streamSeed,
  type CompiledMix,
  type CompiledRoute,
} from "./routeMatching";
import { attemptQuotas, reserveContinuation, admissionLimits, restoreAdmission } from "./admission";
import { QUOTA_UNITS } from "../model/admission";
import { occupancyFraction } from "./ledger";
import { replyCpuMs } from "./callPolicy";
import {
  retryDisposition,
  deliveryLimit,
  backoffDelay,
  classifyOutcome,
  recordRetryWindow,
  retryWindow,
  type RetryDisposition,
  type ClassifiedOutcome,
  type OutcomeKind,
} from "./retryPolicy";
import { retryBudgetPermits } from "./admission";
import { breakerPermits, breakerRecord, breakerView, type BreakerState } from "./breaker";
import { STEP } from "./timing";
import type {
  RouteCounts,
  EngineOptions,
  LuckKind,
  NodeSimProps,
  NodeStatus,
  ParticleKind,
  Particle,
  NodeSimState,
  SimFrame,
  SimEngine,
  SimEvent,
  TraceStep,
} from "./types";
import { createCheckpoints } from "./engine/checkpoint";
import { createAccounting } from "./engine/accounting";
import { createGraph } from "./engine/graph";
import { createFallbacks } from "./engine/fallbacks";
import { createReadouts, queueBacklog, readDeployment, responseLatency } from "./engine/readouts";
import {
  isBroker,
  liveWork,
  nodeWork,
  queuedWork,
  resourceWork,
  type Message,
  type Group,
  type Delivery,
  type Work,
  type RouteDecision,
  type Node,
  type Call,
  type Logical,
  type Edge,
  type Trip,
  type EchoExpiry,
  type Injection,
} from "./engine/model";

/** A refusal by a token bucket ("orders-limit: requests"): a 429, not a 404 or a concurrency cap. */
const quotaReason = (reason: string) => QUOTA_UNITS.some((unit) => reason.endsWith(`: ${unit}`));
/** A headless run created more messages than its shared budget (EngineOptions.messageBudget). */
export class WorkBudgetError extends Error {}

declare const __TEST_ORACLES__: boolean | undefined;
/** Test-only engine options (the verify hooks, sameArrivals) fold out of shipped builds (vite.config.ts). */
const TEST_ORACLES = typeof __TEST_ORACLES__ === "boolean" && __TEST_ORACLES__;

export const SOURCE_RATE_CAP = 10_000;
export const SOURCE_VOLUME_CAP = 200_000;

// Runner seed configuration for reused native engines, without widening the public contract.
const eventObservers = new WeakMap<SimEngine, (event: SimEvent) => void>();
/** Test-only lossless event tap; the shipped UI keeps its bounded ring. */
export function observeEngineEvents(engine: SimEngine, observer: (event: SimEvent) => void): () => void {
  if (!TEST_ORACLES) throw new Error("Event observation is test-only");
  eventObservers.set(engine, observer);
  return () => eventObservers.delete(engine);
}

const seedSetters = new WeakMap<SimEngine, (seed: number) => void>();
export function seedEngine(engine: SimEngine, seed: number): void {
  seedSetters.get(engine)?.(seed);
}
// How many numbers the engine's generator has drawn this run (its state is part of a run digest, src/sim/digest.ts).
const drawCounters = new WeakMap<SimEngine, () => number>();
export function randomDraws(engine: SimEngine): number {
  return drawCounters.get(engine)?.() ?? 0;
}

/** Fixed-step, DOM-free engine. Drawing limits never affect message delivery. */
export function createEngine(opts: EngineOptions = {}): SimEngine {
  let partBudget = createCpuPartBudget();
  let latencyBudget = createLatencyBudget();
  let latencySinceFault: Parameters<SimEngine["setLatencySinceFault"]>[0] = false;
  let sinceFault: import("./types").LatencyMetrics["sinceFault"];
  let seed = opts.seed ?? Math.floor(Math.random() * 4294967296);
  const roleOf = opts.roleOf ?? stencilRole;
  const maxParticles = Number.isFinite(opts.maxParticles) ? Math.max(0, Math.floor(opts.maxParticles!)) : 1500;
  let randomState = mulberry32(seed);
  let randomCalls = 0;
  /** For onHandled: the connections the last message sent on (forward) took. */
  let took: readonly Edge[] = [];
  const random = () => {
    randomCalls++;
    return randomState();
  };
  const nodes = new Map<string, Node>();
  let planning: DiagramFile["planning"];
  let cacheRuntime: CacheRuntime | undefined;
  /** Retries execute in this diagram (p3-w2 and a call with a retry policy). Only then are attempts classified
   * and replies carry w2 codes; elsewhere outcome tracking costs nothing and codes stay as they were. */
  let classifies = false;
  /** Request routing: the document's compiled routes (absent: routing is off and every setting dormant). */
  let routes: Map<string, CompiledRoute> | undefined;
  let routeCounts = new Map<string, RouteCounts>();
  let admission = emptyAdmission();
  let configuration: Record<string, Record<string, unknown>> | undefined;
  const edges: Edge[] = [];
  let faults = new Map<string, Fault>();
  let faultIndex: ReturnType<typeof faultTopology>;
  const faultEdges = new Map<string, Edge>();
  // Thread releases precede local work; a pool wake keeps the established
  // post-reply dispatch phase so a callee cannot start one tick early.
  let earlyPoolWakes: Set<Edge> | undefined;
  /** Admissions must not mutate a working array while its tick pass compacts it. */
  let advancingWork: Node | undefined;
  let releasingEarly = false;
  /** During a tick, the components that wait their turn for a shared limit (takeTurns). */
  let turns: Set<Node> | undefined;
  const ledger = new SampledLedger((reservation) => {
    if (reservation.keys) releaseAdmission(admission, { ...reservation, keys: reservation.keys });
    if (reservation.scope === "thread") {
      const node = nodes.get(reservation.owner)!;
      node.threadWeight[reservation.phase] = --node.threadCount[reservation.phase]
        ? node.threadWeight[reservation.phase] - reservation.weight
        : 0;
      if (node.lanes) laneDone(node, reservation.id);
      if (node.threadTails.delete(reservation.id)) {
        endResources(node, reservation as Reservation<Group>);
        if (reservation.phase === "work" && node.status === "up" && !node.fleet) admitPending(node);
      }
      return;
    }
    if (reservation.scope === "request") {
      const node = nodes.get(reservation.owner)!;
      node.requestWeight = --node.requestCount ? node.requestWeight - reservation.weight : 0;
      return;
    }
    if (reservation.scope !== "pool") return;
    const edge = faultEdges.get(reservation.edge!)!;
    const fraction = occupancyFraction(reservation);
    edge.calls.inFlight = Math.max(0, edge.calls.inFlight - fraction);
    const remaining = edge.poolUsed - reservation.weight;
    edge.poolUsed = remaining > 1e-9 ? remaining : 0;
    if (!edge.policy?.blocking) edge.from.freeFlight = Math.max(0, edge.from.freeFlight - fraction);
    if (edge.from.status !== "down") {
      if (releasingEarly) earlyPoolWakes!.add(edge);
      else dispatchCalls(edge);
    }
  });
  let trips: Trip[] = [];
  let echoExpiries: EchoExpiry[] = [];
  let echoByTime = new Map<number, EchoExpiry>();
  let logical: Logical[] = [];
  let logicalIndices = new Map<number, number>();
  function scheduleLogical(event: Logical): void {
    pushDue(logical, event, logicalIndices);
  }
  let calls = new Map<number, Call>();
  let nextCall = 1;
  let nextAttempt = 1;
  // Diagnostics keep only the current step's completions plus live holds. Ordinary
  // playback has no history map and drained checkpoints retain no attempt history.
  let outcomeChecks = new Map<number, Attempt<Message>>();
  let nextLogical = 1;
  const queuedChecks = TEST_ORACLES ? new WeakMap<ShedQueue<Work>, { revision: number; units: number }>() : undefined;
  let breakerDispatches: import("./resilienceInvariants").ResilienceState["breakerDispatches"][number][] = [];
  let budgetDecisions: import("./resilienceInvariants").ResilienceState["budgetDecisions"][number][] = [];
  // Waiting is fixed for a loaded graph. Props edits and checkpoint restores cannot change
  // its planning revision; load refreshes this before compiling any node/edge.
  let waitsEnabled = false;
  const waits = () => waitsEnabled;
  const retries = () => revisionAtLeast(planning?.revision, "p3-w2");
  let keepsRefused = false;
  /** p4-w6: messages carry a note of who did them (once.ts). */
  let notes = false;
  /** A message's represented size and the dots its counters add (units.ts). */
  const sizeOf = (m?: { represented?: number }) => representedOf(m, scale);
  const dotsOf = (m?: { represented?: number }) => unitsOf(m, scale);
  /** Sums of fractional dots return to exactly zero once their last part leaves. */
  const settled = (n: number) => (Math.abs(n) <= 1e-9 ? 0 : n);
  const callerReservations = (node: Node) => (node.waits || node.callTarget) && node.role === "processor";
  /** Dots in work, a partial dot counting its share (unitsOf). */
  const workingDots = (node: Node) => node.workingUnits + node.heldCalls;
  /** After the working set is rebuilt: its dots again, once per rebuild. */
  const recountWorking = (node: Node) => {
    let dots = 0;
    for (const work of node.working) dots += dotsOf(work.message);
    node.workingUnits = dots;
  };
  /**
   * A partial dot's share is its represented size over the scale, so a scale change recounts every cached dot counter
   * from what it holds (and what each queued work will take back out when it leaves).
   */
  function recountUnits(): void {
    const requeue = (queue: Iterable<Work>) => {
      let dots = 0;
      for (const work of queue) dots += work.queuedUnits = dotsOf(work.message);
      return dots;
    };
    for (const node of nodes.values()) {
      recountWorking(node);
      node.pendingUnits = requeue(node.pending);
      node.resumeUnits = requeue(node.resume);
      node.stagedUnits = node.incomingUnits = node.redelivering = 0;
    }
    for (const { held, echo, edge, message } of trips)
      if (held! <= time && !echo) edge.from.redelivering += dotsOf(message);
    for (const node of nodes.values())
      for (const group of node.groups) {
        let dots = 0;
        for (const message of group.pending) dots += dotsOf(message);
        group.pendingUnits = dots;
        for (const [id, queue] of group.staged) nodes.get(id)!.stagedUnits += requeue(queue);
      }
    onTheWay((node, message) => (node.incomingUnits += dotsOf(message)));
  }
  /** Messages on the way to a node, as arrived will count them off: a trip's, or a logical arrival's (an echo). */
  function onTheWay(visit: (node: Node, message: Message) => void): void {
    for (const trip of trips)
      if (!trip.echo && (trip.kind === "message" || trip.kind === "dlq")) visit(trip.edge.to, trip.message);
    // Only an echo's arrival carries a message (calls and thread graces don't).
    for (const event of logical) if (event.message) visit(event.edge!.to, event.message);
  }
  /** A database with a limit: what it works on is what it has places for, whatever the size of the dots they're in. */
  const limitedStore = (node: Node) => node.role === "store" && usesLedger(node);
  const threadOccupancy = (node: Node) =>
    callerReservations(node) || limitedStore(node)
      ? (node.threadWeight.work + node.threadWeight.wait) / scale
      : workingDots(node);
  function threadPhase(node: Node, reservation: Reservation | undefined, phase: "work" | "wait"): void {
    if (!reservation || reservation.phase === phase) return;
    node.threadWeight[reservation.phase] = --node.threadCount[reservation.phase]
      ? node.threadWeight[reservation.phase] - reservation.weight
      : 0;
    reservation.phase = phase;
    node.threadWeight[phase] += reservation.weight;
    node.threadCount[phase]++;
  }
  const executionOccupancy = (node: Node): number =>
    usesLedger(node)
      ? node.threadWeight.work + node.threadWeight.wait
      : node.fleet && scale === 1 && !node.sampledExecution
        ? node.fleet.active
        : threadOccupancy(node) * scale;
  const memoryRequests = (node: Node) => (callerReservations(node) ? node.requestWeight : residentRequests(node));

  const getTime = () => time;
  const getScale = () => scale;
  const getCapacityMultiplier = () => capacityMultiplier;

  const [
    executionAdmissibleActive,
    usesLedger,
    executionCohort,
    reacquireCapacity,
    startResources,
    attachIdleResources,
    endResources,
    retireThread,
    releaseThread,
    takeoverThread,
    shutdown,
    disableResources,
  ] = createExecutionReservations<Group, Node>(
    ledger,
    () => admission,
    getScale,
    getTime,
    waits,
    callerReservations,
    // A settled wait's lag to its node's next admission phase. Ordinary-clock arrivals admit
    // in the tick's arrival phase, ahead of its node loop, so only a cohort's N/w - 1 inner
    // turnarounds wait for a later phase; its final release settles before the next arrivals.
    (node, reservation) =>
      node.admittedAt !== time || (node.props.admission && incomingAt !== time)
        ? 0
        : node.props.admission && incomingBeforeReleases
          ? STEP * (1 - reservation.weight / reservation.represented)
          : STEP,
    slots,
    resourceWork,
    scheduleThreadGrace,
    () => TEST_ORACLES && opts.ledgerHold === "none",
  );

  /** Each represented request lives in work, a call, or the continuation queue, never in a tail. */
  function residentRequests(node: Node): number {
    return waits() ? node.residentWeight : workingDots(node) * scale;
  }
  /** Terminal request cleanup is independent of any retained thread/lease capacity. */
  function finishResident(node: Node, work: Work): void {
    if (work.residentWeight === undefined) return;
    // Fractional scales can leave subtraction roundoff. The last owner releases
    // the whole aggregate, so a drained node is exactly empty at every scale.
    node.residentWeight = --node.residentCount ? node.residentWeight - work.residentWeight : 0;
    work.residentWeight = undefined;
  }

  let drawn = 0;
  let drawnTrips = new Map<number, Trip>();
  let sourceRate = 0;
  let sourceEmitted = 0;
  let time = 0;
  let incomingAt: number | undefined;
  /** The last arrival phase ran ahead of the tick's node loop (no resource clock); due releases settle before both. */
  let incomingBeforeReleases = false;
  let accumulator = 0;
  let speed = 1;
  let traffic = false;
  let scale = resolveScale(opts.scale);
  /** Same-arrivals oracle (opts.sameArrivals): the scale whose arrival instants this scale-1 run replays. */
  let cohort = 1;
  let cohortDots = new Map<Node, number>();
  let capacityMultiplier = 1;
  let nextMessage = 1;
  let nextParticle = 1;
  let nextInjection = 1;
  let inSystem = 0;
  const events: SimEvent[] = [];
  let eventHead = 0;
  let topology = 0;
  /** What was loaded, and what joined since. */
  let source: DiagramFile;
  let compiled: CompiledTopology = { edges: [], outgoing: new Map(), groups: new Map(), restricted: new Set() };
  const groupsByConsumer = new Map<string, Group[]>();
  const metricGroups = new Map<string, Map<string, Group>>();
  const lineage = createLineage({
    time: getTime,
    find(test) {
      for (const trip of trips)
        if (test(trip.message))
          return {
            message: trip.message,
            node: trip.kind === "reply" || trip.kind === "retry" ? trip.edge.to.id : trip.edge.from.id,
          };
      for (const node of nodes.values()) {
        for (const work of liveWork(node, groupsByConsumer))
          if (test(work.message)) return { message: work.message, node: node.id };
        for (const group of node.groups) {
          const queued = group.pending.find(test);
          if (queued) return { message: queued, node: node.id };
        }
      }
      return undefined;
    },
  });
  // Min-heap contains one entry per spread batch, not one per future message.
  const injections: Injection[] = [];
  const before = (a: Injection, b: Injection) => a.due < b.due || (a.due === b.due && a.order < b.order);

  /** Headless planning's shared message budget: refuses the message before it is allocated. */
  function spend(): void {
    const budget = opts.messageBudget;
    if (budget && --budget.remaining < 0) throw new WorkBudgetError("The run created more messages than its budget");
  }

  function countRoute(route: CompiledRoute): RouteCounts {
    let counts = routeCounts.get(route.id);
    if (!counts) routeCounts.set(route.id, (counts = { sent: 0, rejected: 0, completed: 0 }));
    return counts;
  }

  // Positional wiring lets the minifier rename internal ports and results.
  const [
    log,
    step,
    creditRoute,
    addressed,
    copy,
    fanOut,
    processed,
    gone,
    drop,
    block,
    endCover,
    finishTickMetrics,
    accountingSnapshot,
  ] = createAccounting(
    edges,
    events,
    lineage,
    opts,
    (event) => {
      if (TEST_ORACLES) eventObservers.get(engine)?.(event);
      if (events.length < 200) events.push(event);
      else {
        events[eventHead] = event;
        eventHead = (eventHead + 1) % 200;
      }
    },
    (message) => {
      spend();
      const next = { ...message, id: nextMessage++, attempts: 0 };
      inSystem++;
      return next;
    },
    () => {
      inSystem--;
    },
    countRoute,
    getTime,
    () => latencyBudget,
    dotsOf,
    waits,
  );

  function schedule(item: Injection): void {
    let index = injections.length;
    injections.push(item);
    while (index > 0) {
      const parent = (index - 1) >>> 1;
      if (!before(item, injections[parent])) break;
      injections[index] = injections[parent];
      index = parent;
    }
    injections[index] = item;
  }

  function unschedule(): Injection {
    const first = injections[0];
    const last = injections.pop()!;
    if (injections.length) {
      let index = 0;
      while (index * 2 + 1 < injections.length) {
        let child = index * 2 + 1;
        if (child + 1 < injections.length && before(injections[child + 1], injections[child])) child++;
        if (!before(injections[child], last)) break;
        injections[index] = injections[child];
        index = child;
      }
      injections[index] = last;
    }
    return first;
  }

  /**
   * Every downstream delivery (a forward, a fan-out copy, a change feed, a broker's delivery, a dead letter) goes
   * through here, so a deny rule holds on every path. Replies and retries travel back and aren't deliveries.
   */
  function deliver(
    edge: Edge,
    message: Message,
    kind: "message" | "dlq",
    delivery?: Delivery,
    extra?: Partial<TraceStep>,
  ): void {
    if (waits() && !edge.sync)
      message = { ...message, returnCall: undefined, callDepth: undefined, callAttempt: undefined };
    // Copies of one message get luck of their own. Which of its equal targets a gateway picks changes nothing.
    if (LUCK && opts.luck && edge.from.role !== "gateway") message.lane = opts.luck.lane(message.lane, edge.id);
    if (LUCK && !edge.deny && !cut(edge)) opts.luck?.left(message, edge.id, time);
    // Nor does it make the work another. What is read from a dead-letter queue starts anew.
    if (kind === "dlq") message.once &&= { size: sizeOf(message) };
    else if (edge.from.role !== "gateway") message.once = onceMore(edge.from, message.once, edge.id);
    if (edge.deny) {
      block(message, edge, extra);
      if (waits() && message.returnCall !== undefined)
        scheduleLogical({
          id: nextLogical++,
          end: time,
          edge,
          call: message.returnCall,
          callAttempt: message.callAttempt,
          ok: false,
          // A deny rule never lets this Request reach its callee: terminal, as a missing route is.
          ...(classifies ? { outcome: classifyOutcome("no-route"), code: 404 } : {}),
          represented: message.represented,
        });
    } else if (cut(edge)) cutPush(edge, message);
    else if (waits() && edge.sync && kind === "message" && !delivery) {
      const start = Math.max(time, message.visualAt ?? time);
      const end = start + Math.max(STEP, edge.travelMs);
      const visible = drawn < maxParticles;
      const trip: Trip = { id: nextParticle++, edge, message, kind, start, end, drawn: visible, echo: true };
      if (visible) {
        drawn++;
        drawnTrips.set(trip.id, trip);
      }
      edge.active++;
      edge.to.incoming++;
      edge.to.incomingUnits += dotsOf(message);
      keepEcho(trip);
      scheduleLogical({
        id: nextLogical++,
        end: time + edge.networkDelayMs,
        edge,
        message: { ...rename(message, edge.emits), requested: true, visualAt: end },
      });
      if (message.family.trace)
        step(message, "send", edge.from.id, { edge: edge.id, via: kind, until: time + edge.networkDelayMs, ...extra });
    } else travel(edge, message, kind, delivery, 0, undefined, extra);
  }

  /** A connection takes a message when its type filter does and, if it has one, its request filter matches. */
  function accepts(edge: Edge, message: Message, fanout = false, injected = true): boolean {
    const share = forwardingShare(
      edge.from.role,
      edge,
      message.type,
      !fanout ? "routed" : injected ? "injected" : "output",
      edge.requestFilter,
      message.request,
      !!edge.from.cache,
    );
    if (LUCK && opts.luck && share > 0 && share < 1) {
      const takes = opts.luck.draw(message, edge.id, "share") < share;
      opts.luck.chose(message, edge.id, takes);
      return takes;
    }
    return share >= 1 || (share > 0 && random() < share);
  }

  function rename(message: Message, type: string | undefined): Message {
    return type === undefined || type === message.type ? message : { ...message, type, color: messageColor(type) };
  }

  /** Whether a fault holds the node down over its underlying status: a boundary outage or a node outage. */
  function forcedDown(node: Node): boolean {
    return node.outages.size > 0 || node.nodeOutage === true || !!node.rollout?.gap;
  }

  function changeStatus(node: Node, status: NodeStatus): void {
    if (node.status === status) return;
    if (node.fleet) {
      const f = node.fleet;
      if (node.status === "paused") {
        const duration = time - (f.pausedAt ?? 0);
        for (const c of f.starts) c.at += duration;
        for (const c of f.sampledDrains) c.at += duration;
        for (const busy of f.busy.values()) if (busy.drainAt !== undefined) busy.drainAt += duration;
        for (const work of nodeWork(node, groupsByConsumer)) shiftWorkDeadlines(work, duration);
        f.pausedAt = undefined;
        if (f.keda ?? f.cloud) requireScalingRuntime().shift(f, duration);
        scheduleController(node);
      }
      f.paused = status === "paused";
      if (f.paused) f.pausedAt = time;
    }
    node.status = status;
    if (LUCK) opts.paths?.status(node, time);
    if (status === "down") {
      for (const call of [...node.calls.values()]) settleAttempt(call, "callee-down", true);
      node.inbox = undefined;
      shutdownOwner(node);
    }
    if (status === "up") {
      // No reply may release another call before all expiring replicas have gone.
      const inbox = (node.inbox ??= []);
      if (node.fleet)
        for (const call of node.calls.values()) {
          const at = executionGraceDeadline(node, call.work);
          if (at <= time) settleAttempt(call, ended(node), true);
          else if (Number.isFinite(at)) scheduleLogical({ id: nextLogical++, end: at, call: call.id, grace: at });
        }
      for (const event of inbox) {
        const call = node.calls.get(event.call!);
        if (!call || call.attempt.outcome) continue;
        call.branches.get(event.edge!.id)!.received = undefined;
        applyReply(call, event);
      }
      node.inbox = undefined;
      for (const call of node.calls.values()) settleParts(call, true);
      for (const edge of node.outgoing) if (edge.poolPending.length) dispatchCalls(edge);
    }
    if (status === "up" && usesLedger(node) && !callerReservations(node)) {
      const retained = node.working;
      node.working = [];
      node.workingUnits = 0;
      for (const work of retained) {
        if (reacquireCapacity(node, work)) {
          node.working.push(work);
          node.workingUnits += dotsOf(work.message);
        } else {
          work.slotted = false;
          endResources(node, work);
          requeue(node, work);
        }
      }
    }
    if (status === "up") {
      for (const [id, work] of node.threadTails) scheduleThreadGrace(id, work);
      // Work kept in place through a gap starts again on the version there is now.
      for (const work of node.working) assignVersion(node, work);
    }
    log("status", node, undefined, status);
  }

  /** Which version of the component an attempt gets, and how long that one takes. Never a second time for one attempt. */
  function assignVersion(node: Node, work: Work): void {
    if (node.rollout && !work.version && !work.continuation) requireScalingRuntime().rollout.take(node.rollout, work);
  }

  /** Owner shutdown invalidates every logical reference alongside ledger ownership. */
  function shutdownOwner(node: Node): void {
    shutdown(node, liveWork(node, groupsByConsumer));
    // A continuation that lost request admission must rejoin the admission
    // queue. It cannot block resumed work that still owns request capacity and
    // needs to finish before that capacity can be reacquired.
    const resume = node.resume;
    node.resume = new Deque();
    node.resumeUnits = 0;
    for (const work of resume) {
      if (work.recoveryCapacity) {
        wakeDelivery(work);
        admit(node, work);
      } else resumeLater(node, work);
    }
    for (const edge of node.outgoing) edge.poolLeases.clear();
  }

  /** After each step of a rollout: nothing ready is down, and what went well or was undone is no fault any more. */
  function onRollout(node: Node, holds: boolean): void {
    changeStatus(node, forcedDown(node) ? "down" : node.baseStatus);
    if (!holds) faults.delete(faultKey(node.rollout!.fault));
    for (const line of node.rollout!.said.splice(0)) log("status", node, undefined, line);
  }

  const cut = (edge: Edge): boolean => edge.cut === true;

  function faultProps(node: Node, props: ResolvedProps): ResolvedProps {
    const slow = faults.get(faultKey({ kind: "slow", node: node.id, factor: 1 }));
    if (slow?.kind !== "slow") return props;
    return {
      ...props,
      latencyMs: props.latencyMs * slow.factor,
      ...(props.resources
        ? { resources: { ...props.resources, cpuMsPerMessage: props.resources.cpuMsPerMessage * slow.factor } }
        : {}),
    };
  }

  function cutPush(edge: Edge, message: Message): void {
    if (LUCK) opts.paths?.lost(calls.get(message.returnCall!), edge, message, time);
    if (edge.to.role === "processor") {
      edge.to.failed += dotsOf(message);
      log("fail", edge.to, message, "link cut");
      if (message.family.trace) step(message, "fail", edge.to.id, { edge: edge.id });
    }
    drop(edge.to, message, "link cut", edge);
  }

  function latency(node: Node, message: Message): number {
    if (!node.props.latencyMs) return 0;
    return (
      node.props.latencyMs *
      (1 +
        (node.props.jitter
          ? ((LUCK && opts.luck ? opts.luck.draw(message, node.id, "time") : random()) * 2 - 1) * node.props.jitter
          : 0))
    );
  }

  function slots(node: Node): number {
    if (callerReservations(node) && node.props.admission) {
      return admissionSlots(node.props.admission, node.activeReplicas);
    }
    if (node.props.admission) return node.props.admission.slots ?? node.props.admission.api.maxInFlight ?? Infinity;
    return node.role === "processor" ? node.activeReplicas * node.props.concurrency : node.props.concurrency;
  }

  function startAttempt(node: Node, work: Work): void {
    if (waits()) {
      if (work.residentWeight === undefined) {
        work.residentWeight = sizeOf(work.message);
        node.residentWeight += work.residentWeight;
        node.residentCount++;
      }
      attempt(node, work);
    }
    if (node.status === "down") return;
    assignVersion(node, work);
    // Between two attempts in place it waits first: tick() says when that's over.
    if (LUCK && !work.waitRemaining) opts.paths?.mark(node, work, "work", time);
    work.workSegment = true;
    if (!callerReservations(node)) {
      if (!reacquireCapacity(node, work)) throw new Error("Processor admitted without thread capacity");
      return;
    }
    const retainedThread = ledger.get<Group>(work.thread);
    if (retainedThread) {
      for (const r of [retainedThread, ledger.get(work.requestLease)])
        if (r) {
          // A takeover already carries the preceding thread's unexpired hold.
          // Waiting for the continuation's admission phase is not another work slice.
          if (!work.continuation || r.scope !== "thread")
            r.heldMs += node.activeMs - (r.segmentActive ?? r.startActive);
          r.segmentActive = node.activeMs;
        }
      threadPhase(node, retainedThread, "work");
      attempt(node, work).res = { thread: work.thread, request: work.requestLease };
      return;
    }
    if (!reacquireCapacity(node, work)) throw new Error("Caller admitted without thread capacity");
    attempt(node, work).res = { thread: work.thread, request: work.requestLease };
  }

  /** The source has been consumed by its queue/phase; invalidate any alternate admission path. */
  function scheduleWork(node: Node, work: Work, destination: "working" | "pending" | "takeovers"): void {
    if (work.resumeAtAdmission) node.takeovers = node.takeovers.filter((entry) => entry !== work);
    work.resumeAtAdmission = destination === "takeovers";
    if (destination === "pending") enqueue(node, work);
    else {
      node[destination].push(work);
      if (destination === "working") node.workingUnits += dotsOf(work.message);
    }
  }

  /** A message that was on its way to the node has arrived there. */
  function arrived(node: Node, message: Message): void {
    node.incomingUnits = --node.incoming ? node.incomingUnits - dotsOf(message) : 0;
  }

  const queueEligible = (work: Work) =>
    !work.delivery && !work.continuation && work.workedAt === undefined && !work.recoveryCapacity;

  function enqueue(node: Node, work: Work): void {
    if (LUCK) opts.paths?.mark(node, work, "queue", time);
    work.queueProtected = !queueEligible(work);
    work.queuedAt ??= time;
    if (node.props.queue && queueEligible(work)) {
      work.cohort ??= sizeOf(work.message);
      work.message = { ...work.message, represented: executionCohort(work) };
      node.queueUnits += work.queueSize = executionCohort(work);
    }
    node.pendingUnits += work.queuedUnits = dotsOf(work.message);
    node.pending.push(work);
  }

  function dequeue(node: Node, queue: Deque<Work> | ShedQueue<Work>, back = false): Work {
    const work = (back ? queue.pop() : queue.shift())!;
    if (queue === node.pending && work.queueSize !== undefined) {
      node.queueUnits = settled(node.queueUnits - work.queueSize);
      work.queueSize = undefined;
    }
    if (queue === node.pending) node.pendingUnits = node.pending.length ? node.pendingUnits - work.queuedUnits! : 0;
    else if (queue === node.resume) node.resumeUnits = node.resume.length ? node.resumeUnits - work.queuedUnits! : 0;
    return work;
  }

  /** A continuation queues to resume on its node. */
  function resumeLater(node: Node, work: Work): void {
    node.resumeUnits += work.queuedUnits = dotsOf(work.message);
    node.resume.push(work);
  }

  /** What lands unseen in the step that reaches `at`. */
  function landing(id: number, at: number): EchoExpiry {
    const end = Math.ceil(at / STEP) * STEP;
    let expiry = echoByTime.get(end);
    if (!expiry) {
      expiry = { id, end, counts: new Map() };
      echoByTime.set(end, expiry);
      pushDue(echoExpiries, expiry);
    }
    return expiry;
  }

  /** Invisible decoration owns counts only, never messages or their connected graph. */
  function keepEcho(trip: Trip): void {
    if (trip.drawn) pushDue(trips, trip);
    else {
      const { counts } = landing(trip.id, trip.end);
      counts.set(trip.edge, (counts.get(trip.edge) ?? 0) + 1);
    }
  }

  /** A network device's throughput ceiling in real messages/s: per unit, times the units carrying traffic. */
  function ceiling(node: Node): number {
    const device = node.props.device;
    return device ? device.perUnit * activeUnits(device.ha, node.replicas) : Infinity;
  }

  /** An active-standby pair whose active unit just failed: traffic waits for the standby to take over. */
  function held(node: Node): boolean {
    return node.status === "up" && time < node.holdUntil;
  }

  function setNodePropsBatch(patches: Record<string, NodeSimProps>, multiplier?: number): void {
    assertScaling({ nodes: Object.values(patches).map((props) => ({ props })) });
    const next = resolveMultiplier(multiplier, capacityMultiplier);
    const multiplierChanged = next !== capacityMultiplier;
    if (revisionAtLeast(planning?.revision, "p3-a1"))
      validateAllocationActions(
        nodes.values(),
        Object.entries(patches).map(([node, props]) => ({ node, props })),
        next,
        {
          sequential: false,
          multiplierChanged,
        },
      );
    capacityMultiplier = next;
    const reconcile = new Set<Node>();
    const initialized = new Set<Node>();
    const changed = new Set<string>(),
      limits = new Set<Group>();
    const units = new Map<Node, number>();
    const admissionChanges: { id: string; policy?: AdmissionPolicy }[] = [];
    for (const [id, patch] of Object.entries(patches)) {
      const node = nodes.get(id);
      if (!node) continue;
      if (patch.resumeAutoscaling && node.fleet) {
        node.fleet.override = false;
        scheduleController(node);
        node.fleet.decision = undefined;
        Reflect.deleteProperty(node.rawProps, "resumeAutoscaling");
        configuration = undefined;
      }
      if ("failureRate" in patch) node.scriptedFailure = typeof patch.failureRate === "number" && patch.failureRate > 0;
      if (
        !(node.fleet && patch.replicas !== undefined) &&
        Object.entries(patch).every(
          ([key, value]) => key === "resumeAutoscaling" || Object.is(node.rawProps[key], value),
        )
      )
        continue;
      configuration = undefined;
      if ("replicas" in patch) units.set(node, node.props.replicas);
      if (node.fleet && patch.replicas !== undefined) {
        node.fleet.override = true;
        reconcile.add(node);
        changed.add(id);
      }
      if (node.fleet && patch.resumeAutoscaling) {
        node.fleet.override = false;
        scheduleController(node);
      }
      const previous = node.props;
      const memorySlots = node.fleet
        ? Math.min(slots(node), (node.fleet.ready + node.fleet.draining) * previous.concurrency)
        : 0;
      for (const [key, value] of Object.entries(patch)) {
        if (key === "resumeAutoscaling") continue;
        if (value === undefined) Reflect.deleteProperty(node.rawProps, key);
        else node.rawProps[key] = structuredClone(value);
      }
      const admissionChanged = ["api", "endpoints", "preset", "presetRevision"].some((key) => key in patch);
      node.props = faultProps(
        node,
        resolveProps(
          node.role,
          node.label,
          node.rawProps,
          node.stencil,
          planning,
          admissionChanged ? undefined : previous.admission,
        ),
      );
      if (node.props.queue) classifies = true;
      if ("queue" in patch || (previous.queue && !node.props.queue)) configureShedQueue(node);
      if (node.fleet) {
        if (scale > 1 && node.props.concurrency < previous.concurrency)
          for (const work of [...node.working, ...node.takeovers])
            if (work.cpuParts) work.memorySlots = Math.max(work.memorySlots ?? 0, memorySlots);
        configureConcurrency(node.fleet, node.props.concurrency);
      }
      if ("resources" in patch || "autoscaling" in patch) {
        if (!node.props.resources) {
          disableResources(node, nodeWork(node, groupsByConsumer));
        } else if (!node.fleet || time === 0) {
          initializeFleet(node);
          initialized.add(node);
          const working = [...node.working, ...node.takeovers];
          node.working = [];
          node.workingUnits = 0;
          node.takeovers = [];
          for (const work of working) {
            work.replica = undefined;
            work.cpuParts = undefined;
            if (startResources(node, work)) {
              work.workedAt = time;
              scheduleWork(node, work, work.resumeAtAdmission ? "takeovers" : "working");
            } else {
              work.slotted = false;
              wakeDelivery(work);
              requeue(node, work);
            }
          }
          for (const call of node.calls.values()) if (call.held) attachIdleResources(node, call.work);
          for (const tail of node.threadTails.values()) attachIdleResources(node, tail);
        } else {
          const f = node.fleet,
            a = node.props.autoscaling;
          f.recommendations = [];
          f.changes = [];
          f.decision = undefined;
          f.nextSync = time + (a?.mode === "on" ? controllerSyncMs(a.controller) : 15_000);
          f.keda = undefined;
          f.cloud = undefined;
          resetController(node, f, a?.mode === "on" ? a.controller : undefined);
          reconcile.add(node);
        }
        changed.add(id);
      }
      if (admissionChanged && (previous.admission || node.props.admission))
        admissionChanges.push({ id, policy: node.props.admission });
      // A setup or timeline patch replaces a mix or table whole (never a deep merge of rows or rules).
      if ("trafficMix" in patch || "routeTable" in patch) compileNodeRouting(node);
      if ("cache" in patch) compileCaches(id);
      if (node.role === "source") sourceRate += node.props.ratePerSec - previous.ratePerSec;
      if (
        Math.max(1, Math.round(node.props.replicas * capacityMultiplier)) !== node.replicas ||
        (isBroker(node) && node.props.partitions !== previous.partitions)
      )
        changed.add(id);
      // Queries that run when a database gets a limit keep running, and count. Those of one that's down have ended.
      if (node.role === "store" && previous.concurrency === Infinity && node.status !== "down")
        for (const work of node.working) reacquireCapacity(node, work, Infinity);
      if (node.props.concurrency !== previous.concurrency || node.props.latencyMs !== previous.latencyMs)
        for (const group of groupsByConsumer.get(id) ?? []) limits.add(group);
    }
    if (admissionChanges.length) reconfigureAdmission(admission, admissionChanges, planning, time);
    for (const node of nodes.values()) {
      if (node.fleet && node.props.resources && (multiplierChanged || reconcile.has(node))) {
        const f = node.fleet,
          a = node.props.autoscaling;
        const c = a?.mode === "on" && !f.override ? a.controller : undefined;
        const range = c ? replicaRange(c, next) : undefined;
        const desired = range
          ? time === 0
            ? range.initial
            : Math.max(range.min, Math.min(range.max, f.desired))
          : Math.max(1, Math.round(node.props.replicas * next));
        if (!initialized.has(node)) {
          if (time === 0) {
            node.fleet = createFleet(desired, {
              concurrency: node.props.concurrency,
              syncMs: c ? controllerSyncMs(c) : undefined,
              partBudget,
            });
            node.fleet.override = f.override;
            resetController(node, node.fleet, c);
          } else reconcileResources(node, desired);
        }
        if (patches[node.id]?.replicas !== undefined && node.fleet.override)
          node.fleet.decision = {
            at: time,
            source: "pods",
            raw: patches[node.id].replicas!,
            desired: node.fleet.desired,
            reason: "override",
            nextAt: time,
          };
        changed.add(node.id);
      }
      if (multiplierChanged && Math.max(1, Math.round(node.props.replicas * next)) !== node.replicas)
        changed.add(node.id);
    }
    if (changed.size) assignReplicas(changed);
    for (const group of limits) {
      refreshGroupLimit(group);
      drainStaged(group);
    }
    for (const id of Object.keys(patches)) if (nodes.has(id)) arrange(nodes.get(id)!);
    // A unit of an active-standby pair failed: its own unit count went down (a capacity multiplier never changes
    // it), at least one is left, and the run is under way (a unit missing at time zero is the starting state).
    for (const [node, before] of units)
      if (
        node.props.device?.ha === "active-standby" &&
        node.props.replicas < before &&
        node.status === "up" &&
        time > 0
      ) {
        node.holdUntil = time + node.props.device.failoverMs;
        log("status", node, undefined, `failing over to the standby (${node.props.replicas} of ${before} units left)`);
      }
  }

  /** A delayed redelivery waits at its broker from when its dot lands until it may be delivered again. */
  function landed({ edge, message }: Trip, sign: 1 | -1): void {
    edge.from.redelivering = settled(edge.from.redelivering + sign * dotsOf(message));
    if (sign > 0) edge.active--;
  }

  function travel(
    edge: Edge,
    message: Message,
    kind: ParticleKind,
    delivery?: Delivery,
    delay = 0,
    code?: number,
    extra?: Partial<TraceStep>,
  ): void {
    if (kind === "message" || kind === "dlq") message = rename(message, edge.emits);
    const travelMs = Math.max(STEP, edge.travelMs);
    // Replies are decorative and must never mutate the still-live branch's timings.
    if (kind !== "reply") {
      message.travelMs += Math.ceil(travelMs / STEP) * STEP;
      if (edge.sync) message.requested = true;
    }
    const visible = drawn < maxParticles;
    if (visible) drawn++;
    edge.active++;
    if (kind === "message" || kind === "dlq") {
      edge.to.incoming++;
      edge.to.incomingUnits += dotsOf(message);
    }
    const end = time + travelMs + delay;
    // Where its last dot lands, when the drawing runs behind.
    const start = Math.max(time, message.visualAt ?? time);
    const trip: Trip = { id: nextParticle++, edge, message, kind, delivery, start: time, end, drawn: visible };
    if (code) trip.code = code;
    // A delayed redelivery is back at its broker after the travel time and waits there: its dot lands, the trip goes on.
    if (delay || (waits() && start > time)) {
      const back = start + travelMs;
      const waiting = back < end;
      trip.drawn = false;
      if (waiting) trip.held = back;
      else edge.active++;
      const id = nextParticle++;
      // Nobody sees it land, so its trip is enough: no second one for each of thousands that wait.
      if (waiting && !visible) (landing(id, back).held ??= []).push(trip);
      else {
        const echo: Trip = { ...trip, id, start, end: back, drawn: visible, echo: true };
        keepEcho(echo);
        if (visible) drawnTrips.set(id, echo);
      }
    }
    pushDue(trips, trip);
    if (trip.drawn) drawnTrips.set(trip.id, trip);
    if (waits() && kind !== "reply") message.visualAt = start + travelMs;
    if (message.family.trace) {
      const back = kind === "reply" || kind === "retry";
      step(message, "send", back ? edge.to.id : edge.from.id, {
        edge: edge.id,
        via: kind,
        until: time + travelMs,
        ...(delay ? { waitMs: delay } : {}),
        ...extra,
      });
    }
  }

  function acknowledge(node: Node, work: Work): void {
    finishResident(node, work);
    endAdmission(work);
    if (work.delivery) settleDelivery(work.delivery);
    release(work);
  }

  function endThreadAdmission(work: Pick<Work, "threadLease">): void {
    releaseAdmission(admission, work.threadLease);
    work.threadLease = undefined;
  }

  function endAdmission(work: Work): void {
    retireRequest(work);
    endThreadAdmission(work);
    releaseAdmission(admission, work.lease);
    work.lease = undefined;
  }

  /**
   * Whether a failed delivery can retry in place: it already has one of the node's slots, or one is free now (its
   * group's too). Prefetched deliveries arriving at a down consumer can't all keep one: the rest go back to the broker.
   */
  function canRetain(node: Node, work: Work): boolean {
    if (work.cpuParts?.some((p) => p.drainAt !== undefined)) return false;
    if (node.fleet && work.replica !== undefined && node.fleet.busy.get(work.replica)?.drainAt !== undefined)
      return false;
    if (work.slotted && (!node.fleet || work.replica !== undefined || work.cpuParts?.length)) return true;
    if ((callerReservations(node) || limitedStore(node)) && threadOccupancy(node) >= slots(node) / scale) return false;
    if (
      node.fleet
        ? (scale === 1 ? node.fleet.active : threadOccupancy(node) * scale) >= slots(node)
        : threadOccupancy(node) >= slots(node)
    )
      return false;
    return !work.delivery || !!work.held || hold(work.delivery.group, node, work);
  }

  /** What ended an attempt that was cut short rather than failing on its own: its node's outage, or termination. */
  function ended(node: Node): OutcomeKind {
    return node.status === "down" ? "callee-down" : "error";
  }

  /**
   * Replies upstream. The reply's classification is the terminal cause of the attempt that just settled
   * (`kind` only where no attempt is decided: a non-processor outage, a router's deny), never a cached call state.
   * `legacyCode` is the reply code where retries don't execute, exactly as it always was.
   */
  function answer(work: Work, ok: boolean, kind?: OutcomeKind, legacyCode = ok ? undefined : work.failureCode): void {
    let outcome: ClassifiedOutcome | undefined;
    let code = legacyCode;
    if (classifies) {
      let cause = kind ?? work.attempt?.outcome?.cause;
      if (cause === undefined || (cause === "success") !== ok) {
        if (TEST_ORACLES && opts.verifyResilience)
          throw new Error(`Reply @${time}: ok=${ok} but its attempt is ${cause}`);
        cause = ok ? "success" : "error";
      }
      // A child's own deadline is an upstream 504 at its caller, rather than that caller's own timeout.
      outcome = classifyOutcome(cause === "deadline" ? "upstream-timeout" : cause);
      code = outcome.code;
    }
    if (waits() && work.via?.sync && work.message.returnCall !== undefined) {
      const edge = work.via;
      const start = Math.max(time, work.message.visualAt ?? time);
      if (LUCK) opts.paths?.answered(work, calls.get(work.message.returnCall), cut(edge), time);
      if (!cut(edge)) {
        const response: Logical = {
          id: nextLogical++,
          end: time + edge.networkDelayMs,
          edge,
          call: work.message.returnCall,
          callAttempt: work.message.callAttempt,
          backoffMs: work.message.backoffMs,
          ok,
          code,
          outcome,
          timeoutOrigin: work.timeoutOrigin,
          visualAt: start + Math.max(STEP, edge.travelMs),
          represented: work.message.represented,
        };
        if (work.cache?.aside) response.cacheReply = { cache: work.cacheOwner!, lookup: work.cache };
        if (ok && work.attempt?.degraded) response.degraded = work.attempt.degraded;
        scheduleLogical(response);
      }
      const visible = drawn < maxParticles;
      const trip: Trip = {
        id: nextParticle++,
        edge,
        message: work.message,
        kind: "reply",
        start,
        end: start + Math.max(STEP, edge.travelMs),
        drawn: visible,
        echo: true,
        code,
      };
      edge.active++;
      if (visible) {
        drawn++;
        drawnTrips.set(trip.id, trip);
      }
      keepEcho(trip);
      if (work.message.family.trace)
        step(work.message, "send", edge.to.id, { edge: edge.id, via: "reply", until: time + edge.networkDelayMs });
      return;
    }
    reply(work, code);
  }

  function attempt(node: Node, work: Work): Attempt<Message> {
    return (work.attempt ??= {
      id: nextAttempt++,
      node: node.id,
      message: work.message,
      admittedAt: time,
      committed: false,
      res: { thread: work.thread, request: work.requestLease },
    });
  }

  /**
   * Writes an attempt's terminal result once: success, or the cause that ended it. Where retries execute the
   * classified cause is part of that write-once record, with its code; elsewhere the record keeps `legacyCode`.
   */
  function decide(a: Attempt<Message>, cause: OutcomeKind, legacyCode?: number, at = time): void {
    settleOnce(
      a,
      cause === "success",
      classifies ? classifyOutcome(cause).code : legacyCode,
      at,
      classifies ? cause : undefined,
    );
    if (TEST_ORACLES && opts.verifyOutcomes) outcomeChecks.set(a.id, a);
  }

  /** All terminal paths use the same write-once commitment, preserving their own effects. */
  function commitAttempt(a: Attempt<Message>, cause: OutcomeKind, legacyCode?: number): boolean {
    decide(a, cause, legacyCode);
    if (a.committed) return false;
    a.committed = true;
    return true;
  }

  function scheduleThreadGrace(id: number, work: Reservation<Group>): void {
    const at = executionGraceDeadline(nodes.get(work.owner)!, work);
    if (Number.isFinite(at)) scheduleLogical({ id: nextLogical++, end: at, thread: id });
  }

  /** The first wave finishes logically; remaining cohort CPU keeps running independently. */
  function finishThreadWork(node: Node, work: Work): void {
    const r = ledger.get<Group>(work.thread);
    if (!r || !work.workSegment) return;
    const elapsed = node.activeMs - (r.segmentActive ?? r.startActive);
    const localHold = elapsed;
    if (ownsCpu(work) && (work.cpuRemaining ?? 0) > 1e-8 && (work.logicalCpuRemaining ?? Infinity) <= 1e-8)
      node.cpuTail.add(work);
    r.heldMs += Math.max(0, localHold);
    r.segmentActive = node.activeMs;
    work.workSegment = false;
  }

  function retireRequest(work: Work, immediate = false): void {
    const r = ledger.get<Group>(work.requestLease);
    if (!r) return;
    work.requestLease = undefined;
    const node = nodes.get(r.owner)!;
    if (immediate || node.status === "down" || (TEST_ORACLES && opts.ledgerHold === "none")) ledger.release(r);
    else ledger.retire(r, node.activeMs - (r.segmentActive ?? r.startActive), node.activeMs);
  }

  /** Choose each branch once, then join Requests before publishing Messages or replying upstream. */
  function beginCall(node: Node, work: Work, ok = true): boolean {
    if (!node.waits) return false;
    const message = work.cacheFlight?.origins
      ? work.message
      : rename(work.message, outputType(node.role, node.props.emits, work.message.type));
    const outgoing = !ok
      ? []
      : (work.cacheFlight?.origins ?? (work.route ? [work.route.edge] : outputRoutes(node, message)));
    work.outputMessage = message;
    const joinCacheLease =
      work.cache?.outcome === "coalesced" &&
      work.cacheOwner?.leases?.has(cacheRuntime!.flightKey(work.cache.rule!.id, work.cache.item));
    const requests: Edge[] = [],
      outputs: Edge[] = [];
    let deferred: Call["deferred"];
    let blockingRemaining = 0,
      replyMs = 0,
      replies = 0;
    for (const edge of outgoing) {
      if (!edge.sync) {
        outputs.push(edge);
        continue;
      }
      // A shared fill answers the cache request without dispatching any of its origins.
      if (joinCacheLease && requests.length) continue;
      const lookup = !work.cacheFlight && edge.onMiss;
      if (lookup && !outgoing.some((e) => e.id === lookup)) continue;
      if (lookup && !joinCacheLease) {
        const origins = (deferred ??= new Map()).get(lookup);
        if (origins) origins.push(edge);
        else deferred.set(lookup, [edge]);
      } else requests.push(edge);
      if (edge.policy?.blocking) blockingRemaining++;
      else replies++;
      replyMs += edge.policy?.replyMs ?? 0;
    }
    work.outputs = outputs;
    if (!requests.length) return false;
    // Capture only admission's fractional carry before local work advances segmentActive.
    const admissibleActive = executionAdmissibleActive(node, work);
    finishThreadWork(node, work);
    const nonblocking = blockingRemaining === 0;
    if (nonblocking) retireThread(node, work);
    const depth = (message.callDepth ?? 0) + 1;
    if (depth > 16 || calls.size >= 100_000) {
      log("status", node, message, depth > 16 ? "call depth limit" : "open call limit reached");
      settleWork(node, work, "call-limit");
      return true;
    }
    if (work.cacheOwner && work.cache) {
      work.cache.origin = requests[0].id;
      const herd = !joinCacheLease && cacheRuntime!.start(work.cacheOwner, work.cache, work.cache.size, time);
      if (herd) log("status", node, undefined, "cache herd", { ...cacheTrace(node, work), fetches: herd });
    }
    const branches = new Map<string, LogicalBranch>(),
      outstanding = new Set<string>();
    for (const edge of requests) {
      branches.set(edge.id, queuedBranch(edge));
      outstanding.add(edge.id);
    }
    const call: Call = {
      attempt: attempt(node, work),
      id: nextCall++,
      startedAt: time,
      node,
      work,
      outstanding,
      branches,
      blockingRemaining,
      held: node.role === "processor" && !nonblocking,
      replyMs,
      replies,
      depth,
      deferred,
      aside: undefined,
    };
    call.attempt.call = {
      startedAt: call.startedAt,
      blockingRemaining: call.blockingRemaining,
      depth,
      branches: call.branches,
    };
    calls.set(call.id, call);
    if (LUCK) opts.paths?.called(node, call, time);
    if (
      work.cacheFlight &&
      work.cache &&
      work.cacheOwner?.aside &&
      work.cache.item >= 0 &&
      work.cache.rule?.policy.coalesce
    ) {
      const cache = work.cacheOwner!;
      const covers = shareCovers(requests, readerCover(work, requests));
      (cache.leases ??= new Map()).set(work.cacheFlight.key, { owner: call, waiting: 0, waiters: new Map(), covers });
      const { key } = work.cacheFlight;
      const fetch: AsideFetch = {
        cache,
        lookup: work.cache,
        size: work.cache.size,
        key,
        covers,
        edges: requests,
        pending: requests.length,
      };
      call.aside = new Map(requests.map((edge) => [edge.id, fetch]));
    }
    node.calls.set(call.id, call);
    work.waitingCall = call.id;
    if (call.held) {
      node.heldCalls++;
      if (work.delivery) {
        node.heldBrokerCalls++;
        call.brokerHeld = true;
      }
      work.slotted = true;
    } else {
      node.offThreadCalls++;
      work.slotted = false;
      endResources(node, work);
      endThreadAdmission(work);
      release(work);
      suspendDelivery(work);
    }
    if (call.held) threadPhase(node, ledger.get<Group>(work.thread), "wait");
    for (const edge of requests)
      if (joinCacheLease) {
        cacheRuntime!.prepareAside(
          call,
          requests,
          { cache: work.cacheOwner!, lookup: { ...work.cache!, outcome: "miss" } },
          time,
          cacheRuntime!,
          readerCover(work, requests),
        );
        leasedBranch(call, edge);
      } else startCallBranch(call, edge, message, admissibleActive);
    return true;
  }

  /** Readers wait on the same fetch, each under its own deadline. */
  function leasedBranch(call: Call, edge: Edge): void {
    scheduleDeadline(call, edge, call.work.message);
    const fetch = LUCK && opts.paths && call.aside?.get(edge.id);
    if (fetch) opts.paths!.leases(call, edge, fetch.cache.leases?.get(fetch.key!)?.owner, time);
  }

  function startCallBranch(call: Call, edge: Edge, message: Message, admissibleActive: number): void {
    const { node, work, depth } = call;
    if (LUCK) opts.paths?.branch(call, edge, "connection", time);
    const logicalBranch = call.branches.get(edge.id)!;
    logicalBranch.expiresAt = time + (edge.policy?.deadlineMs ?? Infinity);
    const retry = logicalBranch.state === "backoff";
    if (retry) {
      cancelRetry(call, edge);
      logicalBranch.attempt!++;
      logicalBranch.state = "queued";
    } else {
      if (edge.retry) logicalBranch.countedAt = time;
      holdCallEdge(call, edge, message);
    }
    if (retry || edge.breaker) logicalBranch.attemptStartedAt = time;
    const request = copy(node, message);
    if (logicalBranch.represented !== undefined) request.represented = logicalBranch.represented;
    const branch = {
      ...addressed(request, edge.requestRoute ?? message.request),
      // A held caller thread was granted within its incoming width, so it narrows it.
      width: ledger.get(work.thread)?.weight ?? message.width,
      returnCall: call.id,
      callDepth: depth,
      cover: call.aside?.get(edge.id)?.covers?.get(edge.id) ?? coverOf(work, !!edge.fallback),
      ...(edge.retry ? { callAttempt: logicalBranch.attempt } : {}),
    };
    if (retry) {
      // A narrowed branch retries its admitted requests but completes its caller's whole route.
      if (logicalBranch.represented !== undefined) creditRoute(branch, work.message);
    } else if (edge.retry) {
      retryCount(edge, "requests", branch);
      retryCount(edge, "attempts", branch);
    }
    if (!permitBreaker(call, edge, branch)) return;
    pushDue(
      edge.poolPending,
      {
        id: call.id,
        end: call.id,
        call,
        message: branch,
        admissibleActive,
      },
      edge.poolPendingIndices,
    );
    scheduleDeadline(call, edge, branch);
    dispatchCalls(edge);
  }

  function holdCallEdge(call: Call, edge: Edge, message = call.work.message): void {
    if (!call.held || !edge.policy?.blocking) return;
    const { node, work } = call;
    const held = { dots: dotsOf(message), weight: ledger.get<Group>(work.thread)?.weight ?? sizeOf(message) };
    call.branches.get(edge.id)!.held = held;
    edge.calls.held += held.dots;
    node.waitingOn.set(edge.id, (node.waitingOn.get(edge.id) ?? 0) + held.weight);
  }

  function queuedBranch(edge: Edge): LogicalBranch {
    const branch: LogicalBranch = { state: "queued", expiresAt: time + (edge.policy?.deadlineMs ?? Infinity) };
    if (edge.retry) branch.attempt = 1;
    return branch;
  }

  function skipAside(call: Call, edge: Edge): void {
    if (LUCK) opts.paths?.settled(call, edge, time);
    call.outstanding.delete(edge.id);
    const branch = call.branches.get(edge.id);
    if (branch) branch.state = "replied";
    if (edge.policy?.blocking) call.blockingRemaining--;
    else {
      call.replies!--;
      call.replyMs! -= edge.policy?.replyMs ?? 0;
    }
    call.attempt.call!.blockingRemaining = call.blockingRemaining;
  }

  /** `degraded` is the reply's share answered by a fallback further down. A fallback's answer is never stored. */
  function settleAside(call: Call, edge: Edge, ok: boolean, cause: OutcomeKind, degraded = 0): void {
    const fetch = call.aside?.get(edge.id);
    if (!cacheRuntime || !fetch) return;
    if (degraded) fetch.degraded = Math.max(fetch.degraded ?? 0, degraded);
    const real = ok && degraded < 1 && !fetch.causes?.has(edge.id);
    const waiters = cacheRuntime.finishAside(call, edge, real, time, cacheRuntime);
    // Every reader is known now: what dropped below the shared fetch is theirs to answer for.
    if (!fetch.pending) {
      const flight = call.work.cacheFlight;
      fetch.covers?.forEach((cover) => {
        // A failed refresh that nobody waited for was no reader itself.
        if (flight && !flight.waiters.length && fetch.failed) cover.up.shift();
        endCover(cover, false);
      });
    }
    for (const [reader, waiter] of waiters) {
      if (waiter.attempt.outcome || waiter.node.status === "down") continue;
      const origins = reader.edges;
      const shared: NonNullable<Logical["shared"]> = [];
      for (const origin of origins) {
        // An earlier deadline may already have taken this branch out of a multi-origin wait.
        // A deadline due now beats the fill even if the owner's event came off the heap first.
        const branch = waiter.branches.get(origin.id)!;
        if (!waiter.aside!.has(origin.id) || branch.expiresAt <= time) continue;
        cancelDeadline(waiter, origin);
        cacheRuntime.finishAside(waiter, origin, real, time, cacheRuntime);
        // The fetching caller's fallback answered only that caller: each reader answers from its own, or fails.
        const failed = ok
          ? waiter.node === call.node
            ? fetch.causes?.get(origin.id)
            : fetch.causes?.values().next().value
          : cause;
        if (LUCK && !failed) opts.paths?.settled(waiter, origin, time);
        shared.push([origin, failed]);
      }
      if (shared.length)
        receive(waiter, {
          // A lease notifies its reader directly, outside the scheduled event heap.
          id: 0,
          end: time,
          call: waiter.id,
          edge: shared[0][0],
          shared,
          degraded: fetch.degraded,
          code: call.work.failureCode,
          timeoutOrigin: call.work.timeoutOrigin,
        });
    }
  }

  /** A single fill can answer several origin branches of the same reader. */
  function sharedReply(waiter: Call, event: Logical): void {
    let failure: OutcomeKind | undefined;
    for (const [origin, failed] of event.shared!) {
      if (failed && startFallback(waiter, origin, failed)) {
        if (LUCK) opts.paths?.branch(waiter, origin, "fallback", time);
        continue;
      }
      failure ??= failed;
      skipAside(waiter, origin);
    }
    if (event.degraded) waiter.attempt.degraded = Math.max(waiter.attempt.degraded ?? 0, event.degraded);
    waiter.work.failureCode = event.code;
    waiter.work.timeoutOrigin = event.timeoutOrigin;
    if (failure || !waiter.outstanding.size) settleAttempt(waiter, failure ?? "success");
    else detachCallThread(waiter);
  }

  /** Reuse the caller's selected branches: lookup renames, addresses and later edits cannot reselect them. */
  function continueAside(call: Call, matching: Edge[], event: Logical): void {
    call.deferred!.delete(event.edge!.id);
    if (!call.deferred!.size) call.deferred = undefined;
    // A lookup answered by its fallback has its value, as a hit does.
    const hit =
      !!event.fallback || event.cacheReply?.lookup.outcome === "hit" || event.cacheReply?.lookup.outcome === "stale";
    if (!hit)
      for (const origin of matching) {
        call.branches.set(origin.id, queuedBranch(origin));
        call.outstanding.add(origin.id);
      }
    const action = event.cacheReply
      ? cacheRuntime!.prepareAside(
          call,
          matching,
          event.cacheReply,
          time,
          cacheRuntime!,
          readerCover(call.work, matching),
        )
      : event.fallback
        ? "skip"
        : "send";
    for (const origin of matching) {
      if (action === "skip") skipAside(call, origin);
      else if (action === "send") startCallBranch(call, origin, call.work.outputMessage!, call.node.activeMs);
      else leasedBranch(call, origin);
    }
  }

  function logBreaker(edge: Edge, previous: BreakerState["state"]): void {
    if (edge.breaker!.state.state !== previous) {
      const view = breakerView(edge.breaker!.state, edge.breaker!.policy, time);
      log(
        "status",
        edge.from,
        undefined,
        `${edge.from.label} → ${edge.to.label} breaker ${edge.breaker!.state.state === "open" ? "opened" : edge.breaker!.state.state === "half-open" ? "testing" : "closed"}${view.state === "open" ? (view.calls ? ` (${Math.round(view.failurePercent)}% failing over ${(edge.breaker!.policy.windowMs ?? 10000) / 1000} s)` : " (probes inconclusive)") : ""}`,
      );
    }
  }

  function finishBreaker(call: Call, edge: Edge, cause: OutcomeKind): void {
    const branch = call.branches.get(edge.id)!;
    if (!edge.breaker || !branch.breakerPermit) return;
    const previous = edge.breaker.state.state;
    breakerRecord(
      edge.breaker.state,
      edge.breaker.policy,
      time,
      cause,
      time - branch.attemptStartedAt!,
      branch.breakerPermit,
    );
    branch.breakerPermit = undefined;
    logBreaker(edge, previous);
  }

  /** Reclassify a logical attempt (or its refused part) as a local short circuit. */
  function shortCircuited(edge: Edge, branch: LogicalBranch, message: Message): void {
    edge.calls.shortCircuited! += dotsOf(message);
    edge.calls.attempts! -= dotsOf(message);
    const bucket = edge.retry!.window.buckets[Math.floor(branch.countedAt! / 1000) % 10];
    if (bucket?.second === Math.floor(branch.countedAt! / 1000)) bucket.attempts -= sizeOf(message);
  }

  /**
   * A half-open breaker's throttle split: the branch keeps only the admitted test calls, and the rest of its
   * cohort fails fast at this instant, as scale 1 short-circuits the rest of a burst. The probe reaches the
   * callee and the breaker at its real size at any scale. The caller's dot still takes one outcome, the probe's.
   */
  function narrowProbe(call: Call, edge: Edge, message: Message, admitted: number): void {
    const branch = call.branches.get(edge.id)!;
    // The refused part ends off the request route; the admitted part completes it once for the whole cohort.
    creditRoute(message, message);
    const refused: Message = {
      ...copy(edge.from, message),
      attempts: message.attempts,
      represented: sizeOf(message) - admitted,
      request: undefined,
      routeCohort: undefined,
    };
    message.represented = branch.represented = admitted;
    // A waiter for a pool connection that outlived the open interval (dispatch skipped while its caller was
    // down) scheduled its deadline at the whole cohort's size.
    const deadline = branch.deadlineEvent === undefined ? undefined : logicalIndices.get(branch.deadlineEvent);
    if (deadline !== undefined) logical[deadline].represented = admitted;
    shortCircuited(edge, branch, refused);
    // A whole short circuit counts here when its logical failure drains; this part never settles the call.
    edge.calls.failed += dotsOf(refused);
    refusedPart(call, edge, refused, "breaker-open");
    gone(edge.from, refused, "end", "breaker open");
  }

  /** The real requests a call's branch carries: its caller's cohort, unless a half-open breaker narrowed it. */
  function branchSized(call: Call, edge: Edge): { represented?: number } {
    const represented = call.branches.get(edge.id)?.represented;
    return represented === undefined ? call.work.message : { represented };
  }

  function permitBreaker(call: Call, edge: Edge, message: Message): boolean {
    if (!edge.breaker) return true;
    const branch = call.branches.get(edge.id)!;
    const { state, policy } = edge.breaker;
    if (branch.breakerPermit?.generation === state.generation && state.state !== "open") return true;
    const previous = state.state;
    const size = sizeOf(message);
    branch.breakerPermit = breakerPermits(state, policy, time, size);
    branch.attemptStartedAt ??= time;
    logBreaker(edge, previous);
    if (branch.breakerPermit) {
      if (size - branch.breakerPermit.units > 1e-9) narrowProbe(call, edge, message, branch.breakerPermit.units);
      return true;
    }
    shortCircuited(edge, branch, message);
    if (edge.poolPendingIndices.has(call.id)) cancelPending(edge, call.id);
    else gone(edge.from, message, "end", "breaker open");
    scheduleLogical({
      id: nextLogical++,
      end: time,
      edge,
      call: call.id,
      ok: false,
      outcome: classifyOutcome("breaker-open"),
      code: 503,
      represented: message.represented,
      callAttempt: branch.attempt,
    });
    return false;
  }

  function dispatchCalls(edge: Edge): void {
    if (edge.from.status !== "up" || earlyPoolWakes?.has(edge)) return;
    while (edge.poolPending.length) {
      const next = edge.poolPending[0];
      if (
        !calls.has(next.call.id) ||
        next.call.attempt.outcome ||
        raceReply(next.call.branches.get(edge.id)!, time) === "timeout"
      ) {
        popDue(edge.poolPending, edge.poolPendingIndices);
        gone(edge.from, next.message, "end", "call already failed");
        continue;
      }
      if (!permitBreaker(next.call, edge, next.message)) continue;
      // Only a finite pool narrows the cohort; an unbounded pool ignores width.
      const finite = Number.isFinite(edge.policy?.pool);
      const reservation = ledger.reserve(
        {
          scope: "pool",
          owner: edge.from.id,
          edge: edge.id,
          startActive: edge.from.activeMs,
          startedAt: time,
          phase: "wait",
          ...(next.message.represented === undefined ? {} : { units: dotsOf(next.message) }),
        },
        sizeOf(next.message),
        (edge.policy?.pool ?? Infinity) - edge.poolUsed,
        finite ? (next.message.width ?? Infinity) : Infinity,
        next.admissibleActive,
      );
      if (!reservation) break;
      const { call, message } = popDue(edge.poolPending, edge.poolPendingIndices);
      if (finite) message.width = reservation.weight;
      edge.poolUsed += reservation.weight;
      edge.poolLeases.set(call.id, reservation.id);
      const branch = call.branches.get(edge.id)!;
      branch.state = "sent";
      if (LUCK) opts.paths?.branch(call, edge, "there", time);
      if (TEST_ORACLES && opts.verifyResilience && edge.breaker)
        breakerDispatches.push({
          state: edge.breaker.state.state,
          sent: branch.breakerPermit!.sent,
          probes: edge.breaker.policy.halfOpenCalls ?? 5,
          units: branch.breakerPermit!.units,
        });
      branch.pool = reservation.id;
      edge.calls.inFlight += occupancyFraction(reservation);
      if (!edge.policy?.blocking) edge.from.freeFlight += occupancyFraction(reservation);
      const work = call.work;
      deliver(
        edge,
        message,
        "message",
        undefined,
        work.route ? { rule: work.route.rule, weight: work.route.weight } : undefined,
      );
    }
  }

  function retryCount(
    edge: Edge,
    field: "requests" | "attempts" | "retried" | "succeeded",
    message: { represented?: number },
    dots = dotsOf(message),
  ): void {
    edge.calls[field] = (edge.calls[field] ?? 0) + dots;
    recordRetryWindow(edge.retry!.window, time, field, sizeOf(message));
  }

  function cancelRetry(call: Call, edge: Edge): void {
    const branch = call.branches.get(edge.id)!;
    if (branch.retryEvent === undefined) return;
    removeDue(logical, branch.retryEvent, logicalIndices);
    branch.retryEvent = undefined;
    // A cancelled backoff leaves its failed attempt as the branch's last; a paused caller keeps the call.
    if (branch.state === "backoff") branch.state = "failed";
    // Released as charged: a partial dot's dots change with a live scale edit.
    edge.calls.backingOff = settled(edge.calls.backingOff! - (branch.backoffDots ?? 0));
    branch.backoffDots = undefined;
    if (--call.backingOff! === 0) {
      const elapsed = time - call.backoffAt!;
      call.work.message.backoffMs = (call.work.message.backoffMs ?? 0) + elapsed;
      call.backoffAt = undefined;
    }
  }

  function maybeRetry(call: Call, edge: Edge, event: Logical, dots: number): boolean {
    const retry = edge.retry;
    if (!retry || call.attempt.outcome || call.node.status === "down") return false;
    const branch = call.branches.get(edge.id)!;
    const policy = retry.policy;
    const kind = event.outcome?.class;
    if (!kind || !policy.retryOn.includes(kind) || branch.attempt! >= Math.min(policy.maxAttempts, 10)) return false;
    const message = call.work.message;
    // Only a narrowed probe's own requests failed and may retry: the rest of its cohort short-circuited.
    const sized = branchSized(call, edge);
    // Match the failure charged on arrival, even across a scale edit. The budget still uses real requests.
    const w = retryWindow(retry.window, time);
    if (!retryBudgetPermits(policy.budget, w.requests, w.retried, sizeOf(sized))) {
      edge.calls.budgetDenied! += dots;
      return false;
    }
    if (TEST_ORACLES && opts.verifyResilience && policy.budget)
      budgetDecisions.push({
        requests: w.requests,
        retried: w.retried,
        units: sizeOf(sized),
        budget: policy.budget,
      });
    let u = 0;
    if (policy.jitter) {
      const draw = drawStream(retry.stream ?? streamSeed(seed, edge.id, "retry"));
      retry.stream = draw.state;
      u = LUCK && opts.luck ? opts.luck.draw(message, edge.id, "time") : draw.value;
    }
    const delay = backoffDelay(policy, branch.attempt!, u);
    if (event.timeout && branch.state === "sent") edge.calls.ambiguous! += dots;
    // A deadline can expire while the pool is full. Remove that queued attempt
    // before resetting its deadline for a retry; otherwise it can dispatch again.
    cancelPending(edge, call.id);
    branch.state = "backoff";
    if (LUCK) opts.paths?.branch(call, edge, "tries", time);
    if (!(call.backingOff ?? 0)) call.backoffAt = time;
    call.backingOff = (call.backingOff ?? 0) + 1;
    branch.retryEvent = nextLogical++;
    retryCount(edge, "retried", sized, dots);
    // A logical attempt includes its scheduled backoff and pool wait, even if a
    // sibling subsequently cancels it. Wire dispatch is tracked by inFlight.
    retryCount(edge, "attempts", sized, dots);
    branch.countedAt = time;
    branch.backoffDots = dots;
    edge.calls.backingOff! += branch.backoffDots;
    scheduleLogical({ id: branch.retryEvent, end: time + delay, edge, call: call.id, retry: true });
    const reason = event.timeout ? "timed out" : String(event.code);
    log(
      "retry",
      call.node,
      message,
      `${edge.to.label}: attempt ${branch.attempt! + 1}/${Math.min(policy.maxAttempts, 10)} after ${delay} ms, ${reason}`,
    );
    if (message.family.trace)
      step(message, "retry", call.node.id, {
        edge: edge.id,
        attempt: branch.attempt! + 1,
        reason,
        backoffMs: delay,
        maxAttempts: Math.min(policy.maxAttempts, 10),
      });
    return true;
  }

  /** Initial attempts and retries start the same classified, per-attempt deadline. */
  function scheduleDeadline(call: Call, edge: Edge, message: Message): void {
    const timing = call.branches.get(edge.id)!;
    if (!Number.isFinite(timing.expiresAt)) return;
    // Every deadline is the attempt's own timeout (504); classified only where retries execute.
    const outcome = classifies ? classifyOutcome("deadline") : undefined;
    timing.deadlineEvent = nextLogical++;
    scheduleLogical({
      id: timing.deadlineEvent,
      end: timing.expiresAt,
      edge,
      call: call.id,
      timeout: true,
      ok: false,
      outcome,
      code: 504,
      represented: message.represented,
      callAttempt: timing.attempt,
    });
  }

  function cancelDeadline(call: Call, edge: Edge): void {
    const branch = call.branches.get(edge.id)!;
    if (branch.deadlineEvent !== undefined) {
      removeDue(logical, branch.deadlineEvent, logicalIndices);
      branch.deadlineEvent = undefined;
    }
  }

  function retirePool(edge: Edge, callId: number, holdMs: number): void {
    const lease = ledger.get(edge.poolLeases.get(callId));
    if (!lease) return;
    if (TEST_ORACLES && opts.ledgerHold === "none") ledger.release(lease);
    else ledger.retire(lease, holdMs, edge.from.activeMs);
    // A pool narrower than the blocking caller's thread turns the cohort over in more
    // waves than the thread's own stretch: the thread is not admissible before that
    // exact turnover. A pool at least as wide never needs this: its hold is nested in
    // the thread's and stretched by no more, so it always turns over first.
    const thread = edge.policy?.blocking ? ledger.get(calls.get(callId)?.work.thread) : undefined;
    if (thread && lease.turnoverAt !== undefined && lease.weight < thread.weight - 1e-9)
      thread.notBefore = Math.max(thread.notBefore ?? -Infinity, lease.turnoverAt);
    edge.poolLeases.delete(callId);
  }

  function cancelPending(edge: Edge, callId: number): void {
    const pending = removeDue(edge.poolPending, callId, edge.poolPendingIndices);
    if (pending) gone(edge.from, pending.message, "end", "call already failed");
  }

  function releaseCallEdge(call: Call, edge: Edge): void {
    const branch = call.branches.get(edge.id)!;
    const held = branch.held;
    if (!held) return;
    branch.held = undefined;
    edge.calls.held = settled(edge.calls.held - held.dots);
    const count = settled((call.node.waitingOn.get(edge.id) ?? 0) - held.weight);
    if (count) call.node.waitingOn.set(edge.id, count);
    else call.node.waitingOn.delete(edge.id);
  }

  /** The blocking branches finished; logical work leaves the thread immediately. */
  function detachCallThread(call: Call): void {
    const { node, work } = call;
    if (!call.held || call.blockingRemaining || !call.outstanding.size) return;
    retireThread(node, work, node.status === "down");
    call.held = false;
    node.offThreadCalls++;
    node.heldCalls--;
    if (call.brokerHeld) node.heldBrokerCalls--;
    call.brokerHeld = false;
    work.slotted = false;
    endResources(node, work);
    endThreadAdmission(work);
    release(work);
    suspendDelivery(work);
  }

  function releaseCall(call: Call): void {
    if (!calls.delete(call.id)) return;
    const { node, work } = call;
    node.calls.delete(call.id);
    if (call.held) {
      node.heldCalls--;
      if (call.brokerHeld) node.heldBrokerCalls--;
    } else node.offThreadCalls--;
    call.held = false;
    work.waitingCall = undefined;
    work.slotted = false;
    endResources(node, work);
    release(work);
  }

  const [startFallback, answerFallback, refusedPart, degradedReply, cancelFallback, settleParts, coverOf, readerCover] =
    createFallbacks(
      getTime,
      () => logical,
      () => logicalIndices,
      () => nextLogical++,
      scheduleLogical,
      dotsOf,
      sizeOf,
      cancelPending,
      holdCallEdge,
      settleAside,
      log,
      step,
    );

  /** A decided attempt's cause; pre-w2 (and w2 without retry policies) records none, only `ok`. */
  function settledCause(a: Attempt<Message>): OutcomeKind {
    return a.outcome!.cause ?? (a.outcome!.ok ? "success" : "error");
  }

  /**
   * Settles a call's join, which is the caller's own attempt: `cause` is written once unless the join is already
   * decided by its deadline. A continuation is a new attempt with its own cause.
   */
  function settleAttempt(call: Call, cause?: OutcomeKind, releaseNow = false): void {
    const { node, work } = call;
    const a = call.attempt;
    decide(a, cause ?? "error", work.failureCode);
    const hasDeadline = [...call.branches.values()].some((branch) => Number.isFinite(branch.expiresAt));
    for (const id of call.branches.keys()) {
      const edge = faultEdges.get(id)!;
      finishBreaker(call, edge, "call-limit");
      cancelDeadline(call, edge);
      cancelRetry(call, edge);
      cancelFallback(call, edge);
      cancelPending(edge, call.id);
      if (!a.outcome!.ok && hasDeadline) retirePool(edge, call.id, a.outcome!.at - call.startedAt);
    }
    if (LUCK) opts.paths?.joined(call, a.outcome!.at);
    if (a.committed) {
      if (releaseNow) releaseCall(call);
      return;
    }
    const ok = a.outcome!.ok;
    if (call.aside)
      for (const id of [...call.aside.keys()]) settleAside(call, faultEdges.get(id)!, false, settledCause(a));
    if (work.cacheOwner && work.cache)
      cacheRuntime!.settle(work.cacheOwner, work.cache, time, work.cache.size, ok && a.degraded !== 1);
    const retry =
      !ok || ((call.replies ?? 0) > 0 && (node.status === "down" || releaseNow))
        ? retryFor(node, work, !releaseNow)
        : "none";
    commitAttempt(a, settledCause(a));
    for (const id of call.outstanding) {
      const edge = faultEdges.get(id)!;
      releaseCallEdge(call, edge);
      cancelPending(edge, call.id);
    }
    call.outstanding.clear();
    work.message.callMs = (work.message.callMs ?? 0) + a.outcome!.at - call.startedAt;
    if (node.role === "source") {
      recordLatency(
        (node.latency ??= createLatencyRecorder()),
        work.message.type,
        a.outcome!.at - call.startedAt,
        0,
        0,
        latencyBudget,
        a.outcome!.at - call.startedAt,
        work.message.backoffMs,
        dotsOf(work.message),
      );
      if (LUCK) opts.paths?.answer(node, work, call, a.outcome!.at - call.startedAt, a.outcome!.at);
    }
    settleParts(call, ok);
    if (node.role === "processor" && (call.replies ?? 0) > 0 && node.status !== "down" && !releaseNow) {
      // A continuation may take over its own unexpired capacity, never more
      // than its request lease. Retire it as a new logical step on that ownership.
      retireThread(node, work);
      const tail = ledger.get<Group>(work.localThread);
      if (tail) takeoverThread(node, work, tail);
      if (ledger.get<Group>(work.thread)) threadPhase(node, ledger.get<Group>(work.thread), "work");
      const cpuParts = work.cpuParts;
      const replica = work.replica;
      work.cpuParts = work.replica = undefined;
      releaseCall(call);
      work.cpuParts = cpuParts;
      work.replica = replica;
      work.localThread = undefined;
      work.slotted = false;
      work.attempt = undefined;
      work.remaining = call.replyMs ?? 0;
      const pendingCpu = work.cpuRemaining ?? 0;
      work.cpuOwed = work.fractionalTail = undefined;
      work.cpuBacklog = pendingCpu;
      work.cpuRemaining = undefined;
      work.continuation = {
        ok,
        cpuMs: replyCpuMs(node.props.resources?.cpuMsPerMessage ?? 0, call.replies!),
        cause: settledCause(a),
        ...(ok && a.degraded ? { degraded: a.degraded } : {}),
      };
      work.cpuPerRequest = work.continuation.cpuMs;
      const continuationCpu = work.continuation.cpuMs * executionCohort(work);
      const thread = ledger.get<Group>(work.thread);
      work.logicalCpuRemaining = node.props.resources && thread ? work.continuation.cpuMs * thread.weight : undefined;
      if (thread) {
        // On the taken-over tail's ranges (takeoverThread). Backlog is the tail's unfinished CPU
        // only past the CPU part budget; otherwise that stays a tail of its own (I7).
        if (work.cpuParts) {
          const count = work.cpuParts.reduce((sum, p) => sum + p.last - p.first + 1, 0);
          for (const p of work.cpuParts) p.cpu = ((pendingCpu + continuationCpu) * (p.last - p.first + 1)) / count;
        }
        // Already owns a thread/replica, even if a live shrink has removed all
        // admission room. Do not strand that ownership in the pending queue.
        work.cpuRemaining = node.props.resources ? pendingCpu + continuationCpu : undefined;
        work.slotted = true;
        work.workedAt = time;
        scheduleWork(node, work, "takeovers");
      } else {
        // Only the completed own-work cohort owns CPU while this continuation queues.
        // Its new CPU is initialized after the continuation actually gains a thread.
        work.cpuRemaining = pendingCpu;
        if (pendingCpu > 1e-8) node.cpuTail.add(work);
        endResources(node, work);
        work.cpuRemaining = work.cpuBacklog = undefined;
        work.admissibleActive = node.activeMs;
        resumeLater(node, work);
      }
      return;
    }
    wakeDelivery(work);
    if (retry !== "inplace") {
      // Direct expiry precedes admission; a propagated 504 can arrive after a
      // child's continuation and keeps the normal reply-phase turnaround.
      const timedOut = [...call.branches.values()].some((branch) => branch.state === "timedOut");
      retireThread(node, work, releaseNow || node.status === "down", timedOut ? 0 : undefined);
      retireRequest(work, releaseNow);
    }
    if (work.cacheFlight) finishCacheFlight(node, work, settledCause(work.attempt!));
    else if (ok) complete(node, work);
    else fail(node, work, retry);
    // Logical acknowledgement releases the broker's delivery slot now. Its
    // retained thread must not later look like a queued pushed request.
    if (call.brokerHeld && !work.held) {
      node.heldBrokerCalls--;
      call.brokerHeld = false;
    }
    if (work.retained) {
      // In-place retries keep the same reservation's immutable start clock.
      calls.delete(call.id);
      node.calls.delete(call.id);
      if (call.held) {
        node.heldCalls--;
        if (work.delivery) node.heldBrokerCalls--;
      } else node.offThreadCalls--;
      work.waitingCall = undefined;
      work.attempt = undefined;
      work.workedAt = time;
      scheduleWork(node, work, "working");
    } else releaseCall(call);
  }

  /** One branch's final answer, a reply's or its fallback's: it leaves the join, which settles on a failure or its last. */
  function settleBranch(call: Call, edge: Edge, event: Logical, cause: OutcomeKind): void {
    const origins = event.ok && call.deferred?.get(edge.id);
    const branch = call.branches.get(edge.id)!;
    call.outstanding.delete(edge.id);
    if (LUCK) opts.paths?.settled(call, edge, event.timeout ? branch.expiresAt : time);
    if (event.degraded) degradedReply(call, edge, event.degraded);
    if (origins) continueAside(call, origins, event);
    if (call.aside) settleAside(call, edge, !!event.ok, cause, event.degraded);
    releaseCallEdge(call, edge);
    if (!event.fallback) branch.state = event.timeout ? "timedOut" : event.ok ? "replied" : "failed";
    if (edge.policy?.blocking) call.blockingRemaining--;
    call.attempt.call!.blockingRemaining = call.blockingRemaining;
    detachCallThread(call);
    call.work.message.visualAt = Math.max(call.work.message.visualAt ?? 0, event.visualAt ?? time);
    if (call.work.outputMessage)
      call.work.outputMessage.visualAt = Math.max(call.work.outputMessage.visualAt ?? 0, event.visualAt ?? time);
    if (event.timeout) decide(call.attempt, cause, 504, branch.expiresAt);
    if (!event.ok || !call.outstanding.size) settleAttempt(call, cause);
  }

  /** Transport accounts for the arrival once. Only a running caller can act on it. */
  function receive(call: Call, event: Logical): void {
    // Notifications produced by grace expiry or replay join the tail, behind earlier arrivals.
    if (call.node.status === "paused" || call.node.inbox) {
      const edge = event.edge!;
      // The reply has stopped travelling even though its caller cannot use it yet.
      if (LUCK && event.ok && !event.fallback) opts.paths?.settled(call, edge, time);
      call.branches.get(edge.id)!.received = event;
      (call.node.inbox ??= []).push(event);
      return;
    }
    applyReply(call, event);
  }

  function applyReply(call: Call, event: Logical): void {
    const edge = event.edge!;
    const dots = event.failedDots;
    if (event.shared) return sharedReply(call, event);
    if (event.retry) return startCallBranch(call, edge, call.work.outputMessage!, edge.from.activeMs);
    if (event.fallback) answerFallback(call, edge, event.fallback);
    if (event.backoffMs !== undefined)
      call.work.message.backoffMs = Math.max(call.work.message.backoffMs ?? 0, event.backoffMs);
    const cause = event.ok ? "success" : event.timeout ? "deadline" : (event.outcome?.kind ?? "error");
    if (!event.ok) {
      if (dots !== undefined && maybeRetry(call, edge, event, dots)) return;
      if (startFallback(call, edge, cause, dots)) {
        if (LUCK) opts.paths?.branch(call, edge, "fallback", time);
        return;
      }
      call.work.failureCode = event.code;
      call.work.timeoutOrigin = event.timeout ? edge.id : event.timeoutOrigin;
    }
    settleBranch(call, edge, event, cause);
  }

  /** Idle work is O(1): only due arrivals, replies and drain expiries visit call records. */
  function drainLogical(): void {
    while (logical.length && logical[0].end <= time) {
      const event = popDue(logical, logicalIndices);
      const edge = event.edge;
      if (event.thread !== undefined) {
        const reservation = ledger.state.reservations.get(event.thread);
        if (reservation) {
          const node = nodes.get(reservation.owner)!;
          const work = node.threadTails.get(reservation.id)!;
          if (node.status !== "paused" && executionGraceDeadline(node, work) <= time) releaseThread(reservation);
        }
        continue;
      }
      if (event.call !== undefined) {
        const call = calls.get(event.call);
        if (event.grace !== undefined) {
          if (call && call.node.status !== "paused" && executionGraceDeadline(call.node, call.work) <= time) {
            settleAttempt(call, ended(call.node), true);
          }
          continue;
        }
        if (event.retry || event.fallback) {
          if (call && !call.attempt.outcome) receive(call, event);
          continue;
        }
        // A late reply belongs to its old attempt, never to the current pool
        // lease or deadline. Attempt identity is separate from broker delivery.
        const branch = call?.branches.get(edge!.id);
        if (
          branch &&
          (branch.received ||
            branch.state === "backoff" ||
            branch.state === "fallback" ||
            (edge!.retry && event.callAttempt !== branch.attempt))
        ) {
          edge!.calls.late += dotsOf(event);
          continue;
        }
        if (event.timeout && (!call || call.attempt.outcome || !call.outstanding.has(edge!.id))) continue;
        if (
          !event.timeout &&
          call &&
          !call.attempt.outcome &&
          call.outstanding.has(edge!.id) &&
          raceReply(call.branches.get(edge!.id)!, event.end) === "timeout"
        ) {
          event.timeout = true;
          event.ok = false;
          event.outcome = classifies ? classifyOutcome("deadline") : undefined;
          event.code = 504;
          edge!.calls.late += dotsOf(event);
        }
        if (edge && call && !call.attempt.outcome && call.outstanding.has(edge.id))
          finishBreaker(
            call,
            edge,
            event.ok ? "success" : event.timeout ? "deadline" : (event.outcome?.kind ?? "error"),
          );
        if (edge) {
          const lease = ledger.get(edge.poolLeases.get(event.call));
          if (lease)
            retirePool(edge, event.call, event.timeout ? edge.policy!.deadlineMs! : event.end - lease.startedAt!);
          ledger.releaseDue(edge.from.id, edge.from.activeMs);
          dispatchCalls(edge);
        }
        if (!call || call.attempt.outcome || !call.outstanding.has(edge!.id)) {
          edge!.calls.late += dotsOf(event);
          continue;
        }
        cancelDeadline(call, edge!);
        if (event.ok && edge!.retry) retryCount(edge!, "succeeded", branchSized(call, edge!));
        // A shared reader can time out, but only the fetch owner made a call to count or retry.
        if (!event.ok && !call.aside?.get(edge!.id)?.waiting) {
          const dots = (event.failedDots = dotsOf(event));
          if (event.timeout) edge!.calls.timedOut += dots;
          edge!.calls.failed += dots;
        }
        receive(call, event);
      } else if (edge && event.message) {
        arrived(edge.to, event.message);
        if (cut(edge)) {
          cutPush(edge, event.message);
          continue;
        }
        edge.delivered += dotsOf(event.message);
        log("deliver", edge.to, event.message);
        lineage.arrived(event.message, edge.to.id, edge.id);
        arrive(edge.to, createWork(event.message, latency(edge.to, event.message), edge));
      }
    }
  }

  function reply(work: Work, code?: number): void {
    if (work.via?.sync) travel(work.via, work.message, "reply", undefined, 0, code);
  }

  function forward(node: Node, message: Message, decision?: RouteDecision, selected?: Edge[]): void {
    if (decision && !selected) {
      // The router's table chose this connection on arrival: no round-robin, no fallback.
      deliver(decision.edge, { ...message, attempts: 0 }, "message", undefined, {
        rule: decision.rule,
        weight: decision.weight,
      });
      if (LUCK && opts.onHandled) took = [decision.edge];
      return;
    }
    if (!selected) message = rename(message, outputType(node.role, node.props.emits, message.type));
    const outgoing = selected ?? outputRoutes(node, message);
    // A node with nowhere to send (e.g. a final worker) is a terminal consumer, not a drop.
    if (!outgoing.length) {
      gone(node, message, "end", "consumed");
      if (LUCK) took = outgoing;
      return;
    }
    if (!selected && node.role === "gateway") {
      deliver(outgoing[0], { ...message, attempts: 0 }, "message");
    } else {
      const copies = fanOut(node, message, outgoing.length);
      outgoing.forEach((edge, i) =>
        deliver(edge, !selected && edge.requestRoute ? addressed(copies[i], edge.requestRoute) : copies[i], "message"),
      );
    }
    if (LUCK) took = outgoing;
  }

  /** Draw ordinary fan-out once, or choose one healthy gateway target in stable round-robin order. */
  function outputRoutes(node: Node, message: Message): Edge[] {
    const outgoing = node.outgoing.filter((edge) =>
      accepts(edge, edge.requestRoute ? addressedView(message, edge.requestRoute) : message, true),
    );
    if (node.role !== "gateway" || !outgoing.length) return outgoing;
    const healthy = node.props.healthChecks
      ? outgoing.filter((edge) => edge.to.status !== "down" && !cut(edge))
      : outgoing;
    const pool = healthy.length ? healthy : outgoing;
    if (LUCK && opts.luck) {
      // Its own turn, whoever came before; only when that target is out does it take another.
      const { draw } = opts.luck;
      const pick = (from: Edge[], what: LuckKind) =>
        from[Math.floor(draw(message, node.id, what, undefined, from.length) * from.length)];
      const own = pick(outgoing, "turn");
      return [pool.includes(own) ? own : pick(pool, "route")];
    }
    return [pool[node.cursor++ % pool.length]];
  }

  /** For filtering only: the branch's message as it would leave, without counting a call that may not happen. */
  function addressedView(message: Message, route: CompiledRoute): Message {
    return message.request?.id === route.id ? message : { ...message, request: route };
  }

  const limitOf = ({ broker, edge }: Delivery) => deliveryLimit(broker, edge.to.stencil);

  function retryFor(node: Node, work: Work, allowRetry = true): RetryDisposition {
    const count = work.delivery?.broker.props.maxDeliveryCount ?? 0;
    // In-place retries stop at the broker's count even when redrive leaves deliveries unlimited (P4): the
    // consumer then hands the message back and the broker redelivers it after its visibility timeout, and each
    // later receive starts a fresh in-place budget. A limited broker counts attempts across receives, as before.
    const limit = work.delivery ? limitOf(work.delivery) : 0;
    const log = work.delivery?.broker.props.deadLetter === "skip";
    return retryDisposition({
      delivery: !!work.delivery,
      // A log (P4 `skip`, Kafka) can't take a message back: its consumer retries in place, holding the partition.
      // A consumer that is down hands it back instead: the topic keeps it as lag until it re-reads after recovery.
      inplace: node.props.retry === "inplace" || (log && node.status !== "down"),
      attempts: limit === Infinity && !log ? work.message.attempts % count : work.message.attempts,
      maxDeliveryCount: log ? limit : count,
      retain: () => allowRetry && canRetain(node, work),
    });
  }

  /** A spent delivery travels back to its broker, which offers it again after its delay, or gives up on it. */
  function sendBack(node: Node, work: Work, delivery: Delivery): void {
    endAdmission(work);
    release(work);
    travel(
      delivery.edge,
      work.message,
      "retry",
      delivery,
      // P4: a broker's visibility timeout hides the message at least this long (0 before p4). A log's
      // `redeliveryMs` is its consumer's in-place back-off, so a record handed back to it returns at once.
      work.message.attempts < limitOf(delivery)
        ? Math.max(
            node.props.retryBackoffMs,
            delivery.broker.props.deadLetter === "skip" ? 0 : (delivery.broker.props.redeliveryMs ?? 0),
          )
        : 0,
    );
  }

  /**
   * p4-w3: a refused delivery isn't acknowledged. It counts as one, waits its broker's redelivery delay and is
   * offered again, or dead-letters after the last. False where the refusal ends the journey, as before p4-w3.
   */
  function handBack(node: Node, work: Work, reason: string, extra?: Partial<TraceStep>): boolean {
    const { delivery, message } = work;
    if (!keepsRefused || !delivery) return false;
    finishResident(node, work);
    if (LUCK) opts.paths?.failed(node, work, time);
    message.attempts++;
    if (message.family.trace) {
      step(message, "reject", node.id, { reason, ...extra, attempt: message.attempts, returned: true });
      if (message.attempts < limitOf(delivery))
        step(message, "retry", delivery.broker.id, { attempt: message.attempts });
    }
    log("retry", delivery.broker, message, `attempt ${message.attempts}`);
    sendBack(node, work, delivery);
    return true;
  }

  function fail(node: Node, work: Work, retry: RetryDisposition): void {
    if (retry !== "inplace") finishResident(node, work);
    endWork(work, false);
    if (work.version && node.status !== "down")
      requireScalingRuntime().rollout.handled(node.rollout!, work, dotsOf(work.message), true);
    // Another attempt may get the other one.
    const injected = !!work.version?.rate;
    work.version = undefined;
    if (LUCK)
      if (retry === "inplace") opts.paths?.mark(node, work, "pause", time);
      else opts.paths?.failed(node, work, time);
    // A queued retained attempt can fail again while down. Retention belongs only to this attempt.
    work.retained = false;
    node.failed += dotsOf(work.message);
    log("fail", node, work.message, `attempt ${work.message.attempts + 1}`);
    if (work.message.family.trace) step(work.message, "fail", node.id, { attempt: work.message.attempts + 1 });
    if (work.delivery) {
      work.message.attempts++;
      log("retry", work.delivery.broker, work.message, `attempt ${work.message.attempts}`);
      if (work.message.family.trace && work.message.attempts < limitOf(work.delivery))
        step(work.message, "retry", work.delivery.broker.id, { attempt: work.message.attempts });
      if (retry === "inplace") {
        // A log's consumer (P4 `skip`) waits its back-off between attempts: the broker's redelivery delay.
        const broker = work.delivery.broker;
        const backoffMs = Math.max(
          node.props.retryBackoffMs,
          broker.props.deadLetter === "skip" ? (broker.props.redeliveryMs ?? 0) : 0,
        );
        work.failureCode = undefined;
        work.timeoutOrigin = undefined;
        work.remaining = backoffMs + latency(node, work.message);
        work.waitRemaining = backoffMs;
        if (node.props.resources) {
          node.cpuTail.delete(work);
          work.cpuOwed = work.fractionalTail = undefined;
          work.cpuPerRequest = node.props.resources.cpuMsPerMessage;
          // The failed cohort's unfinished CPU stays owed, unless an outage ended the
          // attempt: shutdown cancels CPU that has not run, here as for a retained backlog.
          const backlog = node.status === "down" ? 0 : (work.cpuRemaining ?? 0);
          work.cpuBacklog = usesLedger(node) ? backlog : undefined;
          work.cohort = executionCohort(work);
          work.cpuRemaining = (work.cpuBacklog ?? 0) + node.props.resources.cpuMsPerMessage * work.cohort;
          const thread = usesLedger(node) && ledger.get(work.thread);
          work.logicalCpuRemaining = thread ? node.props.resources.cpuMsPerMessage * thread.weight : undefined;
          work.cpuBackoffUntil = time + backoffMs;
          const count = work.cpuParts?.reduce((sum, p) => sum + p.last - p.first + 1, 0) ?? 0;
          for (const p of work.cpuParts ?? []) p.cpu = (work.cpuRemaining * (p.last - p.first + 1)) / count;
        }
        work.retained = true;
        // A live policy removal must not leave a prior attempt's admission clock
        // able to end this retry's newer CPU backoff early on recovery.
        work.retryAdmissionAt = node.props.admission ? time + backoffMs : undefined;
        // Retaining the pool does not retain the previous attempt's completed residence.
        if (node.status === "up") startAttempt(node, work);
      } else sendBack(node, work, work.delivery);
    } else {
      endAdmission(work);
      answer(work, false);
      if (node.props.admission && node.status !== "down") gone(node, work.message, "end", "processing failed");
      else
        drop(
          node,
          work.message,
          node.status === "down" ? "node down" : "processing failed",
          work.via,
          node.status === "down" ? undefined : work.timeoutOrigin,
          injected,
        );
    }
  }

  /** A cache fetch owns no shopper's deadline. Each parked request answers its own caller, even if late. */
  function finishCacheFlight(node: Node, work: Work, cause: OutcomeKind): void {
    const flight = work.cacheFlight!;
    cacheRuntime!.forgetFlight(work);
    endWork(work, cause === "success");
    // What dropped below the shared fetch is its readers' to answer for.
    endCover(work.message.cover, false);
    for (const waiter of flight.waiters) {
      waiter.failureCode = work.failureCode;
      waiter.timeoutOrigin = work.timeoutOrigin;
      if (cause === "success" && work.attempt?.degraded) attempt(node, waiter).degraded = work.attempt.degraded;
      settleWork(node, waiter, cause, false);
    }
    gone(node, work.message, cause === "success" ? "end" : "drop", "cache fetch");
  }

  /** Ends the work's current attempt with `cause`: success, or what failed it. */
  function settleWork(node: Node, work: Work, cause: OutcomeKind, allowRetry = true): void {
    finishThreadWork(node, work);
    let ok = cause === "success";
    if (waits()) {
      const a = attempt(node, work);
      if (!commitAttempt(a, cause)) return;
      ok = a.outcome!.ok;
    }
    const retry = ok ? "none" : retryFor(node, work, allowRetry);
    if (retry !== "inplace") {
      retireThread(node, work, node.status === "down" || !allowRetry);
      retireRequest(work, !allowRetry);
    }
    if (work.cacheFlight) finishCacheFlight(node, work, cause);
    else if (ok) complete(node, work);
    else fail(node, work, retry);
    if (work.retained) work.attempt = undefined;
  }

  function finish(node: Node, work: Work): void {
    if (work.continuation) {
      wakeDelivery(work);
      // A continuation replies with its join's cause, unless an outage ends it first.
      const cause = node.status === "down" ? "callee-down" : work.continuation.cause;
      if (work.continuation.degraded) attempt(node, work).degraded = work.continuation.degraded;
      work.continuation = undefined;
      settleWork(node, work, cause);
      return;
    }
    if (node.status === "down") {
      if (work.delivery || node.role === "processor") settleWork(node, work, "callee-down");
      else {
        acknowledge(node, work);
        answer(work, false, "callee-down");
        drop(node, work.message, "node down", work.via);
      }
      return;
    }
    const failing = node.faultRate ?? work.errorRate ?? node.props.failureRate;
    if (
      (node.role === "processor" || node.props.admission || node.faultRate !== undefined) &&
      (LUCK && opts.luck ? opts.luck.draw(work.message, node.id, "failure") : random()) <
        // One draw either way: it fails for its own reasons, or for its version's.
        (work.version?.rate ? 1 - (1 - failing) * (1 - work.version.rate) : failing)
    ) {
      settleWork(node, work, "error");
      return;
    }
    if (node.props.idempotent && didBefore(node, work)) return;
    if (work.cache?.revalidate) {
      const lookup = work.cache;
      const cache = work.cacheOwner!;
      const caller =
        work.cache.aside && work.message.returnCall !== undefined ? calls.get(work.message.returnCall) : undefined;
      const origins = caller?.deferred?.get(work.via!.id);
      // An ended caller no longer owns the pre-lookup request. Do not invent a refresh from its lookup.
      if (
        (!work.cache.aside || (caller?.work.outputMessage && origins?.length)) &&
        cacheRuntime!.refreshReady(cache, lookup, time, 100_000 - calls.size)
      ) {
        spend();
        const fetch = cacheRuntime!.flight(work, time, nextMessage++, true);
        // Nobody waits for a refresh yet: only readers that join it can answer for it.
        fetch.message.cover = edges.some((edge) => edge.fallback) ? { up: [], losses: [] } : undefined;
        if (LUCK) ownLuck(node, work, fetch);
        if (work.cache.aside) {
          const message = caller!.work.outputMessage!;
          fetch.cacheFlight!.origins = origins;
          fetch.message = { ...fetch.message, type: message.type, color: message.color, request: message.request };
          fetch.message.family.routesDone = message.request ? [message.request.id] : [];
        }
        inSystem++;
        if (!beginCall(node, fetch)) {
          cacheRuntime!.forgetFlight(fetch);
          gone(node, fetch.message, "drop", "cache refresh has no origin");
        }
      }
    }

    if (work.cache?.aside) {
      settleWork(node, work, "success");
      return;
    }

    if (work.cache?.outcome === "hit" || work.cache?.outcome === "stale") {
      settleWork(node, work, "success");
      return;
    }
    if (work.cache?.outcome === "miss" && work.cache.rule?.policy.coalesce && work.cache.item >= 0) {
      const cache = work.cacheOwner!;
      const key = cacheRuntime!.flightKey(work.cache.rule.id, work.cache.item);
      if (cache.leases?.has(key)) {
        work.cache.outcome = "coalesced";
        if (!beginCall(node, work)) settleWork(node, work, "call-limit", false);
        return;
      }
      const flights = (cache.flights ??= new Map());
      let fetch = flights.get(key);
      // A miss can finish its local hop after the first fetch has already filled.
      // It shares that reply instead of starting a redundant second fetch in the same expiry.
      const filled = !fetch && time < work.cache.rule.freshUntil[work.cache.item];
      const coalesced = work.cache.size - (fetch || filled ? 0 : 1);
      for (const counts of [cache.counts, work.cache.rule.counts]) {
        counts.misses -= coalesced;
        counts.coalesced += coalesced;
      }
      if (filled) {
        work.cache.outcome = "coalesced";
        settleWork(node, work, "success");
        return;
      }
      retireThread(node, work);
      endResources(node, work);
      endThreadAdmission(work);
      release(work);
      work.slotted = false;
      work.message = { ...work.message, represented: work.cache.size };
      if (!fetch) {
        spend();
        fetch = cacheRuntime!.flight(work, time, nextMessage++);
        fetch.message.cover &&= { up: [], losses: [] };
        if (LUCK) ownLuck(node, work, fetch);
        inSystem++;
      }
      work.cache.outcome = "coalesced";
      if (work.message.family.trace) step(work.message, "cache", node.id, { cache: cacheTrace(node, work) });
      fetch.cacheFlight!.waiters.push(work);
      if (LUCK) opts.paths?.shares(node, work, fetch, time);
      if (fetch.message.cover) joinCover(fetch.message.cover, work.message.cover);
      fetch.cacheFlight!.waiting += sizeOf(work.message);
      cacheRuntime!.invalidateSummary(cache);
      if (fetch.waitingCall === undefined && !beginCall(node, fetch)) {
        cacheRuntime!.forgetFlight(fetch);
        for (const waiter of fetch.cacheFlight!.waiters) settleWork(node, waiter, "call-limit", false);
        gone(node, fetch.message, "drop", "cache fetch has no origin");
      }
      return;
    }
    if (waits() && beginCall(node, work)) return;
    settleWork(node, work, "success");
  }

  /**
   * An idempotent component has had its own time with a message: it goes on only with one that it neither did nor is
   * doing. A copy of what it's doing gives its thread up, and waits for the same answer.
   */
  function didBefore(node: Node, work: Work): boolean {
    const { once } = work.message;
    if (!once) return false;
    const before = doneBefore(node, once, sizeOf(work.message));
    if (before) {
      skip(node, work);
      return true;
    }
    if (before === undefined || (once.by ??= node.id) !== node.id) return false;
    const { first } = once;
    if (first && first !== work && first.residentWeight !== undefined) {
      // It can only answer for as many requests as it does itself.
      if (sizeOf(first.message) + 1e-9 < Math.max(once.size, sizeOf(work.message))) return false;
      work.copyOf = first;
      finishThreadWork(node, work);
      retireThread(node, work);
      endResources(node, work);
      endThreadAdmission(work);
      release(work);
      suspendDelivery(work);
      work.slotted = false;
      (node.copies ??= []).push(work);
      return true;
    }
    once.first = work;
    return false;
  }

  function skip(node: Node, work: Work, degraded = work.message.once!.degraded): void {
    work.skipped = true;
    if (degraded) attempt(node, work).degraded = degraded;
    settleWork(node, work, "success");
  }

  /** The first one is over: its copies get its answer, also when it failed. */
  function answerCopies(node: Node): void {
    const waiting = node.copies!;
    node.copies = undefined;
    for (const work of waiting) {
      const first = work.copyOf!;
      if (first.residentWeight !== undefined) {
        (node.copies ??= []).push(work);
        continue;
      }
      wakeDelivery(work);
      const { outcome, degraded } = first.attempt ?? {};
      if (outcome?.ok && node.status !== "down") skip(node, work, degraded);
      else settleWork(node, work, node.status === "down" ? "callee-down" : (outcome?.cause ?? "error"), false);
    }
  }

  /** A component finished a message: for the first time, or again. Only what does work counts, not what passes it on. */
  function noteDone(node: Node, work: Work): void {
    const { once } = work.message;
    if (!once || node.cache || (node.role !== "processor" && node.role !== "store")) return;
    const size = sizeOf(work.message);
    const before = doneBefore(node, once, size);
    if (before) {
      const count = work.skipped ? "skipped" : "repeated";
      node[count] = (node[count] ?? 0) + dotsOf(work.message);
    } else if (before === undefined) node.unsure = true;
    else {
      once.by = node.id;
      once.done = size;
      once.degraded = work.attempt?.degraded;
      once.first = undefined;
    }
  }

  /**
   * A cache's shared fetch has luck of its own, that no other fetch changes: by the item and the second, whoever
   * asked first, or by who started it where items aren't told apart.
   */
  function ownLuck(node: Node, { cache, message }: Work, fetch: Work): void {
    const { rule, item } = cache!;
    if (opts.luck)
      fetch.message.lane =
        item < 0
          ? opts.luck.lane(message.lane, JSON.stringify([node.id, rule!.id, message.family.origin]))
          : opts.luck.lane(undefined, JSON.stringify([node.id, rule!.id, item, Math.floor(time / 1000)]));
  }

  function cacheTrace(node: Node, work: Work): import("./types").CacheTrace {
    const lookup = work.cache!;
    return {
      outcome: lookup.outcome,
      ...(lookup.rule ? { rule: lookup.rule.id } : {}),
      ...(lookup.item >= 0 ? { item: lookup.item + 1 } : {}),
      ...(lookup.freshUntil !== undefined ? { freshMs: Math.max(0, lookup.freshUntil - time) } : {}),
      origin: work.route?.edge.to.id ?? node.outgoing.find((e) => e.sync)?.to.id,
      ...(lookup.outcome === "not-cached"
        ? {
            reason: lookup.rule?.policy.noStore
              ? "no-store"
              : work.message.request && !["GET", "HEAD"].includes(work.message.request.method)
                ? "method"
                : "no-match",
          }
        : {}),
    };
  }

  /** The work's attempt is over: its fallbacks answered for what dropped below it only if it completed. */
  function endWork(work: Work, done: boolean): void {
    const cover = work.cover;
    work.cover = undefined;
    endCover(cover, done);
  }

  function complete(node: Node, work: Work): void {
    noteDone(node, work);
    endWork(work, true);
    if (work.version) requireScalingRuntime().rollout.handled(node.rollout!, work, dotsOf(work.message));
    if (!node.cache && work.responseAt !== undefined)
      recordLatency(
        (node.responseLatency ??= createLatencyRecorder()),
        undefined,
        time - work.responseAt,
        0,
        0,
        undefined,
        undefined,
        undefined,
        dotsOf(work.message),
      );
    if (LUCK) {
      const from = node.cache && work.cache ? work.cacheAt : work.responseAt;
      if (from !== undefined) opts.paths?.answer(node, work, undefined, time - from, time);
      opts.paths?.mark(node, work, "over", time);
    }
    if (node.cache && work.cache) {
      const recorder =
        node.cache.latency ??
        (latencyBudget.remaining > 0 ? (node.cache.latency = createLatencyRecorder()) : undefined);
      if (recorder)
        recordLatency(
          recorder,
          work.cache.outcome === "not-cached"
            ? undefined
            : work.cache.outcome === "stale"
              ? "hit"
              : work.cache.outcome === "coalesced"
                ? "miss"
                : work.cache.outcome,
          time - work.cacheAt!,
          0,
          0,
          latencyBudget,
          undefined,
          undefined,
          dotsOf(work.message),
        );
    }
    acknowledge(node, work);
    answer(work, true);
    // Its caller has its answer. What goes on from here (published, fanned out, dead-lettered later) is nobody's wait.
    if (work.message.cover) work.message.cover = (work.outputMessage ?? work.message).cover = undefined;
    if (isBroker(node)) {
      if (LUCK) handled(node, work);
      publish(node, work.message);
      return;
    }
    processed(node, work.message, work.cache ? cacheTrace(node, work) : undefined);
    if (work.attempt?.degraded) node.degraded = (node.degraded ?? 0) + dotsOf(work.message) * work.attempt.degraded;
    if (work.cache?.outcome === "hit" || work.cache?.outcome === "stale" || work.cache?.outcome === "coalesced") {
      gone(node, work.message, "end", "cached");
      if (LUCK) handled(node, work);
      return;
    }
    if (work.skipped) {
      gone(node, work.message, "end", "done before");
      if (LUCK) handled(node, work);
      return;
    }
    if (work.injected && (node.role === "sink" || node.role === "store")) {
      forward(node, work.message);
      if (LUCK) handled(node, work, took);
    } else if (node.role === "sink") {
      gone(node, work.message, "end", "received");
      if (LUCK) handled(node, work);
    } else if (node.role === "store") {
      // Outgoing async edges from a store model change feeds / CDC: each gets a copy.
      const feeds = node.outgoing.filter(
        (edge) => (!node.cache || !edge.sync) && accepts(edge, work.message, true, false),
      );
      if (LUCK) handled(node, work, feeds);
      if (!feeds.length) {
        gone(node, work.message, "end", "stored");
        return;
      }
      const copies = fanOut(node, work.message, feeds.length);
      feeds.forEach((edge, i) => deliver(edge, copies[i], "message"));
    } else {
      // Output renaming happens before the call. Carry the completed path's timing
      // into that copy after its wait and continuation have finished.
      const output = work.outputMessage;
      forward(
        node,
        output && output !== work.message
          ? {
              ...output,
              workMs: work.message.workMs,
              callMs: work.message.callMs,
              ...(work.message.backoffMs === undefined ? {} : { backoffMs: work.message.backoffMs }),
            }
          : work.message,
        work.route,
        work.outputs,
      );
      if (LUCK) handled(node, work, took);
    }
  }

  function handled(node: Node, { message, attempt, skipped }: Work, to: readonly Edge[] = []): void {
    if (!opts.onHandled) return;
    const answers = message.returnCall !== undefined;
    let job: Message | undefined = message;
    while (job?.returnCall !== undefined) job = calls.get(job.returnCall)?.work.message;
    opts.onHandled({
      node: node.id,
      to: to.map((edge) => edge.id),
      id: message.id,
      answers,
      job: job?.id,
      dots: dotsOf(message),
      at: time,
      origin: message.family.origin,
      lane: message.lane,
      degraded: attempt?.degraded ?? 0,
      ...(skipped && { skipped }),
    });
  }

  /** A dot this node's admission refused: counted rejected, acknowledged and answered, and its journey ends. */
  function rejectAdmission(node: Node, work: Work, reason: string): void {
    if (node.props.admission!.holds && quotaReason(reason)) claim(node, work, work.delivery?.broker.props.redeliveryMs);
    retireThread(node, work);
    const kind = quotaReason(reason) || reason === "concurrency" ? "quota" : "invalid-admission";
    if (node.table) {
      refuse(node, work, reason, kind, quotaReason(reason) ? 429 : undefined, work.route?.rule);
      return;
    }
    if (waits() && !commitAttempt(attempt(node, work), kind)) return;
    endWork(work, false);
    const units = dotsOf(work.message);
    node.rejected += units;
    node.rejectionReasons[reason] = (node.rejectionReasons[reason] ?? 0) + units;
    log("reject", node, work.message, reason);
    if (handBack(node, work, reason)) return;
    acknowledge(node, work);
    answer(work, false);
    gone(node, work.message, "reject", reason);
  }

  function shedWork(node: Node, work: Work, reason: string): void {
    const dots = dotsOf(work.message);
    node.shed += dots;
    if (work.message.returnCall === undefined && !work.via?.sync) {
      node.shedLost += dots;
      opts.onLoss?.({
        node: node.id,
        connection: work.via?.id,
        reason,
        dots,
        ...(LUCK && opts.luck && { origin: work.message.family.origin, at: time, lane: work.message.lane }),
      });
    }
    refuse(node, work, reason, "shed", 503);
  }

  /** Only fresh pushed work competes for this queue; broker deliveries and continuations retain ownership. */
  function admitPushed(node: Node, work: Work): void {
    const policy = node.props.queue!;
    work.priority = work.via?.priority ?? "normal";
    // Work that can start immediately is not waiting and does not spend queue room.
    admitPending(node);
    if (
      node.status === "up" &&
      !node.pending.length &&
      !node.resume.length &&
      slots(node) - executionOccupancy(node) + 1e-9 >= Math.min(1, sizeOf(work.message))
    ) {
      enqueue(node, work);
      admitPending(node);
      if (!node.pending.length) return;
      // A physical resource gate can still refuse the apparent thread room. This request really is waiting.
      dequeue(node, node.pending);
    }
    if (!(node.pending instanceof ShedQueue)) {
      const queue = new ShedQueue<Work>();
      for (const pending of node.pending) queue.push(pending);
      node.pending = queue;
    }
    const limit = policy.limit ?? Infinity;
    let grant = queueGrant(node.queueUnits, limit, sizeOf(work.message), true);
    while (grant + 1e-9 < sizeOf(work.message)) {
      const oldest = policy.whenFull === "drop-oldest";
      const victim = node.pending.evict(work, oldest, false);
      if (!victim) break;
      const excess = node.queueUnits + sizeOf(work.message) - limit;
      evictQueued(node, victim, excess, oldest);
      grant = queueGrant(node.queueUnits, limit, sizeOf(work.message), true);
    }
    if (!grant) {
      shedWork(node, work, "shed: queue full");
      return;
    }
    if (grant + 1e-9 < sizeOf(work.message)) splitShed(node, work, grant);
    enqueue(node, work);
  }

  function evictQueued(node: Node, victim: Work, excess: number, oldest: boolean): void {
    if (sizeOf(victim.message) > excess + 1e-9) {
      splitShed(node, victim, sizeOf(victim.message) - excess);
      node.pendingUnits -= excess / scale;
      node.queueUnits = settled(node.queueUnits - excess);
      victim.queueSize! -= excess;
      victim.queuedUnits! -= excess / scale;
      (node.pending as ShedQueue<Work>).touch();
    } else {
      (node.pending as ShedQueue<Work>).evictLowest(oldest);
      node.pendingUnits = node.pending.length ? node.pendingUnits - victim.queuedUnits! : 0;
      node.queueUnits = settled(node.queueUnits - (victim.queueSize ?? 0));
      victim.queueSize = undefined;
      shedWork(node, victim, "shed: queue full");
    }
  }

  /** Reindex once per configuration edit, including work already waiting when a policy is enabled. */
  function checkedQueued(node: Node): number {
    const queue = node.pending;
    const previous = queue instanceof ShedQueue ? queuedChecks?.get(queue) : undefined;
    if (queue instanceof ShedQueue && previous?.revision === queue.revision) return previous.units;
    let units = 0;
    for (const work of queue) if (queueEligible(work)) units += executionCohort(work);
    if (queue instanceof ShedQueue) queuedChecks?.set(queue, { revision: queue.revision, units });
    return units;
  }

  function configureShedQueue(node: Node): void {
    const queue = node.props.queue ? new ShedQueue<Work>() : new Deque<Work>();
    node.queueUnits = 0;
    for (const work of node.pending) {
      work.queueProtected = !queueEligible(work);
      work.priority ??= work.via?.priority ?? "normal";
      work.queueSize = undefined;
      if (node.props.queue && queueEligible(work)) {
        work.cohort ??= sizeOf(work.message);
        work.message = { ...work.message, represented: executionCohort(work) };
        node.queueUnits += work.queueSize = executionCohort(work);
      }
      queue.push(work);
    }
    node.pending = queue;
    if (!(queue instanceof ShedQueue)) return;
    const oldest = node.props.queue?.whenFull === "drop-oldest";
    const limit = node.props.queue?.limit ?? Infinity;
    while (node.queueUnits > limit + 1e-9) {
      const victim = queue.evictLowest(oldest, false);
      if (!victim) break;
      evictQueued(node, victim, node.queueUnits - limit, oldest);
    }
  }

  function splitShed(node: Node, work: Work, kept: number): void {
    const original = work.message;
    const sibling = { ...copy(node, original), attempts: original.attempts, represented: sizeOf(original) - kept };
    work.message = { ...original, represented: kept };
    cutOnce(work.message, sibling, kept, sibling.represented);
    if (work.cohort !== undefined) work.cohort = kept;
    if (work.attempt) work.attempt.message = work.message;
    // As with half-open probes, the retained branch determines the caller cohort's one outcome.
    // The refused sibling cannot settle it before its admitted requests finish.
    if (original.returnCall !== undefined && work.via) {
      const call = calls.get(original.returnCall),
        branch = call?.branches.get(work.via.id);
      if (
        call &&
        !call.attempt.outcome &&
        branch?.state === "sent" &&
        !branch.received &&
        (branch.attempt ?? 1) === (original.callAttempt ?? 1)
      ) {
        creditRoute(work.message, original);
        branch.represented = kept;
        const deadline = branch.deadlineEvent === undefined ? undefined : logicalIndices.get(branch.deadlineEvent);
        if (deadline !== undefined) logical[deadline].represented = kept;
        work.via.calls.failed += dotsOf(sibling);
        refusedPart(call, work.via, sibling, "shed");
        if (branch.breakerPermit && work.via.breaker) {
          const permit = { ...branch.breakerPermit, units: sizeOf(sibling) };
          breakerRecord(
            work.via.breaker.state,
            work.via.breaker.policy,
            time,
            "shed",
            time - (branch.attemptStartedAt ?? time),
            permit,
          );
          branch.breakerPermit.units -= permit.units;
        }
      }
      sibling.returnCall = undefined;
      sibling.request = undefined;
      sibling.routeCohort = undefined;
    }
    shedWork(node, { message: sibling, via: work.via, remaining: 0 }, "shed: queue full");
  }

  /**
   * The throttle split: this work keeps the admitted partial dot, and a sibling partial dot of the refused
   * requests is rejected at the same instant. The sibling has no delivery of its own: the admitted part keeps
   * the dot's broker slot, and a redelivery carries only the admitted part.
   */
  function splitDot(node: Node, work: Work, admitted: number, refused: number): void {
    const sibling: Message = { ...copy(node, work.message), attempts: work.message.attempts, represented: refused };
    work.message = { ...work.message, represented: admitted };
    cutOnce(work.message, sibling, admitted, refused);
    if (work.cohort !== undefined) work.cohort = admitted;
    if (work.attempt) work.attempt.message = work.message;
    // The refused part leaves the broker's counters now, as scale 1 acknowledges a rejected delivery.
    if (work.delivery) {
      const d = work.delivery,
        units = Math.min(d.units, dotsOf(sibling));
      d.units -= units;
      if (d.reader) d.reader.active = settled(d.reader.active - units);
      d.group.active = settled(d.group.active - units);
      d.group.activeByNode[d.edge.to.id] = settled((d.group.activeByNode[d.edge.to.id] ?? units) - units);
    }
    rejectAdmission(node, { message: sibling, via: work.via, remaining: 0, route: work.route }, "concurrency");
  }

  /** A split needs every part to settle on its own: no caller awaits this dot's one reply, and no CPU is sized. */
  const splittable = (work: Work) =>
    work.message.returnCall === undefined &&
    work.cpuRemaining === undefined &&
    work.cpuParts === undefined &&
    work.replica === undefined;

  /** p4-w3: this delivery waits at the component for a concurrent call, where a pushed request is refused. */
  const waitsForRoom = (node: Node, work: Work) =>
    !!node.props.admission?.holds &&
    !!work.delivery &&
    !work.lease &&
    !work.continuation &&
    !work.recoveryCapacity &&
    // A retry in place asks for its call once its backoff is over (retryFits).
    work.retryAdmissionAt === undefined;

  const callRoomAt = (node: Node, work: Work) => {
    const policy = node.props.admission!;
    return admissionRoom(admission, node.id, policy, work.via?.endpointId, admissionSlots(policy, node.activeReplicas));
  };
  const rateRoomAt = (node: Node, work: Work) =>
    rateRoom(admission, node.id, node.props.admission!, work.via?.endpointId, time, work.route?.quotas);

  /** A log keeps its order: its reader waits for the rate budget too, where another broker's delivery goes back. */
  const readsLog = (work: Work) => !!work.delivery?.broker.props.broker?.partitioned;

  /** p4-w3: a delivery is cut between real requests, never through one: a part of a request is no request. */
  const wholeSplit = (size: number, room: number) =>
    throttleSplit(size, room + 1e-9 >= size ? room : Math.floor(room + 1e-9));

  /** This work keeps `kept` real requests of its delivery; the rest becomes a delivery of its own. */
  function splitDelivery(node: Node, work: Work, kept: number): Work {
    const delivery = work.delivery!,
      rest = sizeOf(work.message) - kept;
    // Its broker counts it by the scale it was handed over at, whatever the scale is now.
    const units = settled((delivery.units * rest) / (kept + rest));
    const message: Message = { ...copy(node, work.message), attempts: work.message.attempts, represented: rest };
    work.message = { ...work.message, represented: kept };
    cutOnce(work.message, message, kept, rest);
    if (work.cohort !== undefined) work.cohort = kept;
    if (work.attempt) work.attempt.message = work.message;
    const sibling = Object.assign(createWork(message, work.remaining), work, {
      message,
      attempt: undefined,
      cohort: undefined,
      delivery: {
        ...delivery,
        units,
        original: { ...delivery.original, id: message.id, represented: rest },
      },
    });
    delivery.units = settled(delivery.units - units);
    if (work.lane !== undefined) {
      sibling.lane = Math.max(0, work.lane - kept);
      work.lane = Math.min(work.lane, kept);
    } else if (work.held) {
      const { heldByNode } = delivery.group;
      heldByNode.set(node.id, (heldByNode.get(node.id) ?? 0) + 1);
    }
    return sibling;
  }

  /**
   * Whether a waiting delivery can be admitted now. A sampled dot larger than the room is admitted in part, as scale 1
   * admits some of a burst, and what's left keeps its place in front of the node's queue.
   */
  function fitDelivery(node: Node, work: Work): boolean {
    const size = executionCohort(work);
    const rate = readsLog(work) ? rateRoomAt(node, work) : undefined;
    const room = Math.min(
      callRoomAt(node, work),
      work.lane ?? Infinity,
      // One request larger than a full budget never fits: it's refused, rather than hold up the log for good.
      rate && rate.most + 1e-9 >= 1 ? rate.room : Infinity,
    );
    const fit = wholeSplit(size, room);
    if (!fit) {
      if (rate) claim(node, work);
      return false;
    }
    if (!fit.refused || !splittable(work)) return true;
    const queued = node.pending.peek() === work;
    if (queued) dequeue(node, node.pending);
    const rest = splitDelivery(node, work, fit.admitted);
    if (rest.lane !== undefined && rest.lane + 1e-9 < Math.min(1, sizeOf(rest.message))) {
      // No partition of its own is free for it: it waits for one, before the group's next.
      release(rest);
      if (hold(rest.delivery!.group, node, rest)) queueFirst(node, rest);
      else stage(rest.delivery!.group, node, rest, true);
    } else queueFirst(node, rest);
    if (queued) queueFirst(node, work);
    return true;
  }

  /** Its share of the budgets it has in common with others is kept while it waits, or until it's delivered again. */
  const claim = (node: Node, work: Work, awayMs = 0) =>
    setAside(
      admission,
      node.id,
      node.props.admission!,
      work.via?.endpointId,
      work.route?.quotas,
      sizeOf(work.message),
      time + awayMs + 1000,
    );

  /** Back in front of the node's queue. Only managed components (p4-w3) do this, whose queue is a plain one. */
  function queueFirst(node: Node, work: Work): void {
    if (LUCK) opts.paths?.mark(node, work, "queue", time);
    work.queuedAt ??= time;
    node.pendingUnits += work.queuedUnits = dotsOf(work.message);
    (node.pending as Deque<Work>).unshift(work);
  }

  /** Resources for a waiting delivery with room for its calls. What the rate budget doesn't cover is refused then. */
  function startWaiting(node: Node, work: Work): boolean {
    const credit = node.fleet?.memoryCredit;
    if (!startResources(node, work)) return false;
    const { room, reason } = rateRoomAt(node, work);
    const fit = wholeSplit(executionCohort(work), room);
    if (!fit?.refused || work.message.returnCall !== undefined) return true;
    // Sized again for the requests that stay: nothing has run yet.
    endResources(node, work);
    work.cpuRemaining = undefined;
    if (node.fleet) node.fleet.memoryCredit = credit!;
    rejectAdmission(node, splitDelivery(node, work, fit.admitted), reason!);
    return startResources(node, work);
  }

  /** Its last call is over: retries that wait must not keep each other out after a limit is lowered. */
  function endCall(work: Work): void {
    endThreadAdmission(work);
    releaseAdmission(admission, work.lease);
    work.lease = undefined;
  }

  /** A delivery between two attempts lost its thread (an outage, a lower limit): it queues for one, without a call. */
  function requeue(node: Node, work: Work): void {
    if (node.props.admission?.holds && work.delivery && work.retryAdmissionAt !== undefined) endCall(work);
    if (LUCK) opts.paths?.mark(node, work, "queue", time);
    admit(node, work);
  }

  /**
   * No room for its next attempt: it waits in front of the queue as a first one does. It gives its thread up, which
   * work that has its call may be waiting for.
   */
  function retryLater(node: Node, work: Work): void {
    retireThread(node, work, true);
    endResources(node, work);
    wakeDelivery(work);
    work.slotted = work.retained = false;
    work.retryAdmissionAt = work.cpuBackoffUntil = undefined;
    work.waitRemaining = 0;
    work.remaining = latency(node, work.message);
    work.admissibleActive = node.activeMs;
    queueFirst(node, work);
  }

  /** p4-w3: a delivery retried in place asks for a new call, and waits for one as a first attempt does. */
  function retryFits(node: Node, work: Work): boolean {
    if (!node.props.admission?.holds || !work.delivery) return true;
    const size = executionCohort(work);
    if (!ledger.get(work.requestLease)) {
      endCall(work);
      if (callRoomAt(node, work) + 1e-9 < Math.min(1, size)) return false;
    }
    const rate = readsLog(work) ? rateRoomAt(node, work) : undefined;
    return !rate || rate.room + 1e-9 >= size || rate.most + 1e-9 < Math.max(1, size);
  }

  function reserveAdmission(node: Node, work: Work, split = false): boolean {
    const policy = node.props.admission;
    if (!policy) return true;
    const retainedRequest = ledger.get<Group>(work.requestLease);
    const retainedThread = ledger.get<Group>(work.thread);
    endThreadAdmission(work);
    releaseAdmission(admission, work.lease);
    work.lease = undefined;
    const outcome = attemptAdmission(
      admission,
      node.id,
      policy,
      work.via?.endpointId,
      planning,
      time,
      executionCohort(work),
      admissionSlots(policy, node.activeReplicas),
      work.route?.quotas,
      // A dot keeps its size when the scale is lowered, so a waiting delivery can still be larger than the room.
      (scale > 1 && (node.waits || node.callTarget) && node.role === "processor") ||
        ((scale > 1 || executionCohort(work) > 1) && waitsForRoom(node, work)),
      retainedRequest
        ? {
            request: { ...retainedRequest, keys: retainedRequest.keys ?? [] },
            thread: retainedThread ? { ...retainedThread, keys: retainedThread.keys ?? [] } : undefined,
          }
        : undefined,
      waits() && (node.fleet || usesLedger(node))
        ? Math.max(
            slots(node) -
              executionOccupancy(node) +
              (retainedThread?.weight ?? 0) +
              (!callerReservations(node) && work.replica !== undefined ? 1 : 0),
            // p4-w3: a retry in place goes on in the thread it still has, also above a limit lowered meanwhile. Sent to
            // the queue with it, several would keep each other waiting for good.
            policy.holds && work.delivery ? (retainedThread?.weight ?? 0) : -Infinity,
          )
        : Infinity,
      split && splittable(work),
    );
    if ("rejected" in outcome) {
      if (outcome.waiting) {
        endResources(node, work);
        if (LUCK) opts.paths?.mark(node, work, "queue", time);
        admit(node, work);
        return false;
      }
      rejectAdmission(node, work, outcome.rejected);
      return false;
    }
    if (outcome.refused) splitDot(node, work, outcome.leases.request.represented, outcome.refused);
    const leases = outcome.leases;
    work.lease = leases.request;
    work.threadLease = leases.thread;
    if (retainedRequest) {
      retainedRequest.keys = leases.request.keys;
      work.lease = undefined;
      if (retainedThread) {
        retainedThread.keys = leases.thread.keys;
        work.threadLease = undefined;
      }
    }
    work.errorRate = outcome.errorRate;
    if (outcome.latencyMs !== undefined)
      work.remaining =
        outcome.latencyMs *
        (node.slowFactor ?? 1) *
        (1 +
          ((LUCK && opts.luck ? opts.luck.draw(work.message, node.id, "time") : random()) * 2 - 1) * node.props.jitter);
    if (ledger.get<Group>(work.thread)) work.workSegment = true;
    return true;
  }

  /**
   * Work that ended on arrival and is retried in place took a free slot (canRetain); the others went back to the broker.
   * It joins the work in progress, or it would hold its thread for good. False: it didn't, or has to wait for room.
   */
  function keepRetained(node: Node, work: Work): boolean {
    if (!work.retained) return false;
    const started = startResources(node, work);
    if (started) {
      work.workedAt = time;
      work.slotted = true;
    }
    scheduleWork(node, work, started ? "working" : "pending");
    return started;
  }

  function arrive(node: Node, work: Work): void {
    if (LUCK) {
      opts.luck?.arrived(work.message, node.id, time, work.via?.id);
      opts.paths?.arrived(node, work, calls.get(work.message.returnCall!), time);
    }
    if (waits() && work.via?.sync) work.responseAt ??= time;
    work.admissibleActive = node.activeMs;
    // Pushed requests (not broker deliveries) for request-rate scalers; real units.
    if (node.fleet && !work.delivery) node.fleet.arrivals += sizeOf(work.message);
    if (node.status === "down") {
      finish(node, work);
      if (keepRetained(node, work)) startAttempt(node, work);
      return;
    }
    // A router with a table matches the address first: a refusal or a deny rule ends the request here, before any
    // admission bucket or service time is spent.
    if (node.table && !work.route && !routeOnArrival(node, work)) return;
    if (node.cache && !work.cache) {
      work.cacheOwner = node.cache;
      work.cacheAt = time;
      work.cache = cacheRuntime!.lookup(
        node.cache,
        work.message.type,
        work.message.request,
        !!work.via?.sync,
        time,
        sizeOf(work.message),
        ...(LUCK && opts.luck
          ? [(what: LuckKind, rule: string) => opts.luck!.draw(work.message, JSON.stringify([node.id, rule]), what)]
          : []),
      );
      if (work.via?.asideLookup) work.cache.aside = true;
      if (work.message.family.trace) step(work.message, "cache", node.id, { cache: cacheTrace(node, work) });
    }
    if (node.props.admission) {
      const group = work.delivery?.group;
      if (group && !work.held && !hold(group, node, work)) {
        stage(group, node, work);
        return;
      }
      if (waitsForRoom(node, work)) {
        // Nothing is split or charged before it can start; behind others, it waits for the node's next turn.
        scheduleWork(node, work, "pending");
        if (node.pending.length === 1) admitPending(node);
        return;
      }
      if (!reserveAdmission(node, work, true)) return;
      if (node.status === "paused") scheduleWork(node, work, "pending");
      else if (work.remaining <= 0 && !node.props.resources?.cpuMsPerMessage) {
        startAttempt(node, work);
        finish(node, work);
        keepRetained(node, work);
      } else {
        if (!startResources(node, work)) {
          scheduleWork(node, work, "pending");
          return;
        }
        work.workedAt = time;
        startAttempt(node, work);
        scheduleWork(node, work, "working");
        work.slotted = true;
        if (work.message.family.trace) step(work.message, "start", node.id);
      }
      return;
    }
    // Pausing a broker stops consumers pulling, not publishers appending to its log.
    if (isBroker(node)) {
      finish(node, work);
      return;
    }
    if (node.status === "paused") {
      if (node.props.queue && !work.delivery) admitPushed(node, work);
      else admit(node, work);
      return;
    }
    if (node.role === "source" || node.role === "sink" || node.role === "none") {
      finish(node, work);
    } else if (node.props.queue && !work.delivery) admitPushed(node, work);
    else admit(node, work);
  }

  /**
   * The router's choice for an arriving request (research §3): first matching rule, else Default, else 404. Only the
   * chosen action's positive-weight targets that pass the connection's filters are eligible; a matched rule is
   * final, so filtering never falls through to a later rule or Default. One seeded draw from the action's own
   * stream picks among them. False when the request ended here (refused, or a deny rule).
   */
  function routeOnArrival(node: Node, work: Work): boolean {
    const message = work.message;
    const choice = chooseAction(node.table!, message.request, !!work.via?.sync);
    if ("legacy" in choice) return true;
    if ("reject" in choice) {
      refuse(node, work, choice.reject, "no-route", 404);
      return false;
    }
    const { action, rule } = choice;
    const { eligible, weights } = forwardingTargets(
      action.targets,
      (id) => node.targets.get(id),
      (edge) => accepts(edge, message),
    );
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (!eligible.length) {
      refuse(node, work, "route-no-eligible-target", "no-route", 404, rule);
      return false;
    }
    let index = 0;
    if (eligible.length > 1) {
      const state = node.streams.get(action.key) ?? streamSeed(seed, node.id, action.key);
      const draw = drawStream(state);
      node.streams.set(action.key, draw.state);
      index = pickWeighted(weights, LUCK && opts.luck ? opts.luck.draw(message, node.id, "route") : draw.value);
      if (LUCK) opts.luck?.chose(message, eligible[index].id, true);
    }
    const edge = eligible[index];
    work.route = { edge, rule, weight: weights[index] / total, quotas: node.quotas.get(action.key) ?? [] };
    if (edge.deny) {
      // A deny rule blocks at the sender, as today: blocked on purpose, no admission bucket debited.
      acknowledge(node, work);
      answer(work, true, "success");
      block(message, edge, { rule, weight: work.route.weight, edge: edge.id });
      return false;
    }
    // A router without a P3 policy charges its rule's quotas now; a managed one charges them with its own (atomic).
    if (!node.props.admission && work.route.quotas.length) {
      const refused = attemptQuotas(admission, work.route.quotas, time, sizeOf(message));
      if (refused) {
        refuse(node, work, refused, "quota", 429, rule);
        return false;
      }
    }
    return true;
  }

  /**
   * A router refuses a request: counted once as rejected (never dropped, failed or blocked), with its reason and
   * route, a visual refused reply where the request edge has replies, and the branch ends (lineage released).
   */
  function refuse(
    node: Node,
    work: Work,
    reason: string,
    kind: OutcomeKind,
    legacyCode: number | undefined,
    rule?: string,
  ): void {
    if (waits()) {
      const a = attempt(node, work);
      if (!commitAttempt(a, kind, legacyCode)) return;
    }
    const message = work.message;
    const units = dotsOf(message);
    node.rejected += units;
    node.rejectionReasons[reason] = (node.rejectionReasons[reason] ?? 0) + units;
    const key = message.request?.id ?? "";
    node.routeRejections[key] = (node.routeRejections[key] ?? 0) + units;
    if (message.request) countRoute(message.request).rejected += units;
    log("reject", node, message, reason);
    if (handBack(node, work, reason, rule === undefined ? undefined : { rule })) return;
    acknowledge(node, work);
    answer(work, false, undefined, legacyCode);
    gone(node, message, "reject", reason, rule === undefined ? undefined : { rule });
  }

  /** The route an injected message carries: the injection's explicit one, else the source's mix (weighted deficit). */
  function injectedRoute(node: Node, explicit: CompiledRoute | undefined): CompiledRoute | undefined {
    if (explicit || !node.mix) return explicit;
    const index = nextByDeficit(node.mix.proportions, node.mixDeficit);
    return index < 0 ? undefined : node.mix.routes[index];
  }

  function emit(node: Node, type: string, injected: boolean, route?: CompiledRoute): void {
    if (!TEST_ORACLES || cohort === 1) return emitOne(node, type, injected, route);
    const dots = (cohortDots.get(node) ?? 0) + 1;
    cohortDots.set(node, dots);
    const real = Math.floor(dots * cohort + 1e-9) - Math.floor((dots - 1) * cohort + 1e-9);
    for (let i = 0; i < real; i++) emitOne(node, type, injected, route);
  }

  function emitOne(node: Node, type: string, injected: boolean, route?: CompiledRoute): void {
    spend();
    const id = nextMessage++;
    const message: Message = {
      id,
      type,
      color: messageColor(type),
      attempts: 0,
      workMs: 0,
      travelMs: 0,
      family: { root: id, alive: 1, parked: 0, bornAt: time },
    };
    if (TEST_ORACLES && injected && opts.injectRepresented) message.represented = opts.injectRepresented;
    if (route) {
      message.request = route;
      countRoute(route).sent += dotsOf(message);
    }
    if (notes) message.once = { size: sizeOf(message) };
    inSystem++;
    if (LUCK && opts.luck) message.family.origin = opts.luck.born(message.family, node.id, type, time, route?.id);
    lineage.born(message.family, type, node.id, route?.id);
    if (injected) log("inject", node, message);
    arrive(node, createWork(message, latency(node, message), undefined, undefined, injected));
  }
  function admitPending(node: Node): void {
    if (!node.pending.length && !node.resume.length && !node.takeovers.length) {
      if (LUCK && node.staged) opts.paths?.turn(node);
      return;
    }
    // Managed components take the calls and budgets they may share in turn, once the tick's work is done (takeTurns).
    if (turns && node.props.admission?.holds) {
      turns.add(node);
      return;
    }
    node.admissionDirty = true;
    // A thread-tail release can call back here from finish(). Let the normal
    // post-work admission phase handle it after working has been compacted.
    if (node.admitting || advancingWork === node) return;
    node.admitting = true;
    try {
      do {
        node.admissionDirty = false;
        admitPendingPass(node);
      } while (node.admissionDirty);
    } finally {
      node.admitting = false;
    }
    if (LUCK) opts.paths?.turn(node);
  }

  /** The one that started a delivery longest ago comes first. */
  function takeTurns(): void {
    const waiting = [...(turns ?? [])].sort((a, b) => (a.startedAt ?? -1) - (b.startedAt ?? -1));
    turns = undefined;
    waiting.forEach(admitPending);
  }

  function admitPendingPass(node: Node): void {
    const limit = node.role === "gateway" ? ceiling(node) : Infinity;
    if (node.status !== "paused" && !held(node)) {
      if (node.takeovers.length) {
        const finished = new Set<Work>();
        const takeovers = node.takeovers;
        node.takeovers = [];
        for (const work of takeovers) {
          if (!work.resumeAtAdmission) continue;
          const f = node.fleet;
          const expired = f && executionGraceDeadline(node, work) <= time;
          if (node.status === "down" || expired) {
            work.resumeAtAdmission = false;
            cancelCpu(work);
            settleWork(node, work, ended(node), false);
            work.slotted = false;
            endResources(node, work);
            continue;
          }
          if (node.status === "up" && !ledger.get(work.thread)) {
            work.slotted = false;
            endResources(node, work);
            work.admissibleActive = node.activeMs;
            wakeDelivery(work);
            requeue(node, work);
            continue;
          }
          scheduleWork(node, work, "working");
          startAttempt(node, work);
          work.workedAt = time;
          if (work.remaining <= 0 && !(work.logicalCpuRemaining ?? work.cpuRemaining ?? 0)) {
            finish(node, work);
            if (!work.retained) {
              finished.add(work);
              if (work.waitingCall === undefined) {
                work.slotted = false;
                endResources(node, work);
              }
            }
          }
        }
        if (finished.size) {
          node.working = node.working.filter((work) => !finished.has(work));
          recountWorking(node);
        }
      }
      // p4-w3: a delivery without room lets those that can start go first, and keeps its place. An endpoint with no
      // call free stops only its own, a log's record all of its group's after it, and no execution slot all but
      // the work that already has its call.
      const holds = node.props.admission?.holds;
      const passed: Work[] = [];
      const blocked = new Set<unknown>();
      let ownedOnly = false;
      while ((node.resume.length && !ownedOnly) || node.pending.length) {
        // Brokers without consumers retain their messages until a new diagram is loaded.
        if (isBroker(node) && !node.groups.length) break;
        // A paused arrival can already own the execution keys a continuation
        // needs after a shrink. Let that admitted owner run and release them;
        // prioritizing the unreserved continuation would deadlock both queues.
        const admittedPending = node.pending.peek()?.threadLease;
        const resume = node.resume.peek();
        const queue =
          resume && !ownedOnly && !(admittedPending && !resume.threadLease && !ledger.get(resume.thread))
            ? node.resume
            : node.pending;
        const back = queue === node.pending && node.props.queue?.order === "lifo";
        const next = (back ? queue.peekBack() : queue.peek())!;
        if (ownedOnly && !next.threadLease) {
          passed.push(dequeue(node, queue));
          continue;
        }
        if (
          queue === node.pending &&
          queueEligible(next) &&
          next.queuedAt !== undefined &&
          node.props.queue?.maxWaitMs !== undefined &&
          time - next.queuedAt > node.props.queue.maxWaitMs
        ) {
          shedWork(node, dequeue(node, queue, back), "shed: waited too long");
          continue;
        }
        // Admission needs room for at least min(1, N) real units of the next cohort.
        if (
          node.status !== "down" &&
          !(node.fleet || usesLedger(node)
            ? waits()
              ? slots(node) - executionOccupancy(node) + 1e-9 >= Math.min(1, executionCohort(next))
              : executionOccupancy(node) < slots(node)
            : threadOccupancy(node) < slots(node))
        )
          break;
        const waiting = node.status === "up" && waitsForRoom(node, next);
        if (waiting) {
          const endpoint = next.via?.endpointId ?? "",
            reader = readsLog(next) ? next.delivery!.group : next;
          if (!blocked.has(endpoint) && callRoomAt(node, next) + 1e-9 < Math.min(1, executionCohort(next)))
            blocked.add(endpoint);
          if (blocked.has(endpoint) || blocked.has(reader) || !fitDelivery(node, next)) {
            blocked.add(reader);
            passed.push(dequeue(node, queue));
            continue;
          }
        }
        if (
          node.status === "up" &&
          ((!waits() && !node.props.admission && node.role === "processor" && scale > 1 && node.props.latencyMs > 0) ||
            limit < Infinity)
        ) {
          // A ceiling paces real messages: a partial dot spends only its own share of a dot's credit.
          const units = dotsOf(next.message);
          if (node.serviceCredit < units - 1e-9) break;
          node.serviceCredit -= units;
        }
        const recovering = !!next.recoveryCapacity;
        if (next.continuation && !recovering && node.props.admission && !next.threadLease && node.status === "up") {
          const policy = node.props.admission;
          next.threadLease = reserveContinuation(
            admission,
            node.id,
            policy,
            sizeOf(next.message),
            slots(node),
            // A broker's part keeps its real size across a scale change: at scale 1 it may still be larger than the
            // node's slots, and it resumes on a partial grant as it would at a sampling scale (never stuck in resume).
            scale > 1 || sizeOf(next.message) > 1 + 1e-9,
            ledger.get<Group>(next.requestLease) ?? next.lease,
          );
          if (!next.threadLease) {
            if (!holds) break;
            ownedOnly = true;
            continue;
          }
        }
        if (node.status === "up" && !(waiting ? startWaiting(node, next) : startResources(node, next))) {
          if (!holds || ownedOnly) break;
          ownedOnly = true;
          continue;
        }
        if (recovering && node.status === "up" && !reacquireCapacity(node, next)) {
          endResources(node, next);
          break;
        }
        const work = dequeue(node, queue, back);
        if (work.continuation) wakeDelivery(work);
        if (
          !work.continuation &&
          !recovering &&
          node.props.admission &&
          !work.lease &&
          !(holds && work.delivery && work.retryAdmissionAt !== undefined) &&
          node.status === "up" &&
          !reserveAdmission(node, work, true)
        ) {
          endResources(node, work);
          continue;
        }
        if (waiting) node.startedAt = time;
        startAttempt(node, work);
        if (
          node.status === "down" ||
          (work.remaining <= 0 && !node.props.resources?.cpuMsPerMessage) ||
          isBroker(node) ||
          node.role === "source"
        ) {
          finish(node, work);
          if (work.retained) {
            if (!keepRetained(node, work)) break;
          } else if (work.waitingCall === undefined) endResources(node, work);
        } else {
          work.workedAt = time;
          scheduleWork(node, work, "working");
          work.slotted = true;
          if (work.message.family.trace) step(work.message, "start", node.id);
        }
      }
      while (passed.length) queueFirst(node, passed.pop()!);
    }
  }

  /**
   * p4-w3: a log's reader that lost its last partition hands back what it hasn't started. The records are read again
   * by whoever has the partition now, before anything newer; without this they'd wait for good.
   */
  function handOver(log: Node): void {
    if (!keepsRefused || !log.props.broker?.partitioned) return;
    for (const group of log.groups)
      for (const id of group.spare) {
        const node = nodes.get(id)!,
          staged = group.staged.get(id);
        if (group.drainOwners.get(id) || !(group.heldByNode.get(id) || staged?.length)) continue;
        const back: Work[] = [];
        for (let left = node.pending.length; left > 0; left--) {
          const work = dequeue(node, node.pending);
          if (work.delivery?.group === group && !work.lease && !work.continuation && !work.recoveryCapacity)
            back.push(work);
          else enqueue(node, work);
        }
        while (staged?.length) {
          const work = staged.shift()!;
          node.stagedUnits = --node.staged ? node.stagedUnits - work.queuedUnits! : 0;
          back.push(work);
        }
        giveBack(
          log,
          group,
          back.reverse().map((work) => {
            const { attempts, represented, workMs, travelMs, requested } = work.message;
            const original = work.delivery!.original;
            finishResident(node, work);
            release(work);
            settleDelivery(work.delivery!);
            return { ...original, attempts, represented, workMs, travelMs, requested };
          }),
        );
      }
  }

  function admitIncoming(): void {
    while (injections.length && injections[0].due <= time + 1e-8) {
      const batch = unschedule();
      emit(batch.node, batch.type, true, injectedRoute(batch.node, batch.route));
      if (++batch.index < batch.count) {
        batch.due = batch.start + batch.index * batch.interval;
        schedule(batch);
      }
    }
    if (traffic && !engine.trafficLimit())
      for (const node of nodes.values()) {
        if (node.role !== "source" || node.status !== "up") continue;
        if (node.mix) {
          emitMix(node, node.mix);
          continue;
        }
        node.trafficCredit += (node.props.ratePerSec * STEP) / (1000 * scale * cohort);
        const count = Math.min(SOURCE_VOLUME_CAP - sourceEmitted, Math.floor(node.trafficCredit + 1e-10));
        node.trafficCredit -= count;
        sourceEmitted += count;
        if (sourceEmitted === SOURCE_VOLUME_CAP && count)
          log("status", node, undefined, "continuous traffic budget reached; restart to continue");
        for (let i = 0; i < count; i++) emit(node, node.props.messageType, false);
      }
    drainLogical();
    while (echoExpiries.length && echoExpiries[0].end <= time) {
      const expiry = popDue(echoExpiries);
      echoByTime.delete(expiry.end);
      for (const [edge, count] of expiry.counts) edge.active -= count;
      for (const trip of expiry.held ?? []) landed(trip, 1);
    }
    while (trips.length && trips[0].end <= time) {
      const trip = popDue(trips);
      drawnTrips.delete(trip.id);
      if (trip.drawn) drawn--;
      if (trip.held) landed(trip, trip.echo ? 1 : -1);
      else trip.edge.active--;
      if (trip.echo) continue;
      if (trip.kind === "retry") returned(trip);
      else if (trip.kind !== "reply") {
        trip.edge.delivered += dotsOf(trip.message);
        arrived(trip.edge.to, trip.message);
        if (cut(trip.edge)) {
          if (trip.delivery) returned(trip);
          else cutPush(trip.edge, trip.message);
          continue;
        }
        log("deliver", trip.edge.to, trip.message);
        lineage.arrived(trip.message, trip.edge.to.id, trip.edge.id);
        arrive(trip.edge.to, createWork(trip.message, latency(trip.edge.to, trip.message), trip.edge, trip.delivery));
      }
    }
  }

  /**
   * A source's mix: each route earns its own fractional credit in simulation time (a share of the source's rate, or
   * its own rate), so rare routes still emit on schedule and every route's count stays within one dot of its rate.
   * Equal-time emissions go in mix order. Each dot is one route: a dot never mixes addresses.
   */
  function emitMix(node: Node, mix: CompiledMix): void {
    for (let i = 0; i < mix.routes.length; i++) {
      const rate = mix.mode === "shares" ? node.props.ratePerSec * mix.values[i] : mix.values[i];
      node.mixCredit[i] += (rate * STEP) / (1000 * scale * cohort);
      const count = Math.min(SOURCE_VOLUME_CAP - sourceEmitted, Math.floor(node.mixCredit[i] + 1e-10));
      node.mixCredit[i] -= count;
      sourceEmitted += count;
      if (sourceEmitted === SOURCE_VOLUME_CAP && count)
        log("status", node, undefined, "continuous traffic budget reached; restart to continue");
      for (let k = 0; k < count; k++) emit(node, node.props.messageType, false, mix.routes[i]);
    }
  }

  function tick(): void {
    time += STEP;
    if (keepsRefused) turns = new Set();
    for (const node of nodes.values()) {
      if (node.status !== "up" || held(node)) continue;
      node.activeMs += STEP;
    }
    const fleetChanges = new Set<string>();
    advanceFleets(fleetChanges);
    if (fleetChanges.size) assignReplicas(fleetChanges);
    let resourceClock = false;
    for (const node of nodes.values())
      if (node.fleet) {
        resourceClock = true;
        break;
      }
    // Settle due turnovers before this tick's arrivals, so a node that admits on arrival sees the
    // capacity its cohorts released. At scale 1 nothing is ever due (whole weights release at once).
    earlyPoolWakes = new Set();
    releasingEarly = true;
    if (ledger.state.owners.size) for (const node of nodes.values()) ledger.releaseDue(node.id, node.activeMs);
    releasingEarly = false;
    incomingBeforeReleases = !resourceClock;
    if (!resourceClock) {
      admitIncoming();
      incomingAt = time;
    }

    for (const node of nodes.values()) {
      node.cpuTick =
        TEST_ORACLES && opts.verifyResources && node.fleet
          ? {
              before: node.fleet.totalCpu,
              capacityMs:
                node.fleet.ready + node.fleet.draining === 0
                  ? 0
                  : ((node.props.resources!.cpuLimitMilli ?? node.props.resources!.availableCpuMilli ?? Infinity) /
                      1000) *
                    STEP *
                    (node.fleet.ready + node.fleet.draining),
              charges: [],
            }
          : undefined;
      // Pre-W1 processors use service pacing; W1 turnover belongs to the ledger.
      if (
        !waits() &&
        !node.props.admission &&
        node.role === "processor" &&
        scale > 1 &&
        node.props.latencyMs > 0 &&
        node.status === "up"
      ) {
        node.serviceCredit = Math.min(
          Math.max(1, slots(node) / scale),
          node.serviceCredit +
            (slots(node) * STEP) /
              (node.props.latencyMs * (node.rollout ? requireScalingRuntime().rollout.pace(node.rollout) : 1) * scale),
        );
      }
      // A network device admits at most its ceiling: real messages/s, in sampled dots.
      const limit = node.role === "gateway" ? ceiling(node) : Infinity;
      if (limit < Infinity && node.status === "up" && !held(node)) {
        const perTick = (limit * STEP) / (1000 * scale);
        // Room for a whole message plus a tick's worth: fractions carry over, and idle time banks no burst.
        node.serviceCredit = Math.min(1 + perTick, node.serviceCredit + perTick);
      }
      if (node.status !== "paused" && !held(node)) {
        const f = node.fleet,
          r = node.props.resources;
        // Read current fleet/props, rather than caching mutable resource presence: live edits
        // and restored nodes take effect immediately. No scratch or tail callbacks when inactive.
        const cpu = (f && r) || node.cpuTail.size ? prepareCpu(node) : undefined;
        const cpuBudgets = cpu?.[0];
        let keep = 0;
        advancingWork = node;
        try {
          for (const work of node.working) {
            if (node.status === "up" && callerReservations(node) && !ledger.get(work.thread)) {
              work.slotted = false;
              endResources(node, work);
              work.admissibleActive = node.activeMs;
              wakeDelivery(work);
              requeue(node, work);
              continue;
            }
            if (work.retryAdmissionAt !== undefined && time >= work.retryAdmissionAt && node.status === "up") {
              if (!retryFits(node, work)) {
                if (ledger.get(work.requestLease)) {
                  work.workedAt = time;
                  node.working[keep++] = work;
                } else retryLater(node, work);
                continue;
              }
              work.retryAdmissionAt = undefined;
              work.waitRemaining = 0;
              work.workedAt = time;
              work.retained = false;
              work.remaining = latency(node, work.message) * (work.version?.factor ?? 1);
              if (!reserveAdmission(node, work)) {
                endResources(node, work);
                work.slotted = false;
                continue;
              }
              if (LUCK) opts.paths?.mark(node, work, "work", time);
            }
            work.remaining -= waits() ? Math.max(0, time - Math.max(work.workedAt ?? time, time - STEP)) : STEP;
            let worked = Math.max(0, time - Math.max(work.workedAt ?? time, time - STEP));
            if (work.waitRemaining) {
              const waiting = Math.min(worked, work.waitRemaining);
              work.waitRemaining -= waiting;
              worked -= waiting;
              if (LUCK && !work.waitRemaining) opts.paths?.mark(node, work, "work", time - worked);
            }
            if (waits() && !work.attempt && !work.waitRemaining) attempt(node, work);
            work.message.workMs += worked;
            work.workedAt = time;
            if (f && r && node.status === "up" && ((work.cpuBackoffUntil ?? 0) <= time || (work.cpuBacklog ?? 0) > 0)) {
              spendCpu(node, work, cpuBudgets);
            }
            const graceExpired = f && executionGraceDeadline(node, work) <= time;
            if (graceExpired) {
              work.retained = false;
              work.slotted = false;
              cancelCpu(work);
              endResources(node, work);
              settleWork(node, work, ended(node), false);
            } else if (
              (work.remaining <= 0 &&
                (node.status === "down" || (work.logicalCpuRemaining ?? work.cpuRemaining ?? 0) <= 1e-8)) ||
              (node.status === "down" &&
                // Only an authored in-place retry keeps its slot through an outage. A log consumer (P4 `skip`) that
                // goes down mid back-off hands the record back to the topic, which keeps it as lag.
                (!work.retained ||
                  (node.props.retry !== "inplace" && work.delivery?.broker.props.deadLetter === "skip")))
            ) {
              work.retained = false;
              finish(node, work);
              if (work.retained) node.working[keep++] = work;
              else if (work.waitingCall === undefined) {
                work.slotted = false;
                endResources(node, work);
              }
            } else node.working[keep++] = work;
          }
          node.working.length = keep;
          recountWorking(node);
        } finally {
          advancingWork = undefined;
        }

        if (cpu) {
          finishCpuTails(node, cpu);
          integrateAndScale(node, cpu, fleetChanges);
        }
      }
      if (!node.fleet) {
        admitPending(node);
        node.admittedAt = time;
      }
    }
    if (fleetChanges.size) assignReplicas(fleetChanges);
    drainLogical();
    for (const node of nodes.values()) if (node.copies && node.status !== "paused") answerCopies(node);
    const poolWakes = earlyPoolWakes;
    earlyPoolWakes = undefined;
    for (const edge of poolWakes) dispatchCalls(edge);
    if (resourceClock) {
      admitIncoming();
      incomingAt = time;
    }
    for (const node of nodes.values())
      if (node.fleet) {
        admitPending(node);
        node.admittedAt = time;
      }
    takeTurns();
    for (const node of nodes.values()) {
      if (isBroker(node)) {
        handOver(node);
        pull(node);
      }
      if (ledger.state.owners.size) ledger.expireCredits(node.id, node.activeMs);
      finishTickMetrics(node);
    }
    if (TEST_ORACLES && opts.verifyResources) {
      const arriving = new Map<Node, Message[]>();
      onTheWay((node, message) => {
        const list = arriving.get(node);
        if (list) list.push(message);
        else arriving.set(node, [message]);
      });
      opts.verifyResources({
        nodes: [...nodes.values()].map((node) => ({
          ...node,
          executionLedger: usesLedger(node),
          working: resourceWork(node),
          pending: queuedWork(node, groupsByConsumer),
          queue: node.pending,
          workQueues: { working: node.working, pending: queuedWork(node, groupsByConsumer), takeovers: node.takeovers },
          arriving: arriving.get(node) ?? [],
        })),
        time,
        scale,
        capacityMultiplier,
        partBudget,
        ledger: ledger.state,
        admission: {
          inFlight: admission.inFlight,
          limits: admissionLimits(admission),
          retainedExcess: admission.retainedExcess,
          leases: [
            ...ledger.state.reservations.values(),
            ...[...nodes.values()].flatMap((node) =>
              [...liveWork(node, groupsByConsumer)].flatMap((work) =>
                [work.lease, work.threadLease].filter((lease): lease is AdmissionLease => !!lease),
              ),
            ),
          ],
        },
      });
    }
    if (TEST_ORACLES && opts.verifyResilience) {
      opts.verifyResilience({
        time,
        inSystem,
        edges,
        queues: [...nodes.values()]
          .filter((n) => n.props.queue)
          .map((n) => ({
            queued: checkedQueued(n),
            accounted: n.queueUnits,
            limit: n.props.queue?.limit,
          })),
        calls: calls.values(),
        logical: logical.concat([...nodes.values()].flatMap((node) => node.inbox ?? [])),
        nodes: nodes.values(),
        budgetDecisions,
        breakerDispatches,
      });
      breakerDispatches = [];
      budgetDecisions = [];
    }
    if (TEST_ORACLES)
      opts.verifyLedger?.({
        time,
        ledger: ledger.state,
        nodes: nodes.values(),
        edges,
        inSystem,
        admissionInFlight: admission.inFlight,
        partBudget,
        logical,
        trips,
      });
    if (TEST_ORACLES && opts.verifyOutcomes) {
      for (const call of calls.values()) outcomeChecks.set(call.attempt.id, call.attempt);
      opts.verifyOutcomes({ time, attempts: [...outcomeChecks.values()] });
      outcomeChecks.clear();
    }
  }

  function refreshSourceRate(): void {
    sourceRate = 0;
    for (const node of nodes.values()) if (node.role === "source") sourceRate += node.props.ratePerSec;
  }

  function reset(): void {
    cohortDots = new Map();
    ledger.state = { reservations: new Map(), owners: new Map(), nextReservation: 1 };
    partBudget = createCpuPartBudget();
    admission = emptyAdmission();
    reconfigureAdmission(
      admission,
      [...nodes.values()].flatMap((n) => (n.props.admission ? [{ id: n.id, policy: n.props.admission }] : [])),
      planning,
      0,
    );
    refreshSourceRate();
    compileCaches();
    time = 0;
    incomingAt = undefined;
    incomingBeforeReleases = false;
    accumulator = 0;
    inSystem = 0;
    drawn = 0;
    nextMessage = 1;
    nextParticle = 1;
    nextInjection = 1;
    trips = [];
    echoExpiries = [];
    echoByTime.clear();
    logical = [];
    logicalIndices.clear();
    calls.clear();
    nextCall = 1;
    nextAttempt = 1;
    if (TEST_ORACLES) outcomeChecks.clear();
    nextLogical = 1;
    drawnTrips.clear();
    sourceEmitted = 0;
    injections.length = 0;
    events.length = 0;
    eventHead = 0;
    randomCalls = 0;
    randomState = mulberry32(seed);
    lineage.reset();
    latencyBudget = createLatencyBudget();
    sinceFault = undefined;
    routeCounts = new Map();
    for (const node of nodes.values())
      if (node.rollout) {
        faults.delete(faultKey(node.rollout.fault));
        node.rollout = undefined;
        node.status = forcedDown(node) ? "down" : node.baseStatus;
      }
    resetNodes();
    assignReplicas(new Set(nodes.keys()));
    for (const node of nodes.values()) arrange(node);
    resetEdges();
  }

  const [
    stage,
    indexGroups,
    readBrokerMetric,
    travelByConsumer,
    refreshGroupLimit,
    assignReplicas,
    admit,
    hold,
    release,
    suspendDelivery,
    wakeDelivery,
    settleDelivery,
    publish,
    returned,
    pull,
    drainStaged,
    arrange,
    giveBack,
    laneDone,
    shareKept,
  ] = createBroker(
    nodes,
    groupsByConsumer,
    metricGroups,
    lineage,
    getScale,
    getCapacityMultiplier,
    (id) => compiled.restricted.has(id),
    dotsOf,
    sizeOf,
    settled,
    threadOccupancy,
    slots,
    (node, edge) => {
      const policy = node.props.admission!;
      return admissionCeiling(admission, node.id, policy, edge.endpointId, admissionSlots(policy, node.activeReplicas));
    },
    scheduleWork,
    enqueue,
    accepts,
    cut,
    processed,
    step,
    gone,
    fanOut,
    copy,
    block,
    log,
    deliver,
    drop,
    travel,
    () => seed,
    (thread) => !!ledger.get(thread),
    ...(LUCK ? [opts.luck] : []),
  );
  const [
    initializeFleet,
    resetController,
    scheduleController,
    executionGraceDeadline,
    reconcileResources,
    spendCpu,
    advanceFleets,
    prepareCpu,
    finishCpuTails,
    integrateAndScale,
  ] = createResources(
    nodes,
    groupsByConsumer,
    ledger,
    getTime,
    getScale,
    getCapacityMultiplier,
    () => seed,
    () => partBudget,
    () => nextLogical++,
    waits,
    callerReservations,
    residentRequests,
    memoryRequests,
    threadOccupancy,
    sizeOf,
    slots,
    readBrokerMetric,
    scheduleLogical,
    scheduleThreadGrace,
    endResources,
    onRollout,
  );
  const [compileCaches, compileNodeRouting, buildNodes, connectNodes, resetNodes, resetEdges, readSettings] =
    createGraph(
      nodes,
      edges,
      faultEdges,
      roleOf,
      () => planning,
      () => routes,
      () => admission,
      getTime,
      getScale,
      () => seed,
      waits,
      retries,
      () => {
        classifies = true;
      },
      () => (cacheRuntime ??= requireCacheRuntime()),
      travelByConsumer,
      initializeFleet,
      log,
    );

  const [checkpoint, restore] = createCheckpoints(
    nodes,
    edges,
    faultEdges,
    () => {
      lineage.shareRecords();
      return [
        nodes,
        partBudget,
        latencyBudget,
        edges,
        trips,
        echoExpiries,
        echoByTime,
        drawnTrips,
        logical,
        logicalIndices,
        ledger.state,
        calls,
        injections,
        events,
        {
          buckets: admission.buckets,
          inFlight: admission.inFlight,
          retainedExcess: admission.retainedExcess,
        },
        lineage.state,
        routeCounts,
        faults,
        // Only the outcome oracle fills this optional slot (Vitest only).
        ...(TEST_ORACLES ? ([outcomeChecks] as const) : ([] as const)),
      ];
    },
    () => [
      time,
      topology,
      incomingAt,
      incomingBeforeReleases,
      accumulator,
      speed,
      traffic,
      sourceRate,
      sourceEmitted,
      drawn,
      nextMessage,
      nextParticle,
      nextInjection,
      nextCall,
      nextAttempt,
      nextLogical,
      inSystem,
      eventHead,
      seed,
      randomCalls,
      scale,
      capacityMultiplier,
      sinceFault,
      classifies,
    ],
    (copy, clock, repair) => {
      partBudget = copy[1];
      latencyBudget = copy[2];
      repair(copy);
      trips = copy[4];
      echoExpiries = copy[5];
      echoByTime = copy[6];
      logical = copy[8];
      logicalIndices = copy[9];
      ledger.state = copy[10];
      calls = copy[11];
      if (TEST_ORACLES) outcomeChecks = copy[18]!;
      drawnTrips = copy[7];
      injections.splice(0, injections.length, ...copy[12]);
      events.splice(0, events.length, ...copy[13]);
      lineage.state = copy[15];
      routeCounts = copy[16];
      faults = copy[17];
      admission = emptyAdmission();
      reconfigureAdmission(
        admission,
        [...nodes.values()].flatMap((n) => (n.props.admission ? [{ id: n.id, policy: n.props.admission }] : [])),
        planning,
        clock[0],
      );
      restoreAdmission(admission, copy[14]);
      [
        time, // The owning topology was checked before installing this state.
        ,
        incomingAt,
        incomingBeforeReleases,
        accumulator,
        speed,
        traffic,
        sourceRate,
        sourceEmitted,
        drawn,
        nextMessage,
        nextParticle,
        nextInjection,
        nextCall,
        nextAttempt,
        nextLogical,
        inSystem,
        eventHead,
        seed,
        randomCalls,
        scale,
        capacityMultiplier,
        sinceFault,
        classifies,
      ] = clock;
      randomState = mulberry32((seed + Math.imul(randomCalls, 0x6d2b79f5)) >>> 0);
      configuration = undefined;
    },
    indexGroups,
    () => topology,
    () => {
      const was = [source, faultIndex, compiled] as const;
      const settings = readSettings();
      return () => {
        [source, faultIndex, compiled] = was;
        settings();
      };
    },
  );

  lineage.setHistory(opts.traceHistory ?? 0);
  const engine: SimEngine = {
    tracer: lineage,
    validateLifecycleActions(actions) {
      if (!revisionAtLeast(planning?.revision, "p3-a1") || !actions.length) return;
      validateAllocationActions(nodes.values(), actions, capacityMultiplier);
    },
    checkpoint,
    restore,
    ...createReadouts(
      nodes,
      faultEdges,
      getTime,
      getScale,
      getCapacityMultiplier,
      waits,
      threadOccupancy,
      () => inSystem,
      () => cacheRuntime,
    ),
    configuration: () =>
      (configuration ??= Object.fromEntries([...nodes].map(([id, node]) => [id, structuredClone(node.rawProps)]))),
    metrics: () => ({ time, inSystem, pendingInjections: injections.length }),
    load(diagram: DiagramFile, startingCacheRates): void {
      assertScaling(diagram);
      if (resourceBudgetExceeded(diagram)) throw new Error(t("autoscaling.budget", { limit: MAX_LIFECYCLE_REPLICAS }));
      source = diagram;
      faultIndex = faultTopology(diagram);
      faults = new Map();
      faultEdges.clear();
      planning = diagram.planning;
      if (diagram.nodes.some((n) => cacheEnabled(planning, n.stencil, roleOf(n.stencil), n.props?.cache))) {
        cacheRuntime = requireCacheRuntime();
      }
      waitsEnabled = revisionAtLeast(planning?.revision, "p3-w1");
      keepsRefused = keepsRefusedDeliveries(planning);
      notes = revisionAtLeast(planning?.revision, "p4-w6");
      classifies = false;
      configuration = undefined;
      topology++;
      nodes.clear();
      edges.length = 0;
      compiled = compileTopology(diagram, roleOf);
      buildNodes(diagram, startingCacheRates);
      if (retries() && [...nodes.values()].some((n) => n.props.queue)) classifies = true;
      routes = compileRoutes(planning);
      connectNodes(diagram, compiled);
      indexGroups();
      traffic = false;
      speed = 1;
      reset();
    },
    extend(added): void {
      if (!JOINS) return;
      assertScaling(added);
      const diagram = {
        ...source,
        nodes: [...source.nodes, ...added.nodes],
        edges: [...source.edges, ...added.edges],
      };
      // Counted with what the components have now, which an edit or an input may have changed since the start.
      const now = [...nodes.values()].map(({ id, rawProps }) => ({ id, props: rawProps }));
      if (resourceBudgetExceeded({ planning, nodes: [...now, ...added.nodes] }, capacityMultiplier))
        throw new LifecycleBudgetError(t("autoscaling.budget", { limit: MAX_LIFECYCLE_REPLICAS }));
      source = diagram;
      faultIndex = faultTopology(diagram);
      const was = compiled;
      compiled = compileTopology(diagram, roleOf);
      configuration = undefined;
      const unread = [...nodes.values()].filter((node) => !node.groups.length);
      buildNodes(added);
      const made = new Set(added.nodes.map(({ id }) => nodes.get(id)!));
      // What is out now is out for who joins it, too.
      for (const fault of faults.values())
        if (fault.kind === "boundary" && fault.down) {
          const { start, end } = faultIndex.ranges.get(fault.boundary)!;
          for (const id of faultIndex.members.slice(start, end)) {
            const node = nodes.get(id)!;
            if (made.has(node)) node.outages.add(fault.boundary);
          }
        }
      const before = edges.length;
      connectNodes(diagram, compiled, made, was);
      indexGroups();
      const lines = edges.slice(before);
      // From here on as `reset` does for all of them.
      const policies = [...made].flatMap(({ id, props }) => (props.admission ? [{ id, policy: props.admission }] : []));
      if (policies.length) reconfigureAdmission(admission, policies, planning, time);
      for (const node of made) {
        if (node.outages.size) node.status = "down";
        if (retries() && node.props.queue) classifies = true;
      }
      resetNodes(made);
      assignReplicas(new Set([...made, ...lines.flatMap(({ from, to }) => [from, to])].map(({ id }) => id)));
      for (const node of new Set([...made, ...lines.map(({ from }) => from)])) arrange(node);
      resetEdges(lines);
      for (const node of unread)
        if (node.groups.length) {
          const kept: Work[] = [];
          while (node.pending.length) kept.push(dequeue(node, node.pending));
          shareKept(node, kept);
        }
    },
    step(dtMs: number): void {
      if (!Number.isFinite(dtMs) || dtMs <= 0) return;
      accumulator += dtMs * speed;
      const steps = Math.floor((accumulator + 1e-8) / STEP);
      accumulator = Math.max(0, accumulator - steps * STEP);
      for (let i = 0; i < steps; i++) tick();
    },
    frame() {
      function topWaiting(node: Node): [string, number][] {
        const top: [string, number][] = [];
        for (const entry of node.waitingOn) {
          let i = 0;
          while (i < top.length && top[i][1] >= entry[1]) i++;
          if (i < 3) {
            top.splice(i, 0, entry);
            if (top.length > 3) top.pop();
          }
        }
        return top;
      }
      const particles: Particle[] = [];
      for (const trip of drawnTrips.values())
        if (trip.start <= time)
          particles.push({
            id: trip.id,
            edgeId: trip.edge.id,
            messageId: trip.message.id,
            rootId: trip.message.family.root,
            kind: trip.kind,
            ...(trip.message.callAttempt! > 1 && trip.kind === "message"
              ? { callAttempt: trip.message.callAttempt }
              : {}),
            progress: Math.min(1, Math.max(0, (time - trip.start) / (trip.end - trip.start))),
            type: trip.message.type,
            color: trip.message.request?.color ?? trip.message.color,
            ...(trip.message.request ? { route: trip.message.request.id, marker: trip.message.request.marker } : {}),
            ...(trip.code ? { code: trip.code } : {}),
          });
      const nodeStates: Record<string, NodeSimState> = Object.create(null);
      for (const node of nodes.values()) {
        const lag: Record<string, number> = Object.create(null);
        const latency = responseLatency(node);
        const backlog = queueBacklog(node);
        for (const group of node.groups) lag[group.name] = roundDots(group.pendingUnits);
        if (node.role === "queue" && !node.groups.length) lag.queue = backlog;
        nodeStates[node.id] = {
          ...(latency
            ? {
                latency: sinceFault ? { ...latencyMetrics(latency), sinceFault: sinceFault } : latencyMetrics(latency),
              }
            : {}),
          ...(node.cache
            ? {
                cache: cacheRuntime!.read(node.cache),
                cacheDetails: cacheRuntime!.details(node.cache, time, sinceFault),
              }
            : {}),
          id: node.id,
          role: node.role,
          status: node.status,
          backlog,
          lag,
          inFlight: threadOccupancy(node),
          ...(node.waits && node.role === "processor"
            ? {
                threads: {
                  slots: slots(node) / scale,
                  working: node.threadWeight.work / scale,
                  waiting: node.threadWeight.wait / scale,
                  waitingOn: topWaiting(node).map(([id, weight]) => [id, weight / scale]),
                  queued: backlog,
                  ...(node.freeFlight > 0 ? { inFlight: node.freeFlight } : {}),
                },
              }
            : {}),
          processed: roundDots(node.processed),
          failed: roundDots(node.failed),
          deadLettered: roundDots(node.deadLettered),
          dropped: roundDots(node.dropped),
          ...(node.redelivering ? { redelivering: roundDots(node.redelivering) } : {}),
          ...(node.outageDropped ? { outageDropped: roundDots(node.outageDropped) } : {}),
          ...(node.blocked ? { blocked: roundDots(node.blocked) } : {}),
          ...(node.degraded ? { degraded: roundDots(node.degraded) } : {}),
          ...(node.repeated && !node.unsure ? { repeated: roundDots(node.repeated) } : {}),
          ...(node.skipped && !node.unsure ? { skipped: roundDots(node.skipped) } : {}),
          ...(node.props.queue || node.shed
            ? {
                shed: roundDots(node.shed),
                queueDepth: roundDots(node.queueUnits / scale),
                ...(node.shedLost ? { shedLost: roundDots(node.shedLost) } : {}),
                ...(node.props.queue?.limit === undefined ? {} : { queueLimit: node.props.queue.limit }),
              }
            : {}),
          ...(node.props.admission || node.table || node.props.queue || node.shed
            ? { rejected: roundDots(node.rejected), rejectionReasons: roundCounts(node.rejectionReasons) }
            : {}),
          ...(limitedStore(node) ? { queryLimit: node.props.concurrency / scale } : {}),
          ...(node.table ? { routeRejections: roundCounts(node.routeRejections) } : {}),
          ...(held(node) ? { failingOver: true } : {}),
          throughput: node.throughput,
          ...(node.fleet && node.props.resources
            ? {
                fleet: fleetReadout(node.fleet),
                resources: resourceReadout(node.fleet, node.props.resources, memoryRequests(node), time, scale),
              }
            : {}),
          ...(node.rollout && { rollout: readDeployment(node) }),
          replicas: node.replicas,
          activeReplicas: node.activeReplicas,
          idleReplicas: node.replicas - node.activeReplicas,
          ...(isBroker(node) && !node.groups.length ? { noConsumer: true as const } : {}),
        };
      }
      const frame: SimFrame = {
        time: time,
        particles,
        nodes: nodeStates,
        inSystem,
        scale: scale,
      };
      if (faults.size) frame.faults = structuredClone([...faults.values()]);
      if (routes) {
        const counts: Record<string, RouteCounts> = Object.create(null);
        for (const id of routes.keys()) {
          const c = routeCounts.get(id);
          counts[id] = c ? roundRoute(c) : { sent: 0, rejected: 0, completed: 0 };
        }
        frame.routes = counts;
      }
      return frame;
    },
    snapshot: () => accountingSnapshot(engine.frame(), time, scale, eventHead),
    inject(nodeId, count, options = {}): void {
      const node = nodes.get(nodeId);
      if (!node || !Number.isFinite(count) || count < 1) return;
      count = Math.floor(count);
      const type = options.type ?? node.props.messageType;
      // An explicit route must be one of the diagram's: never bind to something similar.
      const route = options.routeId === undefined ? undefined : routes?.get(options.routeId);
      if (options.routeId !== undefined && !route) return;
      const spread = Number.isFinite(options.spreadMs) ? Math.max(0, options.spreadMs!) : 0;
      if (!spread || count === 1) for (let i = 0; i < count; i++) emit(node, type, true, injectedRoute(node, route));
      else {
        emit(node, type, true, injectedRoute(node, route));
        const interval = spread / (count - 1);
        schedule({
          node,
          type,
          ...(route ? { route } : {}),
          start: time,
          interval,
          index: 1,
          count,
          due: time + interval,
          order: nextInjection++,
        });
      }
    },
    setLatencySinceFault(on): void {
      latencySinceFault = on;
    },
    setFault(fault, applying): void {
      const problem = faultProblem(fault);
      if (problem) throw new Error(problem);
      if (
        fault.kind === "boundary"
          ? !faultIndex.ranges.has(fault.boundary)
          : fault.kind === "link"
            ? !faultIndex.links.has(fault.edge)
            : !nodes.has(fault.node)
      )
        return;
      if (fault.kind === "purge") {
        const cache = nodes.get(fault.node)!.cache;
        if (!cache || (fault.rule !== undefined && !cache.rules.some((r) => r.id === fault.rule))) return;
      }
      const key = faultKey(fault);
      const previous = faults.get(key);
      const deployed = fault.kind === "deploy" ? nodes.get(fault.node)! : undefined;
      if (deployed && !deployable(deployed.stencil, deployed.role)) return;
      // A version that went well is no fault any more, and can still be rolled back.
      if (fault.kind !== "purge" && !previous && !faultActive(fault) && deployed?.rollout?.phase !== "done") return;
      const magnitude = (value: Fault) =>
        value.kind === "boundary" || value.kind === "node"
          ? value.down
          : value.kind === "link"
            ? value.cut
            : value.kind === "slow"
              ? value.factor
              : value.kind === "fail"
                ? value.rate
                : value;
      if (previous && magnitude(previous) === magnitude(fault)) return;
      applying?.();
      const before = deployed?.responseLatency;
      if (latencySinceFault === "sources") {
        for (const node of nodes.values()) if (node.role === "source") node.latency = undefined;
      } else if (latencySinceFault) {
        if (LUCK) opts.paths?.reset();
        latencyBudget = createLatencyBudget();
        sinceFault = Object.freeze({ atMs: time, fault: Object.freeze(structuredClone(fault)) });
        for (const node of nodes.values()) {
          node.latency = undefined;
          node.responseLatency = undefined;
          if (node.cache) node.cache.latency = undefined;
        }
      }
      if (faultActive(fault)) faults.set(faultKey(fault), structuredClone(fault));
      else faults.delete(faultKey(fault));
      if (fault.kind === "purge") {
        const node = nodes.get(fault.node)!;
        cacheRuntime!.purge(node.cache!, time, fault.rule, fault.mode);
        log("status", node, undefined, fault.reason === "deploy" ? "cache deploy" : "cache purge");
      } else if (fault.kind === "link") {
        const edge = faultEdges.get(fault.edge)!;
        edge.cut = fault.cut;
      } else if (fault.kind === "deploy") {
        requireScalingRuntime().rollout.apply(deployed!, (faults.get(key) ?? fault) as DeployFault, time, before);
      } else if (fault.kind === "fail") {
        nodes.get(fault.node)!.faultRate = fault.rate || undefined;
      } else if (fault.kind === "boundary") {
        const range = faultIndex.ranges.get(fault.boundary)!;
        for (let i = range.start; i < range.end; i++) {
          const node = nodes.get(faultIndex.members[i])!;
          if (fault.down) node.outages.add(fault.boundary);
          else node.outages.delete(fault.boundary);
          changeStatus(node, forcedDown(node) ? "down" : node.baseStatus);
        }
      } else if (fault.kind === "node") {
        const node = nodes.get(fault.node)!;
        node.nodeOutage = fault.down || undefined;
        changeStatus(node, forcedDown(node) ? "down" : node.baseStatus);
      } else if (fault.kind === "slow") {
        const node = nodes.get(fault.node)!;
        node.slowFactor = fault.factor;
        node.props = faultProps(
          node,
          resolveProps(node.role, node.label, node.rawProps, node.stencil, planning, node.props.admission),
        );
        for (const group of groupsByConsumer.get(node.id) ?? []) refreshGroupLimit(group);
      }
    },
    setNodeStatus(nodeId: string, status: NodeStatus): void {
      const node = nodes.get(nodeId);
      if (!node) return;
      node.baseStatus = status;
      changeStatus(node, forcedDown(node) ? "down" : status);
    },
    setNodeProps(nodeId: string, patch: NodeSimProps): void {
      setNodePropsBatch({ [nodeId]: patch });
    },
    setNodePropsBatch,
    setCacheRates(rates) {
      for (const node of nodes.values()) if (node.cache) cacheRuntime!.updateExpected(node.cache, rates[node.id] ?? {});
    },
    trafficLimit: () =>
      partBudget.blocked
        ? "resources"
        : sourceRate / scale > SOURCE_RATE_CAP
          ? "rate"
          : sourceEmitted >= SOURCE_VOLUME_CAP
            ? "volume"
            : undefined,
    setScale(value): void {
      if (TEST_ORACLES && opts.sameArrivals) {
        cohort = resolveScale(value);
        return;
      }
      const next = resolveScale(value);
      if (next === scale) return;
      scale = next;
      if (time === 0) compileCaches();
      recountUnits();
      // A processor's time per sampled dot follows the scale, and so does what may be on the way to it.
      for (const node of nodes.values()) for (const group of node.groups) refreshGroupLimit(group);
    },
    setCapacityMultiplier(value): void {
      setNodePropsBatch({}, value);
    },
    setTraffic(on: boolean): void {
      traffic = on && !engine.trafficLimit();
    },
    setSpeed(value: number): void {
      if (Number.isFinite(value)) speed = Math.max(0.25, Math.min(8, value));
    },
    reset,
  };
  seedSetters.set(engine, (value) => {
    seed = value;
  });
  drawCounters.set(engine, () => randomCalls);
  if (LUCK)
    engine.whereabouts = (see) => {
      for (const { message, edge, kind, echo } of trips)
        if (!echo && kind !== "reply") see(message.family.origin, (kind === "retry" ? edge.from : edge.to).id);
      for (const { message, edge } of logical) if (message) see(message.family.origin, edge!.to.id);
      for (const node of nodes.values()) {
        for (const { message } of liveWork(node, groupsByConsumer)) see(message.family.origin, node.id);
        for (const group of node.groups) for (const { family } of group.pending) see(family.origin, node.id);
      }
    };
  return engine;
}
