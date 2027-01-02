/** Internal engine graph and structural queries. No phase or facade dependencies. */
import type { ExecutionWork } from "../executionReservations";
import type { ResourceWork, CpuTail } from "../resourceWork";
import type { Fleet } from "../autoscaling";
import type { SimRole } from "../../model/types";
import type { ResolvedProps } from "../defaults";
import type { Reservation } from "../ledger";
import type { Attempt, LogicalCall } from "../attempt";
import type { ShedQueue } from "../shedQueue";
import type { Deque } from "../deque";
import type { Family } from "../lineage";
import type { LatencyRecorder } from "../latency";
import type { CompiledMatch, CompiledMix, CompiledRoute, CompiledTable } from "../routeMatching";
import type { QuotaRequirement } from "../admission";
import type { CallPolicy } from "../callPolicy";
import type { RetryWindow, ClassifiedOutcome, OutcomeKind } from "../retryPolicy";
import type { RetryPolicy, BreakerPolicy, FallbackPolicy } from "../../model/admission";
import type { BreakerState } from "../breaker";
import type { NodeStatus, ParticleKind } from "../types";
import type { Cover } from "../covers";
import type { Keyed, Keys, Lines, Reader } from "../keyedLines";

/**
 * What a message carries about itself from p4-w6. All tries of one piece of work share one: what it's sent from holds it,
 * so it's gone as soon as nothing can send that work again.
 */
export interface Once {
  /** The connection it came along, or the broker's group: the first try's is found by it. */
  way?: string;
  /** All of the requests it stands for. */
  size: number;
  /** Who sent something on from it or finished it. By anybody else it's another component's work. */
  by?: string;
  /** How many of its requests are done. */
  done?: number;
  /** The share of the answer that a fallback gave. */
  degraded?: number;
  /** Parts of it went separate ways, or another component had it first: nobody can tell what was done before. */
  unsure?: boolean;
  /** At an idempotent component: who works on it. */
  first?: Work;
  next?: Once[];
}

export interface Message {
  /**
   * Real requests this message carries when it is a partial dot: part of a dot split at one instant
   * (admitted and refused, kept and shed, retried apart). Undefined is a whole dot, `scale` requests.
   * The one represented size (units.ts): representedOf(m) sizes admission, threads, pools and CPU,
   * cohort(work) is that size fixed once capacity or CPU is sized (a live scale edit never resizes
   * it), and every counter adds unitsOf(m) dots. Copies, branches and replies inherit it.
   */
  represented?: number;
  /**
   * Completion credit for one request route, when a half-open breaker narrowed this message to its test calls:
   * that route's journey still finishes once at the whole cohort's size (the refused part ends off it). Any other
   * route counts the message's own size; readdressing clears it (creditRoute, addressed).
   */
  routeCohort?: { route: string; represented?: number };
  /** Real requests of this cohort that can occupy capacity at once downstream: the
   * narrowest held caller thread or finite-pool grant on its path (undefined: no limit).
   * Width never increases along a path. It is never a size: it only caps the weight
   * granted to the cohort (weight <= width, weight <= represented), which then runs in
   * represented/weight waves. */
  width?: number;
  callMs?: number;
  backoffMs?: number;
  callAttempt?: number;
  returnCall?: number;
  callDepth?: number;
  /** Set on every message sent, at any depth, below a request with a fallback (covers.ts). */
  cover?: Cover;
  visualAt?: number;
  workMs: number;
  travelMs: number;
  /** A branch that crossed a Request is outside async completion's scope. */
  requested?: true;
  id: number;
  type: string;
  color: string;
  attempts: number;
  /** Shared by the root message and all its fan-out copies. */
  family: Family;
  /** Request routing: the address this message carries (immutable, shared by copies and retries). */
  request?: CompiledRoute;
  /** Which of its message's copies this is, whatever the others do (EngineOptions.luck). */
  lane?: number;
  /** From p4-w6, but not on a cache's own fetch: whether it was done before (once.ts). */
  once?: Once;
  /** Only in a topic that has or had a hot key (keyedLines.ts): its number there, where its own luck puts it, and its
   *  partition. */
  order?: number;
  place?: number;
  partition?: number;
}
export interface Group {
  /** Only on a topic with a hot key: its lines and who reads them. */
  keyed?: Keyed;
  offThread: number;
  offByNode: Map<string, number>;
  name: string;
  edges: Edge[];
  pending: Deque<Message> | Lines<Message>;
  /** Dots queued in pending (unitsOf): a partial dot counts its share. */
  pendingUnits: number;
  /** Dots delivered and not yet acknowledged (unitsOf); offThread, activeByNode and offByNode likewise. */
  active: number;
  cursor: number;
  allocations: Map<string, number>;
  drainOwners: Map<string, number>;
  activeByNode: Record<string, number>;
  /** Deliveries that arrived and hold one of the group's slots at each consumer (waiting or in work). */
  heldByNode: Map<string, number>;
  /** Per consumer: deliveries that arrived while all of the group's slots there were held, in arrival order. */
  staged: Map<string, Deque<Work> | Lines<Work>>;
  /** Per consumer: the longest travel time of the group's routes to it (deny rules aside), for its pipeline. */
  travelTo: Map<string, number>;
  members: string[];
  /** A log's readers without a partition of their own (handOver). */
  spare: string[];
  limit: number;
}
export interface Delivery {
  /** Dots this delivery holds in its group's counters: the delivered (possibly partial) dot. */
  units: number;
  offThread?: boolean;
  /** Which of the consumer's readers has it: only from a topic with a hot key. */
  reader?: Reader;
  broker: Node;
  group: Group;
  edge: Edge;
  original: Message;
}
export interface Work extends ExecutionWork<Group> {
  /** Awaited response timing starts at this node's arrival, before local admission. */
  responseAt?: number;
  cache?: import("../cache/cacheState").CacheLookup;
  /** Cache response latency includes local queue/service time before an origin fetch starts. */
  cacheAt?: number;
  cacheOwner?: import("../cache/cacheState").NodeCache;
  cacheFlight?: { key: string; waiters: Work[]; waiting: number; origins?: Edge[] };
  priority?: import("../types").QueuePriority;
  queueProtected?: boolean;
  queueSize?: number;
  queuedAt?: number;
  /** Dots this work added to its node's pending, continuation or staged units when it last queued there (set on entry). */
  queuedUnits?: number;
  /** A join's continuation is a fresh attempt. It carries the join's settled cause explicitly and replies
   * with it, unless the continuation itself is ended first (an outage or a termination). */
  continuation?: { ok: boolean; cpuMs: number; cause: OutcomeKind; degraded?: number };
  /** Pre-w2 reply code (and w2 without retry policies), as it always propagated. Never a classification. */
  failureCode?: number;
  timeoutOrigin?: string;
  attempt?: Attempt<Message>;
  residentWeight?: number;
  /** Owns its preceding thread while awaiting the ordinary continuation phase. */
  resumeAtAdmission?: boolean;
  waitingCall?: number;
  /** Shared by the requests this work's current attempt sent under a fallback (covers.ts). */
  cover?: Cover;
  outputs?: Edge[];
  outputMessage?: Message;
  workedAt?: number;
  /** In-place backoff advances only with the attempt's clock, including pause/resume. */
  waitRemaining?: number;
  errorRate?: number;
  message: Message;
  via?: Edge;
  delivery?: Delivery;
  remaining: number;
  /** Which version of the component handles it, while or after a new one goes out. */
  version?: import("../rollout").Version;
  /** When that one took it, on the rollout's clock: only for a rollout that watches how long requests take. */
  versionAt?: number;
  retained?: boolean;
  injected?: boolean;
  /** Holds one of its delivery group's slots at the node (see admit). */
  held?: boolean;
  /** Real requests of a log's partitions it holds there (p4-w3, managed components, and topics with a hot key): part of a
   * sampled dot, maybe. */
  lane?: number;
  /** In the node's working set: it has one of the node's slots (an in-place retry keeps it). */
  slotted?: boolean;
  /** A router's table chose this connection on arrival; the work forwards there. */
  route?: RouteDecision;
  /** Its idempotent component did this before: it only gets its answer. */
  skipped?: true;
  /** At an idempotent component: the try whose answer this copy waits for. */
  copyOf?: Work;
}
export interface RouteDecision {
  edge: Edge;
  /** The matched rule id, or "" for Default. */
  rule: string;
  weight: number;
  /** The action's quota requirements, charged with the router's own admission. */
  quotas: QuotaRequirement[];
}
export interface Node {
  /** Only once the topic has had a hot key. */
  keys?: Keys;
  /** By thread, a slot of a reader that is taken until the last of a sampled dot's requests is done. */
  lanes?: Map<number, { group: Group; reader: Reader; weight: number }>;
  cache?: import("../cache/cacheState").NodeCache;
  activeMs: number;
  /** Last tick-loop admission phase completed by this node. */
  admittedAt?: number;
  /** When a delivery that waited for a call last started here (p4-w3). */
  startedAt?: number;
  latency?: LatencyRecorder;
  /** Completed awaited requests, arrival to reply; metric-only on non-caching nodes. */
  responseLatency?: LatencyRecorder;
  fleet?: Fleet;
  id: string;
  label: string;
  stencil: string;
  role: SimRole;
  status: NodeStatus;
  baseStatus: NodeStatus;
  faultRate?: number;
  slowFactor?: number;
  outages: Set<string>;
  /** A new version going out, or gone out, since the last restart. */
  rollout?: import("../rollout").Rollout;
  /** A node outage fault (`{kind: "node"}`) holds it down over its underlying status. Absent when none. */
  nodeOutage?: true;
  scriptedFailure?: boolean;
  rawProps: Record<string, unknown>;
  props: ResolvedProps;
  replicas: number;
  activeReplicas: number;
  outgoing: Edge[];
  dlq?: Edge;
  groups: Group[];
  /** Messages waiting across broker groups, including partially delivered remainders. */
  brokerPending: number;
  pending: Deque<Work> | ShedQueue<Work>;
  resume: Deque<Work>;
  takeovers: Work[];
  frees: boolean;
  /** How many deliveries are staged here (in their groups' `staged` queues), for the backlog. */
  staged: number;
  working: Work[];
  calls: Map<number, Call>;
  /** Arrival order across all calls on a paused node, including due retries and fallbacks. */
  inbox?: Logical[];
  /** R2's minimum independent reservation for sampled non-blocking local work. */
  threadTails: Map<number, Reservation<Group>>;
  threadWeight: Record<"work" | "wait", number>;
  threadCount: Record<"work" | "wait", number>;
  admitting: boolean;
  admissionDirty: boolean;
  residentWeight: number;
  residentCount: number;
  requestWeight: number;
  requestCount: number;
  heldCalls: number;
  offThreadCalls: number;
  freeFlight: number;
  heldBrokerCalls: number;
  waitingOn: Map<string, number>;
  waits: boolean;
  callTarget: boolean;
  cpuTail: Set<CpuTail<Group>>;
  sampledExecution: boolean;
  cpuTick?: import("../resourceInvariants").CpuTick;
  incoming: number;
  /** Dots (unitsOf) of incoming, pending and staged: a broker's prefetch window counts real requests. */
  incomingUnits: number;
  pendingUnits: number;
  stagedUnits: number;
  queueUnits: number;
  /** Dots (unitsOf) of `working`, kept with it so occupancy reads stay constant-time. */
  workingUnits: number;
  /** Dots (unitsOf) of continuations queued in `resume`. */
  resumeUnits: number;
  cursor: number;
  processed: number;
  failed: number;
  deadLettered: number;
  dropped: number;
  /** Dots back here from a consumer that wait out their redelivery delay. */
  redelivering: number;
  outageDropped: number;
  timeoutLosses: Map<string, number>;
  /** Stopped by a deny rule on an outgoing connection (on purpose, so never `dropped`). */
  blocked: number;
  /** Dots completed with a fallback's answer. Absent until the first. */
  degraded?: number;
  /** Dots it did again, and those it only answered because it's idempotent. Absent until the first. */
  repeated?: number;
  skipped?: number;
  /** Something came again and nobody can tell what: neither number is right any more. */
  unsure?: true;
  /** At an idempotent component: copies that wait for the first one's answer, without a thread. */
  copies?: Work[];
  /** Dots this node's callers' fallbacks answered, a shared fetch's readers included. Absent until the first. */
  fallbacks?: number;
  /** Dots dropped here while a caller above them can still answer: in `dropped` only once none did. */
  undecided?: number;
  shedLost: number;
  shed: number;
  rejected: number;
  rejectionReasons: Record<string, number>;
  throughput: number;
  completedThisStep: number;
  trafficCredit: number;
  serviceCredit: number;
  /** An active-standby pair failing over holds its traffic until this time. */
  holdUntil: number;
  /** Request routing: a router's compiled table (absent: today's routing). */
  table?: CompiledTable;
  /** A source's compiled traffic mix (absent: unaddressed messages, as today). */
  mix?: CompiledMix;
  /** Per mix row: continuous traffic credit in sampled messages, and the weighted-deficit credit for fixed counts. */
  mixCredit: number[];
  mixDeficit: number[];
  /** One selection stream per table action (rule id, "" for Default), seeded lazily from the run seed. */
  streams: Map<string, number>;
  /** Refusals by request route id ("" for requests without an address). */
  routeRejections: Record<string, number>;
  /** Each table action's quota requirements, by stream key. */
  quotas: Map<string, QuotaRequirement[]>;
  /** A router's ordinary outgoing connections by id, for its table's targets. */
  targets: Map<string, Edge>;
}
export interface Call extends LogicalCall {
  deferred?: Map<string, Edge[]>;
  aside?: Map<string, import("../cache/cacheAside").AsideFetch>;
  attempt: Attempt<Message>;
  replyMs?: number;
  replies?: number;
  id: number;
  node: Node;
  work: Work;
  outstanding: Set<string>;
  held: boolean;
  brokerHeld?: boolean;
  /** Refused parts of its cohort, at the dots they failed, that wait for a paused caller to resume or end. */
  refused?: { edge: Edge; message: Message; cause: OutcomeKind; dots: number }[];
}
export interface Logical {
  /** Failure charged on receipt, before a pause or scale edit can change its share. */
  failedDots?: number;
  /** One shared origin result for each branch that still waited when the fetch finished. */
  shared?: [Edge, OutcomeKind | undefined][];
  cacheReply?: { cache: import("../cache/cacheState").NodeCache; lookup: import("../cache/cacheState").CacheLookup };
  outcome?: ClassifiedOutcome;
  /** A caller's fallback answering its call: what the call failed with. */
  fallback?: OutcomeKind;
  /** The share of a successful reply's requests that a fallback further down answered. */
  degraded?: number;
  backoffMs?: number;
  retry?: boolean;
  callAttempt?: number;
  /** The settling message's represented size, for weighted call counters. */
  represented?: number;
  timeoutOrigin?: string;
  timeout?: boolean;
  code?: number;
  id: number;
  end: number;
  edge?: Edge;
  message?: Message;
  call?: number;
  ok?: boolean;
  grace?: number;
  thread?: number;
  visualAt?: number;
}
export interface Edge {
  onMiss?: string;
  asideLookup?: boolean;
  priority?: import("../types").QueuePriority;
  breaker?: { policy: BreakerPolicy; state: BreakerState };
  fallback?: FallbackPolicy;
  policy?: CallPolicy;
  poolUsed: number;
  poolPending: { id: number; end: number; call: Call; message: Message; admissibleActive: number }[];
  poolPendingIndices: Map<number, number>;
  poolLeases: Map<number, number>;
  networkDelayMs: number;
  calls: NonNullable<import("../types").EdgeSimState["calls"]>;
  retry?: { policy: RetryPolicy; stream?: number; window: RetryWindow };
  cut?: boolean;
  endpointId?: string;
  id: string;
  from: Node;
  to: Node;
  sync: boolean;
  dlq: boolean;
  travelMs: number;
  share?: number;
  filter?: string[];
  emits?: string;
  deny: boolean;
  groupName: string;
  delivered: number;
  active: number;
  /** A Request out of a caller with an explicit address: copies leaving here carry it. */
  requestRoute?: CompiledRoute;
  /** Only addressed requests matching this travel the connection. */
  requestFilter?: CompiledMatch;
}
export interface Trip {
  id: number;
  edge: Edge;
  message: Message;
  kind: ParticleKind;
  start: number;
  end: number;
  drawn: boolean;
  delivery?: Delivery;
  /** A reply refusing the request: 404 (no route) or 429 (a route quota). */
  code?: number;
  echo?: boolean;
  /** A delayed redelivery, and the echo that draws its way back: when it is back at its broker. */
  held?: number;
}
export interface EchoExpiry {
  id: number;
  end: number;
  counts: Map<Edge, number>;
  /** Delayed redeliveries nobody sees travel, back at their brokers now. */
  held?: Trip[];
}
export interface Injection {
  node: Node;
  type: string;
  route?: CompiledRoute;
  start: number;
  interval: number;
  index: number;
  count: number;
  due: number;
  order: number;
}

export function isBroker(node: Node): boolean {
  return node.role === "queue" || node.role === "topic" || node.role === "stream";
}

export interface DeliveryPart {
  index: number;
  edge: Edge;
  part: number;
}

/** Every location that can own a live message, including exclusive continuations. */
export function* liveWork(node: Node, groupsByConsumer: ReadonlyMap<string, Group[]>): IterableIterator<Work> {
  const seen = new Set<Work>();
  for (const collection of [node.working, node.takeovers, node.copies ?? [], queuedWork(node, groupsByConsumer)])
    for (const work of collection)
      if (!seen.has(work)) {
        seen.add(work);
        yield work;
      }
  for (const { work } of node.calls.values())
    if (!seen.has(work)) {
      seen.add(work);
      yield work;
    }
}

export function* nodeWork(node: Node, groupsByConsumer: ReadonlyMap<string, Group[]>): IterableIterator<ResourceWork> {
  yield* new Set([...resourceWork(node), ...queuedWork(node, groupsByConsumer)]);
}
export function* queuedWork(node: Node, groupsByConsumer: ReadonlyMap<string, Group[]>): IterableIterator<Work> {
  yield* node.resume;
  yield* node.pending;
  for (const group of groupsByConsumer.get(node.id) ?? []) yield* group.staged.get(node.id) ?? [];
}
export function resourceWork(node: Node): CpuTail<Group>[] {
  return node.heldCalls || node.threadTails.size || node.takeovers.length || node.cpuTail.size
    ? [
        ...new Set<CpuTail<Group>>([
          ...node.working,
          ...node.takeovers,
          ...[...node.calls.values()].filter((c) => c.held).map((c) => c.work),
          ...node.threadTails.values(),
          ...node.cpuTail,
        ]),
      ]
    : node.working;
}

/** Allocate lifecycle slots together; ordinary calls and checkpoint replay keep the same fast layout. */
class WorkRecord implements Work {
  responseAt: Work["responseAt"] = undefined;
  cache: Work["cache"] = undefined;
  cacheAt: Work["cacheAt"] = undefined;
  cacheOwner: Work["cacheOwner"] = undefined;
  cacheFlight: Work["cacheFlight"] = undefined;
  priority: Work["priority"] = undefined;
  queueProtected: Work["queueProtected"] = undefined;
  queueSize: Work["queueSize"] = undefined;
  queuedAt: Work["queuedAt"] = undefined;
  queuedUnits: Work["queuedUnits"] = undefined;
  continuation: Work["continuation"] = undefined;
  failureCode: Work["failureCode"] = undefined;
  timeoutOrigin: Work["timeoutOrigin"] = undefined;
  attempt: Work["attempt"] = undefined;
  residentWeight: Work["residentWeight"] = undefined;
  resumeAtAdmission: Work["resumeAtAdmission"] = undefined;
  waitingCall: Work["waitingCall"] = undefined;
  cover: Work["cover"] = undefined;
  outputs: Work["outputs"] = undefined;
  outputMessage: Work["outputMessage"] = undefined;
  workedAt: Work["workedAt"] = undefined;
  waitRemaining: Work["waitRemaining"] = undefined;
  errorRate: Work["errorRate"] = undefined;
  version: Work["version"] = undefined;
  versionAt: Work["versionAt"] = undefined;
  retained: Work["retained"] = undefined;
  held: Work["held"] = undefined;
  lane: Work["lane"] = undefined;
  slotted: Work["slotted"] = undefined;
  route: Work["route"] = undefined;
  skipped: Work["skipped"] = undefined;
  copyOf: Work["copyOf"] = undefined;
  thread: Work["thread"] = undefined;
  requestLease: Work["requestLease"] = undefined;
  localThread: Work["localThread"] = undefined;
  recoveryCapacity: Work["recoveryCapacity"] = undefined;
  recoveryThread: Work["recoveryThread"] = undefined;
  lease: Work["lease"] = undefined;
  threadLease: Work["threadLease"] = undefined;
  admissibleActive: Work["admissibleActive"] = undefined;
  executionWeight: Work["executionWeight"] = undefined;
  cohort: Work["cohort"] = undefined;
  workSegment: Work["workSegment"] = undefined;
  group: Work["group"] = undefined;
  replica: Work["replica"] = undefined;
  memorySlots: Work["memorySlots"] = undefined;
  cpuRemaining: Work["cpuRemaining"] = undefined;
  logicalCpuRemaining: Work["logicalCpuRemaining"] = undefined;
  cpuPerRequest: Work["cpuPerRequest"] = undefined;
  cpuBacklog: Work["cpuBacklog"] = undefined;
  cpuOwed: Work["cpuOwed"] = undefined;
  fractionalTail: Work["fractionalTail"] = undefined;
  cpuBackoffUntil: Work["cpuBackoffUntil"] = undefined;
  retryAdmissionAt: Work["retryAdmissionAt"] = undefined;
  cpuParts: Work["cpuParts"] = undefined;

  constructor(
    public message: Message,
    public remaining: number,
    public via: Edge | undefined,
    public delivery: Delivery | undefined,
    public injected: boolean | undefined,
  ) {}
}

export function createWork(
  message: Message,
  remaining: number,
  via?: Edge,
  delivery?: Delivery,
  injected?: boolean,
): Work {
  return new WorkRecord(message, remaining, via, delivery, injected) satisfies Record<keyof Work, unknown>;
}

/** Checkpoint traversal replaces the shallow object's aliases after allocating its lifecycle slots. */
export function cloneWork(value: object): Work | undefined {
  return value instanceof WorkRecord
    ? createWork(value.message, value.remaining, value.via, value.delivery, value.injected)
    : undefined;
}
