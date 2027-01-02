import { Deque } from "../deque";
import { hasServiceTime } from "../defaults";
import { triggerFits } from "../../model/kedaBindings";
import { JOINS } from "../joins";
import { LUCK } from "../luck";
import { cutOnce, onceMore } from "../once";
import { STEP } from "../timing";
import { shareOut } from "../brokerDelivery";
import { deliveryLimit } from "../retryPolicy";
import { deliveryGroup, type ResourceWork } from "../resourceWork";
import { sampledOwners } from "../sampledResources";
import { allocateGroupReplicas, laneWidth, takesAll } from "../topology";
import { allocationWeight } from "../ledger";
import {
  adopt,
  arrangeLines,
  dealPartitions,
  noteKeys,
  orderOf,
  readerFor,
  stagedLines,
  type Lines,
  type Reader,
  seat,
} from "../keyedLines";
import type { BrokerMetric, ScalerTrigger } from "../keda";
import type { Lineage } from "../lineage";
import type { MessageLuck, ParticleKind, SimEventKind, TraceStep, TraceStepKind } from "../types";
import {
  isBroker,
  resourceWork,
  type Node,
  type Group,
  type Work,
  type Message,
  type Delivery,
  type Edge,
  type Trip,
  type DeliveryPart,
} from "./model";

/** Synchronous broker ownership and dispatch; the facade keeps phase ordering. */
export function createBroker(
  nodes: Map<string, Node>,
  groupsByConsumer: Map<string, Group[]>,
  metricGroups: Map<string, Map<string, Group>>,
  lineage: Lineage,
  scale: () => number,
  capacityMultiplier: () => number,
  restricted: (id: string) => boolean,
  dotsOf: (message?: { represented?: number }) => number,
  sizeOf: (message?: { represented?: number }) => number,
  settled: (value: number) => number,
  threadOccupancy: (node: Node) => number,
  slots: (node: Node) => number,
  /** p4-w3: the most calls a managed component takes at once over `edge`. */
  ceiling: (node: Node, edge: Edge) => number,
  scheduleWork: (node: Node, work: Work, destination: "working" | "pending" | "takeovers") => void,
  enqueue: (node: Node, work: Work) => void,
  accepts: (edge: Edge, message: Message, fanout?: boolean, injected?: boolean) => boolean,
  cut: (edge: Edge) => boolean,
  processed: (node: Node, message: Message) => void,
  step: (message: Message, kind: TraceStepKind, node: string, extra?: Partial<TraceStep>) => void,
  gone: (
    node: Node,
    message: Message,
    kind: "end" | "drop" | "block" | "reject" | "deadletter",
    reason: string,
    extra?: Partial<TraceStep>,
  ) => void,
  fanOut: (node: Node, message: Message, count: number) => Message[],
  copy: (node: Node, message: Message) => Message,
  block: (message: Message, edge: Edge, extra?: Partial<TraceStep>) => void,
  log: (kind: SimEventKind, node: Node, message?: Message, detail?: string) => void,
  deliver: (
    edge: Edge,
    message: Message,
    kind: "message" | "dlq",
    delivery?: Delivery,
    extra?: Partial<TraceStep>,
  ) => void,
  drop: (node: Node, message: Message, reason: string, via?: Edge, timeoutOrigin?: string) => void,
  travel: (
    edge: Edge,
    message: Message,
    kind: ParticleKind,
    delivery?: Delivery,
    delay?: number,
    code?: number,
    extra?: Partial<TraceStep>,
  ) => void,
  seed: () => number,
  /** Whether a thread is still taken. */
  working: (thread: number | undefined) => boolean,
  luck?: MessageLuck,
) {
  const place = (broker: Node, group: Group) => JSON.stringify([broker.id, group.name]);

  /** A delivery waits at the node for one of its group's slots there. */
  function stage(group: Group, node: Node, work: Work, first = false): void {
    let queue = group.staged.get(node.id);
    if (!queue) group.staged.set(node.id, (queue = group.keyed ? stagedLines() : new Deque()));
    if (first) queue.unshift(work);
    else queue.push(work);
    node.staged++;
    node.stagedUnits += work.queuedUnits = dotsOf(work.message);
  }

  function indexGroups(): void {
    groupsByConsumer.clear();
    metricGroups.clear();
    for (const broker of nodes.values()) metricGroups.set(broker.id, new Map(broker.groups.map((g) => [g.name, g])));
    for (const broker of nodes.values())
      for (const group of broker.groups)
        for (const id of group.members) {
          const memberships = groupsByConsumer.get(id) ?? [];
          memberships.push(group);
          groupsByConsumer.set(id, memberships);
        }
  }

  function readBrokerMetric(trigger: ScalerTrigger): BrokerMetric | undefined {
    if (trigger.type === "http") return undefined;
    const broker = nodes.get(trigger.source.node);
    if (!broker || broker.status !== "up" || !isBroker(broker) || !triggerFits(trigger.type, broker.stencil)) return;
    const group = metricGroups.get(broker.id)?.get(trigger.source.group ?? "queue");
    if (!group)
      return broker.role === "queue" && !broker.groups.length
        ? { pending: broker.pendingUnits * scale(), outstanding: 0 }
        : undefined;
    return {
      pending: group.pendingUnits * scale(),
      outstanding: group.active * scale(),
      ...(trigger.type === "kafka" ? { partitions: broker.props.partitions } : {}),
    };
  }

  /**
   * How many deliveries may be outstanding (travelling, waiting or in work) against `units` slots of `target`, over
   * an edge that takes `travelMs`. A delivery takes its slot when it arrives, not when it leaves the broker: the
   * slots themselves, plus enough on the way to keep them busy (units × travel ÷ service time, rounded up), plus a
   * prefetch of one so jitter doesn't leave a slot idle. So travel time animates but never limits throughput, and a
   * consumer drains at the rate capacity analysis reports. A target that finishes on arrival (a broker, a sink) or a
   * 0 ms store or gateway is never the limit.
   */
  function outstanding(units: number, target: Node, travelMs: number): number {
    if (!(units > 0)) return 0;
    // p4-w3: a managed component is held to its limit like a processor to its threads, whatever its role.
    const held = !!target.props.admission?.holds;
    const processor = held || target.props.concurrency < Infinity;
    // Only processors, stores and gateways work on what arrives; the rest (sinks, brokers, decorative nodes) finish
    // on arrival whatever latency they have saved, so they never limit a delivery.
    const works = held || hasServiceTime(target.role);
    if (units === Infinity || !works || (!processor && !(target.props.latencyMs > 0))) return Infinity;
    // Real requests, as at scale 1: a processor works on its slots' real requests at a time, so only that many (and
    // what's on the way to them) are held for it, whatever the dot size; the rest is lag at the broker, and a dot
    // larger than the room is delivered in part. A store or gateway serves a sampled dot as one message, so its
    // window is in dots. A 0 ms service is paced as one tick, so a burst can't pull a whole backlog onto the edge.
    let service = processor ? Math.max(STEP, target.props.latencyMs) : target.props.latencyMs;
    // An endpoint may answer sooner than the component does on average.
    if (held)
      for (const api of [target.props.admission!.api, ...target.props.admission!.endpoints.map((e) => e.behaviour)])
        if (api?.latencyMs !== undefined) service = Math.min(service, Math.max(STEP, api.latencyMs));
    const window = Math.ceil(units) + Math.ceil((units * Math.max(STEP, travelMs)) / service) + 1;
    return processor ? window : window * scale();
  }

  /**
   * Real requests of a dot of `size` to deliver into `room` (0: none). A dot that overshoots the room by less than
   * one real request goes whole, as scale 1 delivers a message whenever the window has room; a larger one is split
   * at the room, but never into a part, or a queued remainder, of less than one real request.
   */
  function deliverable(size: number, room: number): number {
    if (room <= 1e-9) return 0;
    if (size - room < 1 - 1e-9) return size;
    return size < 2 ? 0 : Math.min(size - 1, Math.max(1, room));
  }

  /** Real requests outstanding against a target's prefetch window: in work, on the way, queued or staged there. */
  function outstandingAt(target: Node): number {
    return (threadOccupancy(target) + target.incomingUnits + target.pendingUnits + target.stagedUnits) * scale();
  }

  /** The longest travel time to each consumer over a group's routes, deny rules aside: indexed once per load. */
  function travelByConsumer(routes: readonly { to: string; deny: boolean; travelMs: number }[]): Map<string, number> {
    const travel = new Map<string, number>();
    for (const edge of routes) if (!edge.deny) travel.set(edge.to, Math.max(travel.get(edge.to) ?? 0, edge.travelMs));
    return travel;
  }

  function refreshGroupLimit(group: Group): void {
    if (!group.edges[0].from.props.broker?.partitioned) {
      group.limit = Infinity;
      return;
    }
    group.spare = [];
    group.limit = group.members.reduce((sum, id) => {
      const target = nodes.get(id)!,
        assigned = group.allocations.get(id);
      if (!assigned) group.spare.push(id);
      const units = (assigned ?? 0) * laneWidth(target.role, target.props);
      return sum + outstanding(units, target, group.travelTo.get(id) ?? 0);
    }, 0);
  }

  function assignReplicas(changed: Set<string>): void {
    const affected = new Set<Group>();
    const targets = new Set(changed);
    for (const id of changed) {
      const node = nodes.get(id)!;
      node.replicas =
        node.fleet?.ready ??
        node.rollout?.serving ??
        Math.max(1, Math.round(node.props.replicas * capacityMultiplier()));
      for (const group of node.groups) affected.add(group);
      for (const group of groupsByConsumer.get(id) ?? []) affected.add(group);
    }
    for (const id of changed) {
      const node = nodes.get(id)!;
      if (!node.fleet) {
        for (const group of groupsByConsumer.get(id) ?? []) group.drainOwners.delete(id);
        continue;
      }
      const owners = new Map<Group, Set<number>>();
      const sampled = new Map<Group, ResourceWork[]>();
      for (const work of resourceWork(node)) {
        const group = deliveryGroup(work);
        if (!group) continue;
        if (work.cpuParts?.length) {
          const owned = sampled.get(group) ?? [];
          owned.push(work);
          sampled.set(group, owned);
        }
        if (work.replica === undefined || node.fleet.busy.get(work.replica)?.drainAt === undefined) continue;
        const pods = owners.get(group) ?? new Set<number>();
        pods.add(work.replica);
        owners.set(group, pods);
      }
      for (const group of groupsByConsumer.get(id) ?? [])
        group.drainOwners.set(id, (owners.get(group)?.size ?? 0) + sampledOwners(sampled.get(group) ?? []));
    }
    for (const group of affected) {
      const broker = group.edges[0].from;
      group.allocations = allocateGroupReplicas(
        broker.role,
        Math.max(0, broker.props.partitions - [...group.drainOwners.values()].reduce((sum, count) => sum + count, 0)),
        group.members.map((id) => {
          const node = nodes.get(id)!;
          return { id, role: node.role, replicas: node.replicas, lanes: node.props.admission?.lanes };
        }),
        broker.props.broker?.partitioned ?? false,
      );
      refreshGroupLimit(group);
      for (const id of group.members) targets.add(id);
    }
    // More slots for a group: what's staged at its consumers starts now.
    for (const group of affected) drainStaged(group);
    for (const id of targets) {
      const node = nodes.get(id)!;
      const assigned = restricted(id)
        ? (groupsByConsumer.get(id) ?? []).reduce((max, group) => Math.max(max, group.allocations.get(id) ?? 0), 0)
        : node.replicas;
      node.activeReplicas = Math.min(node.replicas, assigned);
    }
  }

  /** Slots a partitioned group may fill at `node`: its assignment. Queues and subscription fan-out use the node pool. */
  function groupUnits(group: Group, node: Node): number {
    if (!group.edges[0].from.props.broker?.partitioned) return Infinity;
    return (
      ((group.allocations.get(node.id) ?? 0) + (group.drainOwners.get(node.id) ?? 0)) * laneWidth(node.role, node.props)
    );
  }

  /**
   * A delivery that arrives takes one of its group's slots at the node and waits its turn there, or, with every one
   * of them taken, is staged until one frees. Deliveries travel ahead of time (see outstanding), but a group never
   * works on more than its partitions allow, even on a consumer with free slots from other inputs.
   */
  function admit(node: Node, work: Work): void {
    const group = work.delivery?.group;
    if (group && !work.held && !hold(group, node, work)) {
      if (work.resumeAtAdmission) node.takeovers = node.takeovers.filter((entry) => entry !== work);
      work.resumeAtAdmission = false;
      stage(group, node, work);
      return;
    }
    scheduleWork(node, work, "pending");
  }

  /**
   * Takes one of the group's slots at `node` for `work` if one is free. Never stages behind nothing: a live
   * reassignment can leave a group no slots at a node while deliveries are on their way to it.
   */
  function hold(group: Group, node: Node, work: Work): boolean {
    if (group.keyed) return holdLane(group, node, work);
    if (work.delivery!.reader) work.delivery!.reader = undefined;
    if (node.fleet && groupUnits(group, node) <= 0) return false;
    const held = group.heldByNode.get(node.id) ?? 0;
    if (node.props.admission?.holds && groupUnits(group, node) < Infinity) {
      // Real requests: a managed component is handed as much of a sampled dot as the group's partitions have
      // room for, and takes the rest when they do (fitDelivery).
      const least = Math.min(1, sizeOf(work.message));
      const room = groupUnits(group, node) - held;
      if (held > 0 && room + 1e-9 < least) return false;
      work.lane = Math.min(sizeOf(work.message), Math.max(room, least));
      group.heldByNode.set(node.id, held + work.lane);
      work.held = true;
      return true;
    }
    if (held > 0 && held >= groupUnits(group, node)) return false;
    group.heldByNode.set(node.id, held + 1);
    work.held = true;
    return true;
  }

  /**
   * A partition's reader works on no more real messages than it has slots, whatever the dot size. A dot that doesn't
   * fit runs on the slots that are free (or is cut there, by a managed component), and keeps them until all of it is done.
   */
  function holdLane(group: Group, node: Node, work: Work): boolean {
    adopt(group, node, work);
    const reader = work.delivery!.reader!;
    const holds = node.props.admission?.holds;
    const real = holds || node.props.concurrency < Infinity;
    const size = real ? sizeOf(work.message) : 1;
    const least = Math.min(1, size);
    const room = Math.max(least, laneWidth(node.role, node.props) - reader.held);
    if (reader.held > 0 && laneWidth(node.role, node.props) - reader.held + 1e-9 < least) return false;
    work.lane = holds ? Math.min(size, room) : allocationWeight(size, room);
    reader.held += work.lane;
    group.heldByNode.set(node.id, (group.heldByNode.get(node.id) ?? 0) + (holds ? work.lane : 1));
    work.held = true;
    return true;
  }

  /** The reader's slots are free again: its next delivery takes them. */
  function freeLane(group: Group, reader: Reader, weight: number): void {
    reader.held = settled(reader.held - weight);
    if (group.keyed) unstageLine(group, reader.node, reader.index);
    else unstage(group, reader.node);
  }

  /** The last request of a sampled dot left its thread (release). */
  function laneDone(node: Node, thread: number): void {
    const lane = node.lanes!.get(thread);
    if (!lane) return;
    node.lanes!.delete(thread);
    freeLane(lane.group, lane.reader, lane.weight);
  }

  /** The work leaves the node (done, or failed back to its broker): its group slot goes to the next staged one. */
  function release(work: Work): void {
    if (!work.held) return;
    work.held = false;
    const { group, edge, reader } = work.delivery!;
    if (reader) {
      const weight = work.lane!,
        count = edge.to.props.admission?.holds ? weight : 1;
      work.lane = undefined;
      group.heldByNode.set(edge.to.id, settled((group.heldByNode.get(edge.to.id) ?? count) - count));
      // A sampled dot's answer comes before its last request is done: its thread says when that is.
      const thread = [work.thread, work.localThread].find(working);
      if (thread !== undefined) (edge.to.lanes ??= new Map()).set(thread, { group, reader, weight });
      else freeLane(group, reader, weight);
      return;
    }
    const lane = work.lane ?? 1;
    work.lane = undefined;
    group.heldByNode.set(edge.to.id, settled((group.heldByNode.get(edge.to.id) ?? lane) - lane));
    unstage(group, edge.to);
  }

  /** Staged deliveries of `group` at `node` join its queue, in arrival order, while the group has slots there. */
  function unstage(group: Group, node: Node): void {
    if (group.keyed) {
      for (const reader of (group.staged.get(node.id) as Lines<Work> | undefined)?.numbers() ?? [])
        unstageLine(group, node, reader);
      return;
    }
    const waiting = group.staged.get(node.id) as Deque<Work> | undefined;
    while (waiting?.length && hold(group, node, waiting.peek()!)) {
      const work = waiting.shift()!;
      node.stagedUnits = --node.staged ? node.stagedUnits - work.queuedUnits! : 0;
      enqueue(node, work);
    }
  }

  function unstageLine(group: Group, node: Node, reader: number): void {
    const waiting = group.staged.get(node.id) as Lines<Work> | undefined;
    for (let work; (work = waiting?.line(reader)?.peek()) && hold(group, node, work); enqueue(node, work)) {
      waiting!.take(reader);
      node.stagedUnits = --node.staged ? node.stagedUnits - work.queuedUnits! : 0;
    }
  }

  function drainStaged(group: Group): void {
    for (const id of group.members) unstage(group, nodes.get(id)!);
  }

  /** A broker keeps ownership until acknowledgement; its prefetch budget follows occupied threads. */
  function suspendDelivery(work: Work): void {
    const d = work.delivery;
    if (!d || d.offThread) return;
    d.offThread = true;
    d.group.offThread += d.units;
    d.group.offByNode.set(d.edge.to.id, (d.group.offByNode.get(d.edge.to.id) ?? 0) + d.units);
    if (d.reader) d.reader.off += d.units;
  }

  function wakeDelivery(work: Work): void {
    const d = work.delivery;
    if (!d?.offThread) return;
    d.offThread = false;
    d.group.offThread = settled(d.group.offThread - d.units);
    d.group.offByNode.set(d.edge.to.id, settled((d.group.offByNode.get(d.edge.to.id) ?? d.units) - d.units));
    if (d.reader) d.reader.off = settled(d.reader.off - d.units);
  }

  /** A delivery left its consumer (acknowledged, or on its way back): its dots leave the group's counters. */
  function settleDelivery(d: Delivery): void {
    if (d.reader) d.reader.active = settled(d.reader.active - d.units);
    d.group.active = settled(d.group.active - d.units);
    d.group.activeByNode[d.edge.to.id] = settled((d.group.activeByNode[d.edge.to.id] ?? d.units) - d.units);
  }

  /** The topic's lines follow its settings: on load, on reset and after an edit, never for a message. */
  function arrange(topic: Node): void {
    if (!topic.props.hotKeyShare && !topic.keys) return;
    noteKeys(topic, seed());
    arrangeLines(topic, nodes, drainStaged);
  }

  /** A message waits for a group of the topic: a new one, one that comes back, or one that was kept until it had readers. */
  function join(topic: Node, group: Group, message: Message): void {
    if (group.keyed) seat(topic, message);
    group.pending.push(message);
    group.pendingUnits += dotsOf(message);
    topic.brokerPending++;
  }

  function publish(node: Node, message: Message): void {
    processed(node, message);
    if (node.keys) {
      // Once for all groups, and also when there is none yet.
      message.order = ++node.keys.count;
      message.place = LUCK && luck ? luck.draw(message, node.id, "key", 0) : undefined;
      seat(node, message);
    } else if (message.order) message.order = message.place = undefined; // It had them in another topic.
    if (!node.groups.length) {
      // A queue without a consumer (including a DLQ queue) retains its backlog, until one is added (shareKept).
      enqueue(node, { message, remaining: 0 });
      message.family.parked++;
      if (message.family.trace) {
        step(message, "park", node.id);
        lineage.settle(message.family);
      }
      return;
    }
    share(node, message);
  }

  /** A message goes to every group that takes it. */
  function share(node: Node, message: Message): void {
    const accepting = node.groups.filter((group) => group.edges.some((edge) => accepts(edge, message)));
    if (!accepting.length) {
      gone(node, message, "end", "no subscription accepts it");
      return;
    }
    const copies = fanOut(node, message, accepting.length);
    accepting.forEach((group, i) => {
      if (LUCK && luck) copies[i].lane = luck.lane(copies[i].lane, place(node, group));
      copies[i].once = onceMore(node, copies[i].once, group.name);
      join(node, group, copies[i]);
    });
  }

  /** The topic or queue has its first readers: what it kept is theirs, in order, as if it came now. */
  function shareKept(node: Node, kept: readonly Work[]): void {
    if (!JOINS) return;
    for (const { message } of kept) {
      message.family.parked--;
      lineage.reopen(message.family);
      share(node, message);
    }
  }

  function returned(trip: Trip): void {
    const { broker, group } = trip.delivery!;
    settleDelivery(trip.delivery!);
    trip.message = {
      ...trip.delivery!.original,
      attempts: trip.message.attempts,
      // A partial dot (a throttle split's admitted part) is redelivered at its own size.
      represented: trip.message.represented,
      once: trip.message.once,
      workMs: trip.message.workMs,
      travelMs: trip.message.travelMs,
      requested: trip.message.requested,
    };
    if (trip.message.attempts >= deliveryLimit(broker, trip.edge.to.stencil)) {
      // A denied dead-letter route blocks the message at the broker: on purpose, so not dead-lettered either.
      if (broker.dlq?.deny && accepts(broker.dlq, trip.message)) block(trip.message, broker.dlq);
      else if (broker.dlq && accepts(broker.dlq, trip.message)) {
        broker.deadLettered += dotsOf(trip.message);
        log("deadletter", broker, trip.message, `${trip.message.attempts} deliveries`);
        lineage.deadLettered(trip.message, broker.id, trip.message.attempts);
        deliver(broker.dlq, trip.message, "dlq");
      } else if (broker.props.deadLetter === "built-in") {
        // P4: the broker's own dead-letter subqueue keeps it (Service Bus); nothing is lost and no edge is drawn.
        broker.deadLettered += dotsOf(trip.message);
        log("deadletter", broker, trip.message, `${trip.message.attempts} deliveries; built-in dead-letter queue`);
        lineage.deadLettered(trip.message, broker.id, trip.message.attempts);
        gone(broker, trip.message, "deadletter", "built-in dead-letter queue");
      } else if (broker.props.deadLetter === "skip")
        // P4 `skip` (Kafka): the consumer commits past the record. It stays in the log, but is never processed.
        drop(
          broker,
          trip.message,
          `skipped after ${trip.message.attempts} ${trip.message.attempts === 1 ? "delivery" : "deliveries"}; offset committed`,
        );
      else drop(broker, trip.message, "delivery limit; no DLQ edge");
    } else join(broker, group, trip.message);
  }

  /** What a reader had and didn't start comes back, before anything newer: the last of `messages` is next. */
  function giveBack(topic: Node, group: Group, messages: Message[]): void {
    if (group.keyed) {
      for (const message of messages) seat(topic, message);
      (group.pending as Lines<Message>).putBack(messages, orderOf);
    } else for (const message of messages) group.pending.unshift(message);
    for (const message of messages) group.pendingUnits += dotsOf(message);
    topic.brokerPending += messages.length;
  }

  /** Real requests `edge`'s consumer can still take from `group`: its prefetch window, and its partitions' (or `reader`'s). */
  function consumerRoom(broker: Node, group: Group, edge: Edge, reader?: Reader): number {
    const target = edge.to;
    const limit = target.props.admission?.holds ? ceiling(target, edge) : slots(target);
    let room = outstanding(limit, target, edge.travelMs) - outstandingAt(target);
    // Each endpoint has a window of its own: what waits for a busy one doesn't keep another's messages at the broker.
    const sharing = groupsByConsumer.get(target.id)!;
    if (target.props.admission?.holds && sharing.length > 1)
      for (const other of sharing)
        if (!other.edges.some(({ to, endpointId }) => to === target && endpointId === edge.endpointId))
          room += ((other.activeByNode[target.id] ?? 0) - (other.offByNode.get(target.id) ?? 0)) * scale();
    if (!broker.props.broker?.partitioned) return room;
    if (reader) {
      // Each of the component's readers has a dot on its way ahead of time.
      const own = readerRoom(reader, edge);
      const most = room + (group.allocations.get(target.id) ?? 1) * scale() - 1;
      return most < own ? Math.min(own, most + surplus(group, edge)) : own;
    }
    const units = (group.allocations.get(target.id) ?? 0) * laneWidth(target.role, target.props);
    return Math.min(
      room,
      outstanding(units, target, edge.travelMs) -
        ((group.activeByNode[target.id] ?? 0) - (group.offByNode.get(target.id) ?? 0)) * scale(),
    );
  }

  /** As outstanding, with a dot instead of a message on its way ahead of time: a large one can answer all at once. */
  const readerRoom = (reader: Reader, edge: Edge): number =>
    scale() -
    1 +
    outstanding(laneWidth(edge.to.role, edge.to.props), edge.to, edge.travelMs) -
    (reader.active - reader.off) * scale();

  const surpluses = new Map<Edge, number>();
  /** What the component's readers have beyond their own room, since an edit: a busy one can't keep another waiting. */
  function surplus(group: Group, edge: Edge): number {
    let sum = surpluses.get(edge);
    if (sum === undefined) {
      sum = 0;
      for (const reader of group.keyed!.readers.get(edge.to.id)?.values() ?? [])
        sum += Math.max(0, -readerRoom(reader, edge));
      surpluses.set(edge, sum);
    }
    return sum;
  }

  /**
   * Where the dot at the front of `group` goes now: parts by connection, in real requests. Routes take turns from the
   * group's cursor, as at scale 1, and the cursor moves past the last that took a part.
   *
   * A deny rule delivers nothing and reserves no slot, so it's decided first: when it's the next ready route the dot
   * goes to it whole, whatever the consumers' or the group's room (as on master). Otherwise the next consumers with
   * room in turn (at most one per real request, up to the next deny rule, whose turn comes with the next dot) share
   * the dot out (shareOut): equal parts capped by each route's room, what none has room for staying queued. A route's
   * room is its consumer's prefetch window over that route (it depends on the route's travel time), as on master:
   * parallel routes to one consumer each have their own (sharing one is a known gap, docs/backlog). The consumers
   * share the group's room. Each part, and a remainder left queued, keeps at least one real request (see
   * deliverable); a dot of less than two goes whole to the next consumer with room, as every dot does at scale 1.
   */
  function planDelivery(broker: Node, group: Group, message: Message): DeliveryPart[] {
    const size = sizeOf(message),
      count = group.edges.length;
    // With luck of its own, each delivery of a message has its own turn, whoever came before.
    const own =
      LUCK && luck && count > 1
        ? Math.floor(luck.draw(message, place(broker, group), "turn", message.attempts, count) * count)
        : undefined;
    const groupRoom = group.limit - (group.active - group.offThread) * scale();
    const rooms = new Map<Edge, number>();
    const roomOf = (edge: Edge) => {
      let room = rooms.get(edge);
      if (room === undefined)
        rooms.set(edge, (room = Math.max(0, Math.min(groupRoom, consumerRoom(broker, group, edge)))));
      return room;
    };
    const most = size < 2 ? 1 : Math.floor(size + 1e-9);
    const picked: DeliveryPart[] = [];
    for (let offset = 0; offset < count && picked.length < most; offset++) {
      const index = ((LUCK && own !== undefined ? own : group.cursor) + offset) % count;
      const edge = group.edges[index];
      if (cut(edge) || !accepts(edge, message)) continue;
      if (edge.deny) {
        if (picked.length) break;
        return [{ index, edge, part: size }];
      }
      if (edge.to.status !== "up") continue;
      const room = roomOf(edge);
      if (size < 2 ? !deliverable(size, room) : room <= 1e-9) continue;
      picked.push({ index, edge, part: 0 });
    }
    if (!picked.length) return [];
    if (size < 2) {
      picked[0].part = deliverable(size, roomOf(picked[0].edge));
      return picked;
    }
    let capacity = 0;
    for (const p of picked) capacity += roomOf(p.edge);
    const total = deliverable(size, Math.min(capacity, groupRoom));
    if (!total) return [];
    // One recipient takes it all: deliverable already allows its overshoot of less than one real request.
    if (picked.length === 1) {
      picked[0].part = total;
      return picked;
    }
    const { parts, left } = shareOut(
      total,
      picked.map((p) => roomOf(p.edge)),
    );
    picked.forEach((p, i) => (p.part = parts[i]));
    // No room took a whole request: the roomiest consumer takes it, overshooting by less than one, as one would.
    if (left >= total - 1e-9) {
      const roomiest = picked.reduce((a, b) => (roomOf(b.edge) > roomOf(a.edge) ? b : a));
      if (total - roomOf(roomiest.edge) < 1 - 1e-9) roomiest.part = total;
    }
    // A sliver no window has room for rides with the largest part rather than stay queued alone.
    else if (left > 1e-9 && (left < 1 - 1e-9 || size - (total - left) < 1 - 1e-9)) {
      const largest = picked.reduce((a, b) => (b.part > a.part ? b : a));
      largest.part += left;
    }
    return picked.filter((p) => p.part > 0);
  }

  /** Sends `part` of a waiting message along `edge`: all of it, or a piece that leaves the rest waiting. */
  function hand(node: Node, group: Group, message: Message, edge: Edge, part: number, reader?: Reader): void {
    const whole = part >= sizeOf(message) - 1e-9;
    const delivered = whole ? message : { ...copy(node, message), attempts: message.attempts, represented: part };
    if (!whole) {
      message.represented = sizeOf(message) - part;
      cutOnce(message, delivered, message.represented, part);
    }
    group.pendingUnits = settled(group.pendingUnits - dotsOf(delivered));
    if (edge.deny) {
      deliver(edge, delivered, "message");
      return;
    }
    const units = dotsOf(delivered);
    group.active += units;
    group.activeByNode[edge.to.id] = (group.activeByNode[edge.to.id] ?? 0) + units;
    const delivery: Delivery = { broker: node, group, edge, original: delivered, units };
    if (reader) {
      reader.active += units;
      delivery.reader = reader;
    }
    travel(edge, delivered, "message", delivery);
  }

  /** Each reader takes from its own partitions in turn, while it has room. What doesn't fit keeps its place in its line. */
  function pullKeyed(node: Node, group: Group): void {
    const keyed = group.keyed!,
      lines = group.pending as Lines<Message>;
    if (!lines.length) return;
    surpluses.clear();
    // A deny rule always has room: with a full reader (or none at all) it gets what that one can't take.
    const denies = group.edges.some((edge) => edge.deny && !cut(edge));
    // With filters, who takes a message isn't always the partition's reader: each one's first message says.
    const filters = !group.edges.every(takesAll);
    if (!dealPartitions(group, nodes, cut)) {
      for (const number of denies ? lines.numbers() : []) while (lines.line(number) && handFrom(node, group, number));
      return;
    }
    for (const reader of [...keyed.waiting]) {
      const { ready } = reader;
      let sent = false;
      for (let tries = ready.length; tries > 0;) {
        if (
          !denies &&
          !filters &&
          !group.edges.some(
            (edge) => edge.to === reader.node && !cut(edge) && consumerRoom(node, group, edge, reader) > 1e-9,
          )
        )
          break;
        const number = ready.shift()!;
        const went = handFrom(node, group, number, reader);
        if (lines.line(number)) ready.push(number);
        tries = went ? ready.length : tries - 1;
        sent ||= went;
      }
      // Readers of one component share its room: who got some waits behind the others next time.
      if (!ready.length || sent) keyed.waiting.delete(reader);
      if (ready.length && sent) keyed.waiting.add(reader);
    }
  }

  /** The first message of a partition goes to its reader, or a part of it: false when it has to wait. */
  function handFrom(node: Node, group: Group, number: number, reader?: Reader): boolean {
    const keyed = group.keyed!,
      lines = group.pending as Lines<Message>;
    const message = lines.line(number)!.peek()!;
    const ways = group.edges.filter((edge) => !cut(edge) && accepts(edge, message));
    if (!ways.length) return false;
    const turn = group.cursor % ways.length;
    let part = 0;
    let edge: Edge | undefined = ways[turn];
    if (!edge.deny)
      // Its own reader, or, for a type that one doesn't take, a reader of the next member that does.
      for (let after = 0; after < keyed.members.length; after++) {
        if (after) reader = readerFor(keyed, number, after);
        const own = ways.filter((way) => way.to === reader!.node && !way.deny);
        if (!own.length) continue;
        for (let i = 0; i < own.length && !part; i++) {
          edge = own[(group.cursor + i) % own.length];
          part = deliverable(sizeOf(message), consumerRoom(node, group, edge, reader));
        }
        break;
      }
    if (!part) {
      edge = edge.deny ? edge : ways.find((way) => way.deny);
      if (!edge) return false;
      part = sizeOf(message);
    }
    group.cursor++;
    if (part >= sizeOf(message) - 1e-9) {
      lines.take(number);
      node.brokerPending--;
    }
    hand(node, group, message, edge, part, reader);
    return true;
  }

  function pull(node: Node): void {
    if (node.status !== "up" || !node.brokerPending) return;
    for (const group of node.groups) {
      if (group.keyed) {
        pullKeyed(node, group);
        continue;
      }
      const pending = group.pending as Deque<Message>;
      while (pending.length) {
        const message = pending.peek()!;
        const size = sizeOf(message);
        const parts = planDelivery(node, group, message);
        if (!parts.length) break;
        const total = parts.reduce((sum, p) => sum + p.part, 0);
        if (total >= size - 1e-9) {
          pending.shift();
          node.brokerPending--;
        }
        for (const p of parts) hand(node, group, message, p.edge, p.part);
        group.cursor = (parts.at(-1)!.index + 1) % group.edges.length;
        if (total < size - 1e-9) break;
      }
    }
  }
  return [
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
  ] as const;
}
