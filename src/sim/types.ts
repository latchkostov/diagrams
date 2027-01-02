// Public contract for the simulation engine. The engine (src/sim/engine.ts) is pure TypeScript —
// no DOM, no React — so it can be unit-tested deterministically. The UI drives it with step(dt)
// from requestAnimationFrame and renders frame() each frame. Semantics: docs/SIMULATION.md.

import type { DiagramFile, Expectation, SimRole } from "../model/types";
import type { Emits } from "../model/emitsMapping";
import type { Addition } from "./additions";

export type QueuePriority = "critical" | "normal" | "sheddable";
export interface QueuePolicy {
  limit?: number;
  whenFull?: "reject-new" | "drop-oldest";
  order?: "fifo" | "lifo";
  maxWaitMs?: number;
}

export type NodeStatus = "up" | "paused" | "down";

/** Emitted at the loss, using the engine's resolved overlays and the actual incoming connection. */
export interface LossProvenance {
  node: string;
  connection?: string;
  reason: string;
  fault?: import("../model/faults").Fault;
  intentional?: "down" | "fails";
  /** Sampled dots this loss counts in `dropped`: 1 for a whole dot, a partial dot's share of one. */
  dots: number;
  /** With EngineOptions.luck: which message, when (simulated ms), and the way it came (HandledMessage.lane). */
  origin?: number;
  at?: number;
  lane?: number;
  /** With it too: a caller waits for the answer. */
  call?: boolean;
}

/** Why a particle is travelling along an edge. Drives its colour / style in the UI. */
export type ParticleKind =
  | "message" // a message (or request) moving downstream
  | "reply" // response travelling back along a sync edge
  | "retry" // a failed delivery travelling back to its broker for redelivery
  | "dlq"; // a message being dead-lettered

export interface Particle {
  callAttempt?: number;
  id: number;
  edgeId: string;
  messageId: number;
  /** The original message this one descends from (itself unless it's a fan-out copy). */
  rootId: number;
  kind: ParticleKind;
  /** 0..1 along the edge path. For reply / retry particles the UI draws it target → source. */
  progress: number;
  /** Message type, e.g. "OrderPlaced". */
  type: string;
  /** Hex colour for the particle: its request route's colour when it carries an address, else its type's. */
  color: string;
  /** Request routing: the route id and its marker, only on addressed messages (and their replies). */
  route?: string;
  marker?: import("../model/requestRouting").RouteMarker;
  /** A reply that says the request was refused: 404 (no route) or 429 (a quota). */
  code?: number;
}

/** Native engine message counts and rates are sampled units; time and replica counts are unscaled. */
export interface NodeSimState {
  /** Cache counters are real requests, independently of dot scale. */
  cache?: import("./cache/cacheState").CacheReadout;
  cacheDetails?: import("./cache/cacheState").CacheDetails;
  threads?: {
    slots: number;
    working: number;
    waiting: number;
    waitingOn: [string, number][];
    queued: number;
    inFlight?: number;
  };
  /** Successful async root-to-node paths since restart. Sample counts and durations are never scaled. */
  latency?: LatencyMetrics;
  resources?: import("./autoscaling").ResourceReadout;
  fleet?: import("./autoscaling").FleetReadout;
  /** A new version going out, or gone out, since the last restart. */
  rollout?: import("./rollout").RolloutReadout;
  id: string;
  role: SimRole;
  status: NodeStatus;
  /** Messages waiting at this node: queue depth for queues, max consumer-group lag for topics/streams,
   *  waiting work for processors. */
  backlog: number;
  /** Per consumer group lag (topics / streams / queues). Key = group name. */
  lag: Record<string, number>;
  /**
   * A topic, stream or queue with no consumer: what it holds is kept, unread (a topic with no consumer group has
   * no lag at all; lag is per group). Absent otherwise.
   */
  noConsumer?: true;
  /** Messages currently being processed, including blocked in-place retries. */
  inFlight: number;
  /** Total messages successfully handled / stored / emitted. */
  processed: number;
  /** Total processing failures at this node (each failed attempt counts). */
  failed: number;
  /** Messages this node (as a broker) moved to its dead-letter path. */
  deadLettered: number;
  /** Messages lost here because they had nowhere to go (node down, no DLQ, etc.). Work dropped below a caller that then
   * completed on its fallback was not lost, and is never counted. */
  dropped: number;
  /** Brokers: failed or refused deliveries that are back here and wait out their delay. Not in `backlog` or `lag`. */
  redelivering?: number;
  /** Arrival losses while down, separately from exhausted broker deliveries. */
  outageDropped?: number;
  /** Messages a deny rule on one of this node's outgoing connections stopped. On purpose: not a loss. */
  blocked?: number;
  /** Requests completed with a fallback's answer, from this node's own calls or further down. Not lost, not healthy. */
  degraded?: number;
  /** From p4-w6, messages it finished again although it had finished them before (docs/SIMULATION.md). Absent: none, or
   * nobody can tell how many. */
  repeated?: number;
  /** Likewise, copies it only answered, because it is idempotent and had done them. They are in `processed`. */
  skipped?: number;
  /** Admission refusals (including throttling), separate from processing failures and losses. */
  /** Cumulative queue refusals; current attention belongs to the shared Live health window. */
  shed?: number;
  /** Shed pushed messages with no waiting caller; counted as lost by drill reports. */
  shedLost?: number;
  /** Pushed work waiting under the queue policy, excluding broker work and continuations. */
  queueDepth?: number;
  queueLimit?: number;
  /** A database that works on at most this many queries at once, all callers together: `backlog` waits for one of them. */
  queryLimit?: number;
  rejected?: number;
  rejectionReasons?: Record<string, number>;
  /** A router's refusals by request route id ("" for requests without an address). */
  routeRejections?: Record<string, number>;
  /** An active-standby pair is failing over to its standby unit: traffic waits until it's done. */
  failingOver?: boolean;
  /** Smoothed throughput in messages / second (processed). */
  throughput: number;
  /** Configured and partition-assigned instances (not current busy counts). */
  replicas?: number;
  activeReplicas?: number;
  idleReplicas?: number;
}

export interface LatencySummary {
  readonly samples: number;
  /** Approximate end-to-end percentiles in ms, excluding animation travel. Never composed per hop. */
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  /** Totals over these same sampled paths; travel is animation, not physical network delay. */
  readonly waitMs: number;
  readonly workMs: number;
  readonly travelMs: number;
  /** Logical time spent awaiting calls; absent on historical paths. */
  readonly callMs?: number;
  readonly backoffMs?: number;
}

/** Immutable value view, shared between frames until the next successful sample. */
export interface LatencyMetrics extends LatencySummary {
  /** Drill samples completed since this actual fault change. */
  readonly sinceFault?: { readonly atMs: number; readonly fault: Readonly<import("../model/faults").Fault> };
  readonly byType: Readonly<Record<string, LatencySummary>>;
  /** Additional types contribute only to the total after the node or run recording limit. */
  readonly typesLimited?: true;
}

export interface RetryCallCounts {
  requests: number;
  attempts: number;
  retried: number;
  succeeded: number;
  budgetDenied: number;
  shortCircuited: number;
  ambiguous: number;
  backingOff: number;
  windowRequests: number;
  windowAttempts: number;
  windowRetried: number;
  windowSucceeded: number;
  /** Calls the caller's fallback answered; only on a connection that has one. */
  fallback: number;
  /** Final failures its fallback didn't answer: nothing it covers, or the caller ended first. Absent until the first. */
  unanswered?: number;
  /** Those of them that were this connection's own timeouts. */
  unansweredTimeouts?: number;
  windowFallback: number;
}

export interface EdgeSimState {
  breaker?: import("./breaker").BreakerView;
  calls?: { inFlight: number; held: number; timedOut: number; failed: number; late: number } & Partial<RetryCallCounts>;
  id: string;
  /** Total messages that have finished travelling this edge. */
  delivered: number;
  /** Sampled trips currently on this edge, including visual replies. */
  active: number;
}

export type SimEventKind =
  | "inject"
  | "deliver"
  | "process"
  | "fail"
  | "retry"
  | "fallback"
  | "deadletter"
  | "drop"
  | "block"
  | "reject"
  | "status";

export interface SimEvent {
  cache?: CacheTrace;
  /** Simulation time in ms. */
  time: number;
  kind: SimEventKind;
  nodeId: string;
  /** Identity of a sampled message; never multiply ids or attempt numbers by scale. */
  messageId?: number;
  /** Human readable, e.g. "payments failed OrderPlaced #42 (attempt 2/3)". */
  text: string;
}

export type SimFrame = Pick<SimSnapshot, "time" | "particles" | "nodes" | "inSystem" | "scale" | "routes" | "faults">;

/** Converted message counts/rates; the tag makes this view explicit and prevents repeat conversion. */
export type RealNodeMetrics = NodeSimState & { readonly units: "real" };
export type RealSimFrame = Omit<SimFrame, "nodes"> & {
  readonly units: "real";
  nodes: Record<string, RealNodeMetrics>;
};
export type RealSimSnapshot = Omit<SimSnapshot, "nodes"> & RealSimFrame;

/** Detached views of the same engine. Real views retain sampled particle geometry and event identities. */
export interface SimulationUnits {
  sampledFrame(): SimFrame;
  realFrame(): RealSimFrame;
  sampledSnapshot(): SimSnapshot;
  realSnapshot(): RealSimSnapshot;
}

/** Native engine snapshot: every message count/rate (nodes, edges, inSystem) is sampled. */
export interface SimSnapshot {
  /** Active runtime overlays, omitted for an ordinary run. Included in checkpoints. */
  faults?: import("../model/faults").Fault[];
  /** Real messages per simulated message. Default 1. */
  scale?: number;
  /** Simulation clock in ms (scaled by speed). */
  time: number;
  particles: Particle[];
  nodes: Record<string, NodeSimState>;
  edges: Record<string, EdgeSimState>;
  /** Most recent events, newest last, capped (~200). */
  events: SimEvent[];
  /** Request routing: sampled counts per route id (only when the diagram has request routes). */
  routes?: Record<string, RouteCounts>;
  /** Messages alive anywhere in the system (travelling, queued or in process). */
  inSystem: number;
}

/** Sampled counts for one request route: sent by sources and callers, refused by routers, finished. */
export interface RouteCounts {
  sent: number;
  rejected: number;
  completed: number;
}

/** Per-node tunables. Read from DiagramNode.props on load; can be changed live via setNodeProps. */
export interface NodeSimProps {
  /** What the monthly cost hints can't read off the diagram (src/cost/). Playback ignores it. */
  costInputs?: import("../model/prices").CostInputs;
  cache?: import("../model/caching").CacheTable;
  queue?: QueuePolicy;
  resources?: import("../model/autoscaling").ComputeResources;
  autoscaling?: import("../model/autoscaling").AutoscalingConfig;
  /** An authored replicas patch suspends HPA until this is explicitly true. */
  resumeAutoscaling?: boolean;
  api?: import("../model/admission").ApiBehaviour;
  endpoints?: import("../model/admission").ApiEndpoint[];
  scaling?: "fixed" | "auto";
  maxConcurrency?: number;
  /** Immutable lesson/device preset and its revision; behaviour-critical values are pinned alongside. */
  preset?: string;
  presetRevision?: string;
  /** Connections a store accepts. Saved and not used: docs/research/database-limits.md says why. */
  connections?: number;
  /** Services and stores, from p4-w6: a message it did before is answered, and not done again. */
  idempotent?: boolean;
  /** Databases: queries worked on at once, all callers together; the next ones wait. Used from p4-w5; unset: no limit. */
  querySlots?: number;
  /** Broker provisioning metadata, in its profile's ingest unit; no hard ingest ceiling in P2. */
  ingestUnits?: number;
  /** Sources: real messages / second when traffic is on. Default 2. */
  ratePerSec?: number;
  /** Processors / gateways / stores: per-message processing time in ms, never scaled. Defaults by role. */
  latencyMs?: number;
  /** Processors: parallel messages per replica. Default 4. */
  concurrency?: number;
  /** Processors: instances (pods). Effective parallelism = replicas × concurrency. Behind a partitioned log,
   *  at most `partitions` instances per group work; P2 subscriptions/bindings use the full fleet. Default 1. */
  replicas?: number;
  /** 0..1 random spread applied to latencyMs (0.3 ⇒ ±30%). Default 0.2. */
  jitter?: number;
  /** Processors: probability 0..1 that processing a message fails. Default 0. */
  failureRate?: number;
  /** Broker deliveries: requeue (default) or hold the slot and retry in place. */
  retry?: "requeue" | "inplace";
  retryBackoffMs?: number;
  /** Brokers (topic/queue/stream): deliveries before dead-lettering. Default 3; p4 vendor defaults in model/deliveryPolicy. */
  maxDeliveryCount?: number;
  /**
   * Brokers, p4 and later: what happens after the last delivery. `route` (default) follows a drawn dead-letter
   * connection or drops; `built-in` keeps the message in the broker's own dead-letter queue (Service Bus); `redrive`
   * applies the limit only when a dead-letter connection is drawn and otherwise redelivers until retention (SQS);
   * `skip` (p4-w2, Kafka) retries in place at the consumer, then follows a dead-letter connection or skips the record.
   */
  deadLetter?: "route" | "built-in" | "redrive" | "skip";
  /** Brokers, p4 and later: how long a failed delivery stays invisible before redelivery (SQS visibility timeout). */
  redeliveryMs?: number;
  /** Partitioned logs: available instance assignments per group (Kinesis shards). Default 3. P2 subscription/binding fan-out ignores it; legacy/p1 retain role-based limits. */
  partitions?: number;
  /** Partitioned logs whose messages have keys (Kafka, Kinesis, Event Hubs), p4-w3 and later: the part of the messages,
   *  0..1, that one key gets. They all go to partition 1, which one reader reads; the others are spread over every
   *  partition. Default 0: spread evenly. */
  hotKeyShare?: number;
  /** Message type emitted by sources / injection. Default derived from node label. */
  messageType?: string;
  /** Processors: the message type sent downstream. A string renames every message; a map renames by
   *  incoming type ("*" = fallback). Default: unchanged. E.g. { "MemberJoined": "WelcomeEmailRequested" }. */
  emits?: Emits;
  // Network devices (src/stencils/netDevices.ts): gateways with a throughput ceiling. Their stencil's size preset
  // supplies the defaults; any gateway with an explicit `gbps` gets the ceiling too.
  /** Network devices: the size preset (branch, campus or data centre) the defaults come from. */
  size?: "branch" | "campus" | "datacentre";
  /** Network devices: throughput per unit in Gbps (the datasheet figure). Default: the size preset's. */
  gbps?: number;
  /** Average payload in kB (1,000 bytes). Devices convert throughput with it (default 64); brokers retain it as producer metadata only, with no default or ingest enforcement. */
  messageKB?: number;
  /** Network devices: standalone (default), an active-standby pair or an active-active cluster of `replicas` units. */
  ha?: "standalone" | "active-standby" | "active-active";
  /** Network devices: how long an active-standby pair stalls when a unit fails, ms. Default 1000. */
  failoverMs?: number;
  /** Gateways: skip targets that are down (default on for ADCs, off elsewhere). */
  healthChecks?: boolean;
  /** Sources: the request routes they send and in what proportions or rates (request routing R1). */
  trafficMix?: import("../model/requestRouting").TrafficMix;
  /** HTTP routers: ordered rules choosing an outgoing connection by method, path and host (request routing R1). */
  routeTable?: import("../model/requestRouting").RouteTable;
}

/** Per-edge tunables from DiagramEdge.props. */
export interface EdgeSimProps {
  priority?: QueuePriority;
  endpointId?: string;
  caller?: {
    /** W3: this call runs only after the same caller's cache lookup misses. */
    onMiss?: string | null;
    wait?: "blocking" | "non-blocking";
    replyMs?: number;
    deadlineMs?: number | null;
    retry?: import("../model/admission").RetryPolicy;
    /** null explicitly disables an inherited diagram breaker in a saved simulation. */
    breaker?: import("../model/admission").BreakerPolicy | null;
    /** From p3-w2: answers a call that finally failed. null disables an inherited one in a saved simulation. */
    fallback?: import("../model/admission").FallbackPolicy | null;
    poolConnections?: number;
  };
  /** Log consumer group, pub/sub subscription or exchange binding name. Each name receives a copy; readers sharing a name compete. Queues always compete; DLQ routes never subscribe. Default = edge id. */
  group?: string;
  /** Inferred groups follow the consumer id when a connection is copied or reconnected. */
  groupOrigin?: "inferred";
  /** Independent probability for a source/processor/store fan-out copy. Default 1. */
  share?: number;
  /** Marks this edge as the dead-letter path of its source broker. Also inferred when the target
   *  node's label/sublabel matches /dlq|dead.?letter/i on broker-to-broker/store edges. False opts out. */
  dlq?: boolean;
  /** Legacy transit/animation time at 1x. Default 300 (async) / 200 (sync); not physical network latency. */
  travelMs?: number;
  /** Physical one-way delay in ms, unknown when absent. Planning metadata only in P1; never adds to travelMs. */
  networkDelayMs?: number;
  /** Only these message types travel this edge (subscription filter). Supports a trailing "*" wildcard,
   *  e.g. ["Order*"]. Messages matching no outgoing edge of a broker group are simply not delivered to it. */
  filter?: string[];
  /** Rename messages as they leave along this edge (overrides the source node's `emits`). */
  emits?: string;
  /** A deny rule: messages routed here are blocked at the edge's source (counted as blocked, never dropped). */
  deny?: boolean;
  /** A Request out of a source or service: the request route this call sends (an explicit caller address). */
  requestRouteId?: string;
  /** Only requests whose address matches travel this connection (a binding's routing key or header match). */
  requestFilter?: import("../model/requestRouting").RouteMatch;
}

export interface InjectOptions {
  /** Message type label. Default = node's messageType. */
  type?: string;
  /** Spread the injection over this many ms instead of all at once. Default 0. */
  spreadMs?: number;
  /** An explicit request route for every injected message; omitted, a source with a traffic mix uses its mix. */
  routeId?: string;
}

// ---------- Message trace (src/sim/lineage.ts) ----------
// A message's lineage: every hop it and its fan-out copies took, with times. Recorded only for the
// followed message and a bounded history of recent ones, so memory stays capped.

export type TraceStepKind =
  | "cache"
  | "emit" // the root message was created (injection or source traffic) at `node`
  | "copy" // a fan-out copy `id` of `parent` was made at `node` (it leaves on its own edge)
  | "send" // left `node` along `edge` as a `via` particle, arriving at `until`
  | "arrive" // reached `node` along `edge`
  | "start" // `node` began processing it (after any wait in its backlog)
  | "done" // `node` finished it (a broker appended it to its log)
  | "fail" // `node` failed attempt `attempt`
  | "retry" // broker `node` will redeliver it (delivery `attempt` failed)
  | "fallback" // caller `node` answered a failed call from its fallback; `reason` is the call's outcome kind
  | "deadletter" // broker `node` gave up after `attempt` deliveries and sent it to its DLQ edge
  | "drop" // lost at `node` (down, no route); `reason` says why
  | "recover" // not lost after all: a caller above completed on its fallback, so an earlier drop or reject at `node` cost no request
  | "block" // stopped at `node` by a deny rule on its way out: on purpose, never a loss
  | "reject" // refused admission: no processing attempt, retry or caller cascade (`returned`: its broker keeps it)
  | "park" // kept at `node`: a broker with no consumers (a dead-letter queue)
  | "end"; // consumed at `node` (a sink, a store, a final worker)

export interface TraceStep {
  cache?: CacheTrace;
  /** reject: the refused delivery goes back to its broker (p4-w3), so its journey goes on. */
  returned?: true;
  /** Call retry beat; broker delivery attempts keep their existing fields. */
  backoffMs?: number;
  maxAttempts?: number;
  /** Simulation time in ms. */
  t: number;
  kind: TraceStepKind;
  /** The message or copy this step is about. */
  id: number;
  /** Its type at this step (renames show up as a change between steps). */
  type: string;
  node?: string;
  edge?: string;
  /** send: why it's travelling. */
  via?: ParticleKind;
  /** send: when it arrives at the other end. */
  until?: number;
  /** send, via retry: how long it then waits at its broker before it may be delivered again. */
  waitMs?: number;
  /** copy: the message it was copied from. */
  parent?: number;
  /** fail / retry / deadletter: the delivery attempt (1-based). */
  attempt?: number;
  /** drop / end: a short reason. */
  reason?: string;
  /** Request routing: the address's route id, on every step of an addressed message. */
  route?: string;
  /** A router's choice (on its send) or refusal (on reject): the matched rule id, or "default". */
  rule?: string;
  /** The chosen target's share of its rule's eligible weights, 0..1 (on a router's send). */
  weight?: number;
}

export interface CacheTrace {
  fetches?: number;
  outcome: "hit" | "stale" | "miss" | "coalesced" | "not-cached";
  rule?: string;
  item?: number;
  freshMs?: number;
  origin?: string;
  reason?: "no-store" | "method" | "no-match";
}

export interface MessageTrace {
  rootId: number;
  /** The root's type when it was created. */
  type: string;
  /** Where the root was created (or first seen, for a partial trace). */
  origin: string;
  startedAt: number;
  /** When the last copy finished (consumed, dropped or parked); undefined while in flight. */
  endedAt?: number;
  done: boolean;
  /** Recording began after the message was created (its earlier hops are unknown). */
  partial: boolean;
  /** The step cap was reached; later steps are missing. */
  truncated: boolean;
  steps: TraceStep[];
}

/** Enough about a recorded journey to choose one (the slowest, one that dead-lettered). */
export interface TraceSummary {
  rootId: number;
  type: string;
  origin: string;
  startedAt: number;
  endedAt?: number;
  done: boolean;
  partial: boolean;
  retries: number;
  deadLettered: boolean;
  /** When it (or its latest copy to do so) was dead-lettered, simulation ms. Set when `deadLettered`. */
  deadLetteredAt?: number;
  dropped: boolean;
  /** A deny rule stopped it (or a copy): on purpose, not a loss. */
  blocked: boolean;
  rejected?: boolean;
}

/** What the tracer is waiting for: the next message at a node (or anywhere), or the next dead letter. */
export type TraceRequest = { next: "message"; node?: string } | { next: "deadletter" };

export interface MessageTracer {
  /** Keep the lineage of up to `count` recent messages (0: only the followed one). Survives load(). */
  setHistory(count: number): void;
  /** Follow the message (or copy) with this id. Returns its root id, or undefined if it isn't alive. */
  follow(messageId: number): number | undefined;
  /** Follow a root by id: now if it's recorded or alive, otherwise as soon as it's created. */
  followRoot(rootId: number): void;
  /** Follow the next message to arrive at (or start from) a node, or the next one to dead-letter. */
  request(next: TraceRequest): void;
  /** Stop following and forget any pending request. */
  clear(): void;
  /** The followed root id, if any. */
  followed(): number | undefined;
  /** The pending request, if any. */
  pending(): TraceRequest | undefined;
  /** A detached copy of the followed message's trace. */
  current(): MessageTrace | undefined;
  /** A detached copy of a recorded trace. */
  get(rootId: number): MessageTrace | undefined;
  /** Summaries of every recorded trace, oldest first. */
  recent(): TraceSummary[];
}

/** Opaque, in-memory checkpoint. Only the engine that captured it can restore it. */
export interface EngineCheckpoint {
  readonly time: number;
  /** Estimated retained bytes, including shared data charged in full. */
  readonly bytes: number;
}

/** One partition's waiting messages beside all the others', in sampled units. Together they're the group's lag. */
export interface PartitionLag {
  group: string;
  partitions: number;
  /** Counted from 1, as people see it. The one with the most, the first of several. */
  partition: number;
  waiting: number;
  others: number;
}

export interface SimEngine {
  /** Sampled calls waiting for a connection, read without changing playback or its snapshot format. */
  queuedCalls(edgeId: string): number;
  /**
   * Where the messages of a topic with a hot key wait, for the consumer group with the most, read without changing
   * playback or its snapshot format. With a message, the partition that one waits in, if it does. Undefined when the
   * topic has no key, one partition or no reader.
   */
  partitionLag(nodeId: string, message?: number): PartitionLag | undefined;
  /**
   * The replica range a scaled node's policy allows now (its controller at the run's current Capacity ×, after any
   * patch), read without changing playback or its snapshot format; undefined when autoscaling is off.
   */
  replicaBounds(nodeId: string): { min: number; max: number; multiplier: number } | undefined;
  /** Sampled calls this node answered from its own fallbacks. */
  fallbackCalls(nodeId: string): number;
  /** Sampled terminal losses caused by the named timeout edges, including propagated failures. */
  timeoutLosses(edges: ReadonlySet<string>): Record<string, number>;
  /** Message lineage: follow one message and its copies hop by hop. Its state is part of checkpoints. */
  readonly tracer: MessageTracer;
  /** Where each copy still on its way is, or gets to next, by its message's number. Needs LUCK (luck.ts). */
  whereabouts?: (see: (origin: number | undefined, node: string) => void) => void;
  replicaPage(nodeId: string, page?: number): import("./autoscaling").ReplicaRow[];
  /** A resource-enabled node's fleet counts and latest decision, without copying other state. */
  fleet(nodeId: string): import("./autoscaling").FleetReadout | undefined;
  /** A node's deployment since the last restart, in sampled units. */
  deployment(nodeId: string): import("./rollout").RolloutReadout | undefined;
  /** Sampled thread counts without constructing a frame or traversing waiting calls. */
  threadUsage(nodeId: string): { working: number; waiting: number } | undefined;
  checkpoint(): EngineCheckpoint;
  restore(checkpoint: EngineCheckpoint): void;
  /** Detached raw properties currently used by the engine, including runtime overrides. */
  effectiveProps(nodeId: string): Record<string, unknown>;
  /** Immutable raw configuration snapshot, stable until a property change, load or restore. */
  configuration(): Record<string, Record<string, unknown>>;
  /** Clock in ms; inSystem is sampled, pendingInjections counts scheduled batches (never scale it). */
  metrics(): { time: number; inSystem: number; pendingInjections: number };
  /** Read a sampled metric without copying node or rendering state. Runner expectations convert it. */
  measure(metric: Expectation["metric"]): number | undefined;
  /** Messages lost anywhere so far, sampled units: every node's `dropped` plus shed asynchronous work, as the run
   * result counts. */
  lostTotal(node?: string): number;
  /** Bounded real-unit read of one tracked item, independent of display herd selection. */
  observeCacheItem(
    nodeId: string,
    rule: string,
    item: number,
  ): import("./cache/cacheState").CacheItemObservation | undefined;
  /** Replace the diagram being simulated. Resets all state. */
  load(diagram: DiagramFile, cacheRates?: Record<string, Record<string, { rate: number; fetchMs: number }>>): void;
  /**
   * Adds first readers of a topic or queue, with their connections, to the run as it is (docs/SIMULATION.md).
   * The caller decides what can join (src/sim/additions.ts). Throws before anything changes.
   */
  extend(added: Addition): void;
  /** Advance the simulation by dtMs of wall time (multiplied by speed). Internally fixed-step. */
  step(dtMs: number): void;
  /** Full inspection state, including a detached copy of the recent event log. */
  snapshot(): SimSnapshot;
  /** Detached rendering state without edge counters or event-log copies. */
  frame(): SimFrame;
  /** Sampling weight, used by the runner; direct inject still takes simulated counts. */
  setScale(scale: number): void;
  /** Capacity multiplier changes replicas without overwriting base node props. */
  setCapacityMultiplier(multiplier: number): void;
  /** Refresh configured cache expectations without discarding live entries or observations. */
  setCacheRates(rates: Record<string, Record<string, { rate: number; fetchMs: number }>>): void;
  /** Inject `count` sampled messages. For real counts use SimulationRun.inject. */
  inject(nodeId: string, count: number, opts?: InjectOptions): void;
  /** `applying`: called just before it changes anything, and not at all for one that changes nothing. */
  setFault(fault: import("../model/faults").Fault, applying?: () => void): void;
  /**
   * Drills discard latency samples on each effective fault change; Free play stays cumulative. `"sources"`: only what
   * the sources measured, which a drill's report reads, so a run of Free play goes as it did.
   */
  setLatencySinceFault(on: boolean | "sources"): void;
  setNodeStatus(nodeId: string, status: NodeStatus): void;
  setNodeProps(nodeId: string, patch: NodeSimProps): void;
  /** Preflight ordered lifecycle edits without copying or mutating playback state. */
  validateLifecycleActions(actions: readonly { node: string; props: NodeSimProps }[]): void;
  /** Apply patches and an optional capacity multiplier with one incremental allocation pass. */
  setNodePropsBatch(patches: Record<string, NodeSimProps>, capacityMultiplier?: number): void;
  /** Continuous sources are disabled when their sampled rate or per-run volume exceeds the safety budget. */
  trafficLimit(): "rate" | "volume" | "resources" | undefined;
  /** Continuous traffic from every source node at its ratePerSec, subject to trafficLimit(). */
  setTraffic(on: boolean): void;
  /** Time multiplier (0.25 – 8). Default 1. */
  setSpeed(speed: number): void;
  /** Clear all messages and counters, keep the diagram and node statuses/props. */
  reset(): void;
}

/** One message a component handled successfully. */
export interface HandledMessage {
  node: string;
  /** The connections it goes on along; none where its path ends (a cached answer included), nor from a broker. */
  to: readonly string[];
  id: number;
  /** It was a call: its caller waits for the answer, and goes on (or ends) when it has it. */
  answers: boolean;
  /** For such a call: the id of the message its caller is handling, or the caller's caller while that one waits too. */
  job?: number;
  /** Sampled messages, as every counter. */
  dots: number;
  /** Simulated ms. */
  at: number;
  /** Which message it descends from, with `luck`. */
  origin?: number;
  /** The way it came, with `luck`: the same for a copy that is asked or delivered again, and whichever consumer has it. */
  lane?: number;
  /** The share of it a fallback answered, here or further down. */
  degraded: number;
  /** An idempotent component had done it before, and only answered. */
  skipped?: true;
}

/**
 * What a number decides: whether a message takes a connection, fails, how long it takes, which way it goes, which of
 * several equal targets has its turn (spread evenly, as taking turns is), which cached item it asks for, or which
 * partition of a topic with a hot key it goes to.
 */
export type LuckKind = "share" | "failure" | "time" | "route" | "turn" | "item" | "key";

/** Who has the luck: a message its source sent (none for a cache's shared fetch), and which of its copies. */
export interface Lucky {
  family: { readonly origin?: number };
  lane?: number;
}

/**
 * Common random numbers: every random decision about a message comes from the message itself and the place, not from
 * a stream, a cursor or a credit it shares, so the same message has the same luck in two runs whatever happens to the
 * others. It is told, too, what the decisions were and where messages are.
 */
export interface MessageLuck {
  /** A message starts at a source: its number, the same in every run of the same traffic. */
  born(
    family: { readonly alive: number; readonly parked: number },
    node: string,
    type: string,
    at: number,
    route?: string,
  ): number;
  /**
   * 0 up to 1. `visit` is how often this was decided before; without one, every call counts as the next. `targets` is
   * how many take turns.
   */
  draw(who: Lucky, place: string, what: LuckKind, visit?: number, targets?: number): number;
  /** The luck of its own that a copy taking the way `name` gets. */
  lane(from: number | undefined, name: string): number;
  /** What a share or a weight decided: whether this message takes that connection. */
  chose(who: Lucky, connection: string, takes: boolean): void;
  /** A copy leaves along a connection, unless that is cut. */
  left(who: Lucky, connection: string, at: number): void;
  /** A copy got to a component, along a connection unless it started there. */
  arrived(who: Lucky, node: string, at: number, via?: string): void;
  /** What a component's limit had turned away was answered from a caller's fallback after all. */
  answered(node: string, dots: number): void;
}

export interface EngineOptions {
  onLoss?: (loss: LossProvenance) => void;
  /** Told each time a component finishes a message, and which original it descends from: twice for the same one is work
   *  that was repeated or duplicated, which `processed` counts and this can tell apart. Not told of brokers. */
  onProcessed?: (node: string, root: number) => void;
  /** Told of each message a component finishes handling, and where it goes next. Needs LUCK (luck.ts). */
  onHandled?: (handled: HandledMessage) => void;
  /** Off by default: decisions come from the run's own streams, and targets take turns. Needs LUCK (luck.ts). */
  luck?: MessageLuck;
  /** Follows real calls to say where their time went (callPath.ts). Needs LUCK (luck.ts). */
  paths?: import("./callPath").CallPaths;
  /** Optional per-step diagnostic; excluded from ordinary playback. */
  /** Test-only verify hooks (Vitest only; folded out of shipped builds with __TEST_ORACLES__). */
  verifyResources?: (state: import("./resourceInvariants").ResourceState) => void;
  verifyLedger?: (state: import("./resourceInvariants").LedgerInvariantState) => void;
  /** Per-step write-once attempt diagnostic; excluded from ordinary playback. */
  verifyResilience?: (state: import("./resilienceInvariants").ResilienceState) => void;
  verifyOutcomes?: (state: import("./resourceInvariants").OutcomeInvariantState) => void;
  /** Test-only I7 probe: release sampled holds at logical completion (Vitest only; folded out of shipped builds). */
  ledgerHold?: "none";
  /** Test-only partial dots: every injected message carries this many real requests (Vitest only; folded out). */
  injectRepresented?: number;
  /** Test-only I1 oracle (Vitest only; folded out of shipped builds): run at scale 1 with the arrival instants of the scale `setScale` names. Every dot a source
   *  or injection emits arrives as floor-cumulative real requests of that scale (docs/SIMULATION.md, same arrivals). */
  sameArrivals?: true;
  /** PRNG seed for deterministic runs (tests). Default random. */
  seed?: number;
  /** Resolve a stencil id to its sim role. Default uses the stencil registry. */
  roleOf?: (stencilId: string) => SimRole;
  /** Hard cap on live particles; beyond it messages still flow but aren't drawn. Default 1500. */
  maxParticles?: number;
  scale?: number;
  /** Message trace: keep the lineage of this many recent messages (MessageTracer.setHistory). Default 0. */
  traceHistory?: number;
  /** Headless planning: messages (sent and copied) this engine may still create, shared across runs. Creating one
   *  past zero throws WorkBudgetError before anything is allocated. Default: unbounded (playback). */
  messageBudget?: { remaining: number };
}

// ---------- Simulation runner (src/sim/simulation.ts) ----------
// Plays a saved Simulation (src/model/types.ts) on top of an engine: traffic profiles, timeline
// actions, narration notes and live expectations. Pure and deterministic like the engine.

export type ExpectationStatus = "pending" | "pass" | "fail";

export interface ExpectationState {
  id: string;
  label: string;
  status: ExpectationStatus;
  /** Latest measured value in real message units (counts or messages/s). */
  value: number;
}

export interface TimelineMarker {
  atMs: number;
  kind: "note" | "status" | "props" | "inject" | "trace" | "traffic" | "fault";
  label: string;
}

export interface SimulationRunState {
  /** Simulation time in ms since the run started. */
  time: number;
  /** Estimated total length in ms (durationMs, or traffic/timeline end + drain allowance). */
  totalMs: number;
  done: boolean;
  /** True while a pausing note is waiting for resume(). */
  waiting: boolean;
  /** The latest note reached (stays visible until the next note or 6 s pass). */
  note?: { text: string; focus: string[]; atMs: number };
  expectations: ExpectationState[];
  /** Static markers for drawing the timeline (computed once per load; a copy keeps today's words). */
  markers: TimelineMarker[];
  scale?: number;
  multipliers?: { traffic: number; capacity: number };
  /** Each timeline fault window's cost, when the run has fault steps (src/sim/drillReport.ts). */
  drills?: import("./drillReport").DrillWindow[];
}

/** Opaque full-run checkpoint, owned by one runner and invalidated by restart. */
export interface SimulationRunCheckpoint {
  readonly time: number;
  readonly bytes: number;
}

export interface SimulationRun {
  checkpoint(): SimulationRunCheckpoint;
  restore(checkpoint: SimulationRunCheckpoint): void;
  /** Low-level engine: all message metrics and direct injections use sampled units. */
  readonly engine: SimEngine;
  readonly units: SimulationUnits;
  /** Inject a real message count, divided by scale; fractional credit is retained per node/type.
   * Manual injection is independent of the traffic multiplier. Restart clears its credits. */
  inject(nodeId: string, count: number, opts?: InjectOptions): void;
  /** Inject the real count independently at every source, using each source's default type. */
  injectAtSources(count: number, opts?: InjectOptions): void;
  /** Advance by dtMs of wall time (engine speed applies). No-op while waiting on a note or done. */
  step(dtMs: number): void;
  /** Update both the runner clock and engine without replacing caller-owned methods. */
  setSpeed(speed: number): void;
  state(): SimulationRunState;
  /** Partial live patch; restart restores saved multipliers. */
  setMultipliers(patch: { traffic?: number; capacity?: number }): void;
  /** SimEngine.extend, for the script, the drill report and the cache rates around the engine too. */
  extend(added: Addition): void;
  /** Continue after a pausing note. */
  resume(): void;
  /** Start over from t=0 with the same seed. */
  restart(): void;
  /**
   * Timeline trace actions retarget the engine's tracer (on by default). Slow motion's look-ahead
   * turns them off while it follows its own message.
   */
  setTraceActions(on: boolean): void;
}

export interface SimulationRunOptions extends EngineOptions {
  /** Reuse an existing engine (it is re-loaded with the diagram); otherwise one is created. */
  engine?: SimEngine;
}
