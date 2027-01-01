import { describe, expect, it } from "vitest";
import { hpaLesson, kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile } from "../model/types";
import { fuzzSeeds } from "../test/fuzzSeeds";
import { createEngine, observeEngineEvents } from "./engine";
import { assertLedgerInvariants, assertResourceInvariants } from "./resourceInvariants";
import { mulberry32 } from "./rng";

/**
 * A second count of a topic with a hot key. It hears of each message once, when the topic gets it. From then on it works
 * out by itself, from the rules in docs/SIMULATION.md ("A hot key"), which partition the message is in and who reads it,
 * and compares that with where the engine has it. It uses none of the engine's or the feature's functions.
 */
interface Message {
  id: number;
  type: string;
  represented?: number;
  attempts: number;
  seat?: { partition?: number };
  family: { root: number };
}
interface Delivery {
  group: Group;
  edge: { to: Consumer };
  original: Message;
  reader?: { index: number };
}
interface Work {
  message: Message;
  thread?: number;
  delivery?: Delivery;
}
interface Group {
  name: string;
  members: string[];
  edges: { deny: boolean; cut?: boolean; filter?: string[]; to: Consumer }[];
  allocations: Map<string, number>;
  pending: Iterable<Message>;
  pendingUnits: number;
  active: number;
  staged: Map<string, Iterable<Work>>;
}
interface Consumer {
  id: string;
  status: string;
  props: { concurrency: number; partitions: number; hotKeyShare?: number };
  pending: Iterable<Work>;
  resume: Iterable<Work>;
  working: Work[];
  takeovers: Work[];
  calls: Map<number, { work: Work }>;
  processed: number;
  dropped: number;
  deadLettered: number;
  blocked: number;
  groups: Group[];
  lanes?: Map<number, unknown>;
}
interface State {
  time: number;
  nodes: Iterable<Consumer>;
  ledger: { reservations: Map<number, { scope: string; weight: number }> };
  trips: Iterable<{ message: Message; kind: string; echo?: boolean; delivery?: Delivery }>;
}

/** FNV-1a of the seed, the topic's id and "key", and the first Mulberry32 number of that: where the places start. */
function firstPlace(seed: number, topic: string): number {
  let hash = (2166136261 ^ seed) >>> 0;
  for (const c of `${topic}\0key`) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  return mulberry32(hash)();
}

class SecondCount {
  /** Messages the topic got, and of each what is still somewhere: when it came, and its partition once it has one. */
  private published = 0;
  private known = new Map<number, { order: number; partition?: number }>();
  private fresh: number[] = [];
  private readonly start: number;
  /** The topic's settings, as this test made them. */
  private share: number;
  private partitions: number;
  /** By group and message, in real messages: what was left of it, and whether a reader has had it. */
  private left = new Map<string, Map<number, { real: number; handed: boolean }>>();
  private arrived = 0;
  /** By group and delivery: who had it at the last look. */
  private reader = new Map<string, string>();
  /** By group: the readers in a row, member and number, each time they were others since the last look. */
  private rows = new Map<string, { id: string; index: number }[][]>();
  private idle = new Map<string, number>();
  /** Threads that work for a reader, and those that did at the last look. */
  private threads = new Map<number, string>();
  /** By group and delivery: it had one of the consumer's slots at the last look, when a reader had this many. */
  private slots = new Map<string, number>();
  /** What was checked, so that a count that checks nothing fails. */
  readonly checked = { partitions: 0, readers: 0, passedOn: 0, joined: 0 };

  constructor(
    private readonly scale: number,
    seed: number,
    topic: { partitions: number; hotKeyShare: number },
  ) {
    this.start = firstPlace(seed, "topic");
    this.share = topic.hotKeyShare;
    this.partitions = topic.partitions;
  }

  private partitionAt(order: number): number {
    const place = (this.start + order * ((Math.sqrt(5) - 1) / 2)) % 1;
    if (place < this.share) return 0;
    return Math.min(this.partitions - 1, Math.floor(((place - this.share) / (1 - this.share)) * this.partitions));
  }
  publish(root: number) {
    const order = ++this.published;
    this.known.set(root, { order, partition: this.share ? this.partitionAt(order) : undefined });
    this.fresh.push(root);
  }
  /** Joins a line: one of the partitions there are now. It keeps the one it has, if that is still there. */
  private place(root: number) {
    const message = this.known.get(root)!;
    message.partition =
      message.partition === undefined ? this.partitionAt(message.order) : message.partition % this.partitions;
  }
  /** An edit of the topic, before the engine goes on: what waits is dealt out again. */
  edited(state: State, props: { hotKeyShare?: number; partitions?: number }) {
    const off = !this.share;
    this.share = props.hotKeyShare ?? this.share;
    this.partitions = props.partitions ?? this.partitions;
    // Without a key no slot is a reader's: what was started then counts for nobody's.
    if (!this.share || off) this.threads.clear();
    if (!this.share) return;
    const topic = [...state.nodes].find(({ id }) => id === "topic")!;
    for (const group of topic.groups) for (const message of group.pending) this.place(message.family.root);
  }

  private row(group: Group) {
    return group.members.flatMap((id) =>
      group.edges.some((edge) => edge.to.id === id && !edge.cut && !edge.deny && edge.to.status === "up")
        ? Array.from({ length: group.allocations.get(id) ?? 0 }, (_, index) => ({ id, index }))
        : [],
    );
  }
  /** Partition p belongs to reader p mod all. A type its member doesn't take goes to the next member that does. */
  private readerOf(group: Group, owners: { id: string; index: number }[], partition: number, type: string) {
    const own = owners[partition % owners.length];
    if (!own) return undefined;
    const takes = (id: string) =>
      group.edges.some(
        (edge) => edge.to.id === id && !edge.cut && (!edge.filter?.length || edge.filter.includes(type)),
      );
    if (takes(own.id)) return `${own.id}:${own.index}`;
    const members = [...new Set(owners.map(({ id }) => id))];
    for (let after = 1; after < members.length; after++) {
      const id = members[(members.indexOf(own.id) + after) % members.length];
      if (takes(id)) return `${id}:${partition % owners.filter((owner) => owner.id === id).length}`;
    }
    return undefined;
  }

  /** Who reads now: asked before the engine goes on, and each time it did. */
  note(state: State) {
    for (const group of [...state.nodes].find(({ id }) => id === "topic")!.groups) {
      const rows = this.rows.get(group.name) ?? [];
      this.rows.set(group.name, rows);
      const row = this.row(group);
      if (JSON.stringify(rows.at(-1)) !== JSON.stringify(row)) rows.push(row);
    }
  }

  look(state: State) {
    const nodes = new Map([...state.nodes].map((node) => [node.id, node]));
    const topic = nodes.get("topic")!;
    const fail = (text: string) => {
      throw new Error(`${text} at ${state.time}`);
    };
    const fresh = new Set(this.fresh);
    this.fresh = [];
    let real = 0;
    const seen = topic.groups.map((group) => {
      const trips = [...state.trips].filter((trip) => trip.delivery?.group === group && !trip.echo);
      const works = new Set<Work>();
      for (const id of group.members) {
        const node = nodes.get(id)!;
        for (const list of [
          node.pending,
          node.resume,
          node.working,
          node.takeovers,
          group.staged.get(id) ?? [],
          [...node.calls.values()].map((call) => call.work),
        ])
          for (const work of list) if (work.delivery?.group === group) works.add(work);
      }
      return { group, trips, works, waiting: [...group.pending] };
    });
    if (this.share)
      for (const { waiting, works, trips } of seen) {
        // What was under way at an edit has a partition when it's back, or when it gets to a reader without one.
        for (const message of waiting) this.place(message.family.root);
        for (const { message } of [...works, ...trips.filter(({ delivery }) => delivery!.reader)])
          if (this.known.get(message.family.root)!.partition === undefined) this.place(message.family.root);
      }
    const threads = new Map<number, string>();
    const load = new Map<string, number>();
    const started = new Map<string, number>();
    const slots = new Map<string, number>();
    const reading = new Map<string, string>();
    for (const { group, trips, works, waiting } of seen) {
      const now = new Map<number, { real: number; handed: boolean }>();
      const put = (message: Message, handed: boolean) => {
        const size = message.represented ?? this.scale;
        const { root } = message.family;
        const at = now.get(root);
        now.set(root, { real: (at?.real ?? 0) + size, handed: handed || !!at?.handed });
        return size;
      };
      let waits = 0,
        away = 0;
      for (const message of waiting) waits += put(message, message.attempts > 0);
      for (const { message } of [...trips, ...works]) away += put(message, true);
      if (Math.abs(waits - group.pendingUnits * this.scale) > 1e-6) fail(`${group.name}: ${waits} wait, not its count`);
      if (Math.abs(away - group.active * this.scale) > 1e-6) fail(`${group.name}: ${away} are away, not its count`);

      // No message grows, or comes back from nowhere.
      const before = this.left.get(group.name);
      for (const [root, is] of now) {
        const was = before?.get(root) ?? (fresh.has(root) ? { real: this.scale, handed: false } : undefined);
        if (!was) fail(`message ${root} is back`);
        if (is.real > was!.real + 1e-6) fail(`message ${root} grew from ${was!.real} to ${is.real}`);
        real += is.real;
      }

      if (this.share) {
        const first = new Map<number, Message>();
        /** By partition, the oldest message no reader has had yet. */
        const oldest = new Map<number, number>();
        for (const message of waiting) {
          const { root } = message.family;
          const { order, partition } = this.known.get(root)!;
          if (message.seat?.partition !== partition)
            fail(`${group.name}: message ${root} is in partition ${message.seat?.partition}, not ${partition}`);
          this.checked.partitions++;
          if (!first.has(partition!)) first.set(partition!, message);
          if (!now.get(root)!.handed && !before?.get(root)?.handed)
            oldest.set(partition!, Math.min(oldest.get(partition!) ?? Infinity, order));
        }

        const owners = this.row(group);
        const rows = this.rows.get(group.name)!;
        const busy = new Set<string>();
        const staged = new Set(group.members.flatMap((id) => [...(group.staged.get(id) ?? [])]));
        for (const item of [...trips, ...works]) {
          const { delivery, message } = item;
          const { original, edge, reader } = delivery!;
          const key = `${group.name}:${original.id}`;
          if (!reader) continue;
          const at = `${edge.to.id}:${reader.index}`;
          // A function takes a dot apart where it is: the parts stay with the reader that had all of it.
          const part = `${group.name}:${message.family.root} ${at}`;
          reading.set(part, "");
          const there = works.has(item as Work) || ("kind" in item && item.kind === "retry");
          if (there && this.reader.has(part)) reading.set(key, at);
          // What a reader has stays there. One without a partition left gives back what it didn't start, and then the
          // rules say who gets it next.
          else if (this.reader.get(key) !== at) {
            const { order, partition } = this.known.get(message.family.root)!;
            // It was handed out by one of the rows there were since the last look: two when an edit or a scaler changed it.
            const may = rows.map((row) => this.readerOf(group, row, partition!, message.type));
            // It was on its way before the topic had a key, and joins a reader where it arrives.
            const joins = this.unread.has(`${group.name}:${message.family.root}`);
            if (joins) may.push(...rows.map((row) => this.joining(row, edge.to.id, partition!)));
            if (!may.includes(at))
              fail(`${group.name}: message ${message.family.root} of partition ${partition} is with ${at}, not ${may}`);
            this.checked.readers++;
            if (joins) this.checked.joined++;
            if (rows.every((row) => row.length && row[partition! % row.length].id !== edge.to.id))
              this.checked.passedOn++;
            // Each partition is handed out in order.
            const next = oldest.get(partition!) ?? Infinity;
            if (!joins && !original.attempts && !before?.get(message.family.root)?.handed && next < order)
              fail(`${group.name}: partition ${partition} skipped a message`);
          }
          reading.set(key, at);
          busy.add(at);
          if (!works.has(item as Work) || staged.has(item as Work)) continue;
          slots.set(key, Math.max(edge.to.props.concurrency, this.slots.get(key) ?? 0));
          const { thread } = item as Work;
          if (thread === undefined) continue;
          const who = `${group.name}:${at}`;
          threads.set(thread, who);
          if (!this.threads.has(thread)) started.set(who, Math.max(started.get(who) ?? 0, slots.get(key)!));
        }
        // A reader with something waiting is never without work for long.
        const stuck = new Set<string>();
        for (const [partition, message] of first) {
          const reader = this.readerOf(group, owners, partition, message.type);
          if (reader && !busy.has(reader)) stuck.add(`${group.name}:${reader}`);
        }
        for (const key of [...this.idle.keys()])
          if (key.startsWith(`${group.name}:`) && !(rows.length === 1 && stuck.has(key))) this.idle.delete(key);
        for (const key of stuck) {
          if (!this.idle.has(key)) this.idle.set(key, state.time);
          else if (state.time - this.idle.get(key)! > 1000) fail(`${key} doesn't read`);
        }
      } else
        for (const { message, delivery } of [...trips, ...works]) {
          const { root } = message.family;
          const { reader, original, edge } = delivery!;
          // A reader that had it before the key was turned off goes on with it.
          if (!reader) this.unread.add(`${group.name}:${root}`);
          else {
            reading.set(`${group.name}:${original.id}`, `${edge.to.id}:${reader.index}`);
            reading.set(`${group.name}:${root} ${edge.to.id}:${reader.index}`, "");
          }
        }
      const under = new Set([...trips, ...works].map(({ message }) => `${group.name}:${message.family.root}`));
      for (const key of this.unread) if (key.startsWith(`${group.name}:`) && !under.has(key)) this.unread.delete(key);
      for (const [root, is] of now) is.handed ||= !!before?.get(root)?.handed;
      this.left.set(group.name, now);
      const takes = (type: string) => group.edges.some((edge) => !edge.filter?.length || edge.filter.includes(type));
      this.arrived += [...fresh].filter((root) => takes(this.types.get(root)!)).length * this.scale;
    }
    if (this.share) {
      // A thread can outlive its message: the last requests of a sampled dot.
      for (const [id, reader] of this.threads)
        if (!threads.has(id) && state.ledger.reservations.has(id)) threads.set(id, reader);
      for (const [id, reader] of threads) {
        load.set(reader, (load.get(reader) ?? 0) + (state.ledger.reservations.get(id)?.weight ?? 0));
      }
      // With fewer slots, or other partitions, what has a slot goes on, but nothing gets one beyond.
      for (const [reader, most] of started)
        if (load.get(reader)! > most + 1e-6) fail(`${reader} works on ${load.get(reader)} of ${most}`);
      this.threads = threads;
    }
    this.reader = reading;
    this.slots = slots;
    this.rows.clear();
    const still = new Set([...this.left.values()].flatMap((roots) => [...roots.keys()]));
    for (const root of this.known.keys()) if (!still.has(root)) this.known.delete(root);
    // What is no longer there was finished or given up, and is counted once.
    const ended =
      topic.dropped +
      topic.deadLettered +
      topic.blocked +
      topic.groups.flatMap((group) => group.members).reduce((sum, id) => sum + nodes.get(id)!.processed, 0);
    const gone = this.arrived - real;
    if (Math.abs(gone - ended * this.scale) > 1e-5 * Math.max(1, this.arrived))
      fail(`${gone} are gone, and ${ended * this.scale} were finished or given up`);
    return { left: real, lanes: [...nodes.values()].reduce((sum, node) => sum + (node.lanes?.size ?? 0), 0) };
  }
  /** By group and message: it left the topic while that had no key, and isn't back yet. */
  private unread = new Set<string>();
  private joining(row: { id: string }[], id: string, partition: number) {
    return `${id}:${partition % Math.max(1, row.filter((reader) => reader.id === id).length)}`;
  }
  /** By message: its type, which says who takes it. */
  readonly types = new Map<number, string>();
}

const LOGS = ["kafka.topic", "azure.event-hubs", "aws.kinesis", "confluent.cloud", "aws.msk", "generic.event-store"];

function world(seed: number) {
  const random = mulberry32(seed * 7919);
  const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
  const scale = pick([1, 1, 1, 2, 5, 10]);
  const partitions = pick([1, 2, 3, 6, 7, 12, 64]);
  const d: DiagramFile = {
    format: "diagrams/v2",
    title: "hot",
    planning: { revision: pick(["p4-w3", "p4-w4"]) },
    nodes: [
      { id: "source", stencil: "client.browser", label: "Shops", x: 0, y: 0, props: {} },
      { id: "other", stencil: "client.browser", label: "Other", x: 0, y: 0, props: {} },
      {
        id: "topic",
        stencil: pick(LOGS),
        label: "Orders",
        x: 0,
        y: 0,
        props: {
          partitions,
          hotKeyShare: pick([0.05, 0.2, 0.4, 0.7, 1]),
          maxDeliveryCount: pick([2, 4]),
          redeliveryMs: pick([0, 200]),
          ...(random() < 0.5 ? { deadLetter: "route" } : {}),
        },
      },
      { id: "store", stencil: "generic.database", label: "Store", x: 0, y: 0, props: { latencyMs: 30 } },
      { id: "dead", stencil: "kafka.topic", label: "Dead", x: 0, y: 0 },
    ],
    edges: [
      { id: "in", from: "source", to: "topic" },
      { id: "in-2", from: "other", to: "topic" },
      ...(random() < 0.5 ? [{ id: "dlq", from: "topic", to: "dead", props: { dlq: true } }] : []),
    ],
  } as DiagramFile;
  let capacity = Infinity;
  const consumers: string[] = [];
  for (let g = 0, groups = pick([1, 1, 2]); g < groups; g++)
    for (let m = 0, members = pick([1, 1, 2, 3]); m < members; m++) {
      const id = `reader-${g}-${m}`;
      consumers.push(id);
      const lambda = random() < 0.15;
      const scaled = !lambda && random() < 0.35;
      const latencyMs = pick([20, 50, 100, 300]);
      const concurrency = pick([1, 2, 3, 4]);
      const replicas = pick([1, 2, 3, 8]);
      const keda = kedaLesson("kafka", { node: "topic", group: `g${g}` });
      const least = pick([0, 1]);
      Object.assign(keda.controller, {
        pollingMs: 1000,
        cooldownMs: 3000,
        minReplicas: least,
        initialReplicas: least,
        maxReplicas: 8,
      });
      keda.controller.settings.syncMs = 1000;
      const hpa = hpaLesson();
      hpa.controller.settings.syncMs = 1000;
      d.nodes.push({
        id,
        stencil: lambda ? "aws.lambda" : "service.dotnet",
        label: id,
        x: 0,
        y: 0,
        props: {
          latencyMs,
          jitter: pick([0, 0.2, 0.5]),
          failureRate: pick([0, 0, 0.2]),
          retry: pick(["requeue", "inplace"]),
          ...(lambda ? {} : { concurrency, replicas }),
          ...(scaled
            ? {
                resources: {
                  ...resourceLesson(),
                  cpuMsPerMessage: pick([0, 10, 40]),
                  startup: { delayMs: 500, jitterFraction: pick([0, 0.5]) },
                  terminationGraceMs: pick([0, 2000]),
                },
                autoscaling: pick([keda, hpa, { mode: "off" }]),
              }
            : {}),
        } as Record<string, unknown>,
      });
      capacity = Math.min(capacity, ((lambda ? 1 : concurrency) * Math.min(replicas, partitions) * 1000) / latencyMs);
      d.edges.push({
        id: `read-${id}`,
        from: "topic",
        to: id,
        props: {
          group: `g${g}`,
          travelMs: pick([50, 100, 600]),
          filter: pick([undefined, undefined, ["Shops"], ["Other"]]),
        },
      });
      if (random() < 0.2)
        d.edges.push({
          id: `again-${id}`,
          from: "topic",
          to: id,
          props: { group: `g${g}`, travelMs: 100, filter: pick([undefined, ["Other"]]) },
        });
      if (random() < 0.4) d.edges.push({ id: `call-${id}`, from: id, to: "store", kind: "sync" });
    }
  const rate = Math.min(300, Math.max(3, capacity * pick([0.3, 0.8, 1.5])));
  const others = pick([0, 0.3]);
  d.nodes[0].props = { ratePerSec: rate * (1 - others) };
  d.nodes[1].props = { ratePerSec: rate * others };
  return { d, scale, random, pick, consumers };
}

/** Plays one random system, looks at it twenty times a second, then lets it finish. */
function play(seed: number) {
  const { d, scale, random, pick, consumers } = world(seed);
  const count = new SecondCount(scale, seed, d.nodes[2].props as { partitions: number; hotKeyShare: number });
  let state: State | undefined;
  let listens = true;
  const engine = createEngine({
    seed,
    maxParticles: 0,
    verifyLedger(s) {
      // The engine hands over iterators that can be read once.
      const all = { ...s, nodes: [...s.nodes], trips: [...(s.trips ?? [])] };
      assertLedgerInvariants(all);
      state = all as unknown as State;
      if (listens) count.note(state);
    },
    verifyResources: seed % 3 ? undefined : assertResourceInvariants,
  });
  observeEngineEvents(engine, (event) => {
    if (!listens || event.kind !== "process" || event.nodeId !== "topic") return;
    count.publish(event.messageId!);
    count.types.set(event.messageId!, event.text.includes("Other") ? "Other" : "Shops");
  });
  engine.load(d);
  engine.setScale(scale);
  engine.setTraffic(true);
  const run = (ms: number) => {
    let last;
    for (let at = 0; at < ms; at += 50) {
      if (state) count.note(state);
      engine.step(50);
      last = count.look(state!);
    }
    return last!;
  };
  run(5000);
  for (let i = 0; i < 14; i++) {
    const id = pick(consumers);
    switch (pick(["status", "status", "cut", "readers", "slots", "topic", "topic", "burst", "back", "multiplier"])) {
      case "status":
        engine.setNodeStatus(id, pick(["up", "down", "paused"]));
        break;
      case "cut":
        engine.setFault({ kind: "link", edge: `read-${id}`, cut: random() < 0.5 });
        break;
      case "readers":
        engine.setNodeProps(id, { replicas: pick([1, 2, 5, 12]) });
        break;
      case "slots":
        engine.setNodeProps(id, { concurrency: pick([1, 2, 6]), latencyMs: pick([20, 100]) });
        break;
      case "multiplier":
        engine.setCapacityMultiplier(pick([0.5, 1, 2]));
        break;
      case "topic": {
        const props = pick([{ hotKeyShare: pick([0, 0.1, 0.9]) }, { partitions: pick([1, 4, 20]) }]);
        count.edited(state!, props);
        engine.setNodeProps("topic", props);
        break;
      }
      case "burst":
        engine.inject(pick(["source", "other"]), pick([5, 40]));
        break;
      case "back": {
        // Forward, back, and forward again: the same run.
        const checkpoint = engine.checkpoint();
        const ahead = () => {
          for (let t = 0; t < 2000; t += 50) engine.step(50);
          return JSON.stringify(engine.snapshot());
        };
        listens = false;
        count.note(state!);
        const first = ahead();
        engine.restore(checkpoint);
        expect(ahead()).toBe(first);
        engine.restore(checkpoint);
        listens = true;
        // The run's objects are new ones.
        state = undefined;
        break;
      }
    }
    run(pick([200, 1000, 3000]));
  }
  engine.setTraffic(false);
  // A service without a partition reads nothing, also what only it takes: as with an even spread.
  if ([...state!.nodes].find(({ id }) => id === "topic")!.props.partitions < consumers.length) {
    count.edited(state!, { partitions: 20 });
    engine.setNodeProps("topic", { partitions: 20 });
  }
  for (const id of consumers) {
    engine.setNodeStatus(id, "up");
    engine.setFault({ kind: "link", edge: `read-${id}`, cut: false });
    engine.setNodeProps(id, { failureRate: 0, latencyMs: 20, replicas: 8, concurrency: 50 });
  }
  // One function call at a time takes a while for what a hot key left behind, but there is always less of it.
  let end = run(20_000);
  while (end.left || end.lanes) {
    const before = end;
    end = run(20_000);
    expect(end.left + end.lanes, "what is left").toBeLessThan(before.left + before.lanes);
  }
  return count.checked;
}

describe("a topic with a hot key, counted a second time", () => {
  const all: Record<string, number> = {};
  const { HOT_KEYS_COUNT = 60, HOT_KEYS_SEED, HOT_KEYS_SHARD } = process.env;
  const seeds = fuzzSeeds(Number(HOT_KEYS_COUNT), HOT_KEYS_SEED, HOT_KEYS_SHARD);
  it.each(seeds)(
    "system %i",
    (seed) => {
      for (const [what, count] of Object.entries(play(seed))) all[what] = (all[what] ?? 0) + count;
    },
    60_000,
  );
  // Of the usual seeds only: a replay or a shard may miss one.
  it.skipIf(seeds.length !== 60 || !!HOT_KEYS_SHARD)("saw each of the rules at work", () => {
    expect(all.partitions).toBeGreaterThan(100_000);
    expect(all.readers).toBeGreaterThan(10_000);
    expect(all.passedOn).toBeGreaterThan(500);
    expect(all.joined).toBeGreaterThan(20);
  });
});
