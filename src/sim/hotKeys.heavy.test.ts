import { describe, expect, it } from "vitest";
import { hpaLesson, kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile } from "../model/types";
import { fuzzSeeds } from "../test/fuzzSeeds";
import { createEngine, observeEngineEvents } from "./engine";
import { assertLedgerInvariants, assertResourceInvariants } from "./resourceInvariants";
import { mulberry32 } from "./rng";
import type { NodeSimProps } from "./types";

/**
 * A second count of a topic with a hot key. It sees what was published, one event for each message, and then only looks
 * at where messages are. It doesn't ask the engine which reader has one, whose turn it is, or how partitions are chosen.
 */
interface Message {
  id: number;
  represented?: number;
  attempts: number;
  partition?: number;
  family: { root: number };
}
interface Work {
  message: Message;
  thread?: number;
  delivery?: { group: Group };
}
interface Group {
  name: string;
  members: string[];
  edges: { deny: boolean; cut?: boolean; to: Consumer }[];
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
  trips: Iterable<{ message: Message; kind: string; echo?: boolean; delivery?: { group: Group } }>;
}

class SecondCount {
  private published: number[] = [];
  private seen = 0;
  /** By group and message: what was left of it, where it was, and whether it has been handed out. */
  private left = new Map<string, Map<number, { real: number; partition: number; handed: boolean }>>();
  private gone = 0;
  private arrived = 0;
  private last = new Map<string, number>();
  private readers = new Map<string, string>();
  private idle = new Map<string, number>();
  /** Messages that were with a reader when the readers changed. */
  private old = new Set<number>();
  private dealt = 0;
  /** Threads, by the partition of what they work on. Those that had work when the readers changed don't count. */
  private threads = new Map<number, { group: string; partition: number; old: boolean }>();
  /** Since the topic's settings last changed. */
  counts: number[] = [];

  constructor(private readonly scale: number) {}

  publish(root: number) {
    this.published.push(root);
  }
  /** An edit of the key or the partitions deals messages out again: where they are now is where they belong. */
  edited() {
    this.left.clear();
    this.last.clear();
    this.counts = [];
    this.readers.clear();
    this.gone = -1;
  }

  look(state: State) {
    const nodes = new Map([...state.nodes].map((node) => [node.id, node]));
    const topic = nodes.get("topic")!;
    const share = topic.props.hotKeyShare;
    const fail = (text: string) => {
      throw new Error(`${text} at ${state.time}`);
    };
    const fresh = this.published.slice(this.seen);
    this.seen = this.published.length;
    const restart = this.gone < 0;
    // What was there at an edit keeps the place it got then.
    if (restart) this.dealt = this.published.at(-1) ?? 0;
    const partitions = new Map<number, number>();
    let real = 0;
    for (const group of topic.groups) {
      const now = new Map<number, { real: number; partition: number; handed: boolean }>();
      const put = (message: Message, handed: boolean) => {
        const size = message.represented ?? this.scale;
        const { root } = message.family;
        const at = now.get(root);
        if (share && root > this.dealt && message.partition === undefined) fail(`message ${root} has no partition`);
        if (at && share && root > this.dealt && at.partition !== message.partition)
          fail(`message ${root} is in two partitions`);
        now.set(root, {
          real: (at?.real ?? 0) + size,
          partition: message.partition ?? 0,
          handed: handed || !!at?.handed,
        });
        return size;
      };
      let waits = 0,
        away = 0;
      const waiting = new Map<number, number>(),
        busy = new Map<number, number>();
      for (const message of group.pending) {
        const size = put(message, message.attempts > 0);
        waits += size;
        waiting.set(message.partition!, (waiting.get(message.partition!) ?? 0) + size);
      }
      for (const trip of state.trips)
        if (trip.delivery?.group === group && !trip.echo) {
          away += put(trip.message, true);
          busy.set(trip.message.partition!, 1);
        }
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
      for (const work of works) {
        away += put(work.message, true);
        busy.set(work.message.partition!, 1);
      }
      if (Math.abs(waits - group.pendingUnits * this.scale) > 1e-6) fail(`${group.name}: ${waits} wait, not its count`);
      if (Math.abs(away - group.active * this.scale) > 1e-6) fail(`${group.name}: ${away} are away, not its count`);

      // No message grows, comes back from nowhere, or changes its partition.
      const before = this.left.get(group.name);
      if (!restart) {
        for (const [root, is] of now) {
          const was = before?.get(root) ?? (fresh.includes(root) ? { real: this.scale, ...is } : undefined);
          if (!was) fail(`message ${root} is back`);
          if (is.real > was!.real + 1e-6) fail(`message ${root} grew from ${was!.real} to ${is.real}`);
          if (share && root > this.dealt && before?.has(root) && was!.partition !== is.partition)
            fail(`message ${root} changed partition`);
        }
      }
      for (const { real: size } of now.values()) real += size;

      if (share) {
        // Every group has the same partition for a message.
        for (const [root, { partition }] of now) {
          if (root > this.dealt && (partitions.get(root) ?? partition) !== partition)
            fail(`groups disagree about ${root}`);
          partitions.set(root, partition);
        }
        // Each partition is handed out in order.
        const newest = new Map<number, number>();
        const first = new Map<number, number>();
        for (const [root, is] of now) {
          const { partition } = is;
          const key = `${group.name}:${partition}`;
          const earlier = root <= this.dealt || before?.get(root)?.handed;
          const handed = (is.handed ||= !!earlier);
          if (handed && !earlier) {
            if (root < (this.last.get(key) ?? 0)) fail(`message ${root} was handed out late`);
            newest.set(partition, Math.max(newest.get(partition) ?? 0, root));
          }
          if (!handed) first.set(partition, Math.min(first.get(partition) ?? Infinity, root));
        }
        for (const [partition, root] of newest) {
          if ((first.get(partition) ?? Infinity) < root) fail(`partition ${partition} skipped a message`);
          this.last.set(`${group.name}:${partition}`, root);
        }

        // The rule as the docs say it: partition p belongs to reader p modulo the readers of the members that can read.
        const owners = group.members.flatMap((id) =>
          group.edges.some((edge) => edge.to.id === id && !edge.cut && !edge.deny && edge.to.status === "up")
            ? Array.from({ length: group.allocations.get(id) ?? 0 }, () => nodes.get(id)!)
            : [],
        );
        const signature = owners.map((node) => `${node.id}:${node.props.concurrency}`).join();
        const changed = restart || this.readers.get(group.name) !== signature;
        this.readers.set(group.name, signature);
        for (const work of works) {
          if (work.thread === undefined) continue;
          const known = this.threads.get(work.thread);
          if (!known)
            this.threads.set(work.thread, { group: group.name, partition: work.message.partition!, old: changed });
        }
        // Messages that are on their way to a reader, or with it, finish there.
        if (changed) for (const [root, { handed }] of now) if (handed) this.old.add(root);
        for (const work of works)
          if (this.old.has(work.message.family.root) && work.thread !== undefined)
            this.threads.get(work.thread)!.old = true;
        if (changed) for (const thread of this.threads.values()) if (thread.group === group.name) thread.old = true;
        const load = new Map<number, number>();
        for (const [id, { group: name, partition, old }] of this.threads) {
          const thread = state.ledger.reservations.get(id);
          if (!thread) this.threads.delete(id);
          else if (name === group.name && !old && owners.length) {
            const reader = partition % owners.length;
            load.set(reader, (load.get(reader) ?? 0) + thread.weight);
          }
        }
        for (const [reader, slots] of load)
          if (slots > owners[reader].props.concurrency + 1e-6)
            fail(`reader ${reader} of ${group.name} works on ${slots} of ${owners[reader].props.concurrency}`);

        // A reader with something waiting is never without work for long.
        const active = new Set([...busy.keys()].map((partition) => partition % owners.length));
        for (let reader = 0; reader < owners.length; reader++) {
          const key = `${group.name}:${reader}`;
          const stuck =
            !changed &&
            !active.has(reader) &&
            [...waiting.keys()].some((partition) => partition % owners.length === reader);
          if (!stuck) this.idle.set(key, state.time);
          else if (state.time - (this.idle.get(key) ?? state.time) > 1000) fail(`reader ${reader} doesn't read`);
        }
      }
      this.left.set(group.name, now);
    }
    if (share && !restart)
      for (const root of fresh) {
        const partition = partitions.get(root);
        if (partition === undefined) fail(`message ${root} never waited`);
        this.counts[partition!] = (this.counts[partition!] ?? 0) + 1;
      }
    // What is no longer there was finished or given up, and is counted once.
    const ended =
      topic.dropped +
      topic.deadLettered +
      topic.blocked +
      topic.groups.flatMap((group) => group.members).reduce((sum, id) => sum + nodes.get(id)!.processed, 0);
    this.arrived += fresh.length * topic.groups.length * this.scale;
    const gone = this.arrived - real;
    if (Math.abs(gone - ended * this.scale) > 1e-5 * Math.max(1, this.arrived))
      fail(`${gone} are gone, and ${ended * this.scale} were finished or given up`);
    this.gone = gone;
    return { left: real, lanes: [...nodes.values()].reduce((sum, node) => sum + (node.lanes?.size ?? 0), 0) };
  }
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
      Object.assign(keda.controller, { pollingMs: 1000, cooldownMs: 3000, maxReplicas: 8 });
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
        } as NodeSimProps,
      });
      capacity = Math.min(capacity, ((lambda ? 1 : concurrency) * Math.min(replicas, partitions) * 1000) / latencyMs);
      d.edges.push({
        id: `read-${id}`,
        from: "topic",
        to: id,
        props: { group: `g${g}`, travelMs: pick([50, 100, 600]) },
      });
      if (random() < 0.4) d.edges.push({ id: `call-${id}`, from: id, to: "store", kind: "sync" });
    }
  d.nodes[0].props = { ratePerSec: Math.min(300, Math.max(3, capacity * pick([0.3, 0.8, 1.5]))) };
  return { d, scale, random, pick, consumers };
}

/** Plays one random system, looks at it ten times a second, then lets it finish. */
function play(seed: number) {
  const { d, scale, random, pick, consumers } = world(seed);
  const count = new SecondCount(scale);
  let state: State | undefined;
  const engine = createEngine({
    seed,
    maxParticles: 0,
    verifyLedger(s) {
      // The engine hands over iterators that can be read once.
      const all = { ...s, nodes: [...s.nodes] };
      assertLedgerInvariants(all);
      state = all as unknown as State;
    },
    verifyResources: seed % 3 ? undefined : assertResourceInvariants,
  });
  observeEngineEvents(engine, (event) => {
    if (event.kind === "process" && event.nodeId === "topic") count.publish(event.messageId!);
  });
  engine.load(d);
  engine.setScale(scale);
  engine.setTraffic(true);
  const run = (ms: number) => {
    let last;
    for (let at = 0; at < ms; at += 50) {
      engine.step(50);
      last = count.look(state!);
    }
    return last!;
  };
  run(5000);
  const even = count.counts.slice();
  const published = even.reduce((sum, n) => sum + (n ?? 0), 0);
  const { partitions, hotKeyShare: share } = d.nodes[1].props as { partitions: number; hotKeyShare: number };
  for (let p = 0; p < partitions; p++) {
    const expected = published * ((1 - share) / partitions + (p ? 0 : share));
    expect(Math.abs((even[p] ?? 0) - expected), `partition ${p} of ${partitions} at ${share}`).toBeLessThan(2.5);
  }
  for (let i = 0; i < 14; i++) {
    const id = pick(consumers);
    switch (pick(["status", "status", "cut", "readers", "slots", "topic", "burst", "back", "multiplier"])) {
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
      case "topic":
        engine.setNodeProps("topic", pick([{ hotKeyShare: pick([0, 0.1, 0.9]) }, { partitions: pick([1, 4, 20]) }]));
        count.edited();
        break;
      case "burst":
        engine.inject("source", pick([5, 40]));
        break;
      case "back": {
        // Forward, back, and forward again: the same run.
        const checkpoint = engine.checkpoint();
        const ahead = () => {
          for (let t = 0; t < 2000; t += 50) engine.step(50);
          return JSON.stringify(engine.snapshot());
        };
        const quiet = count.publish;
        count.publish = () => {};
        const first = ahead();
        engine.restore(checkpoint);
        expect(ahead()).toBe(first);
        engine.restore(checkpoint);
        count.publish = quiet;
        break;
      }
    }
    run(pick([200, 1000, 3000]));
  }
  engine.setTraffic(false);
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
}

describe("a topic with a hot key, counted a second time", () => {
  it.each(fuzzSeeds(60, process.env.HOT_KEYS_SEED))("system %i", (seed) => play(seed), 60_000);
});
