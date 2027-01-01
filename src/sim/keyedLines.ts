import { Deque } from "./deque";
import { drawStream, streamSeed } from "./routeMatching";
import type { Group, Message, Node, Work } from "./engine/model";

/**
 * A topic where one key gets more messages than the others (`hotKeyShare`, docs/SIMULATION.md): each partition is a line
 * of its own, read by one reader. Every other topic keeps one line for each group (`Group.pending`), and none of this runs.
 */
export interface Keyed {
  /** The topic's settings that its lines were made for. */
  partitions: number;
  /** Members that can read now, and how many readers each has. Partition p belongs to reader p mod all of them. */
  members: { node: Node; readers: number }[];
  total: number;
  /** By member, its readers by number: made when first needed, and kept while messages are still with them. */
  readers: Map<string, Map<number, Reader>>;
  /** Readers with something waiting in a partition of theirs. */
  waiting: Set<Reader>;
}

/** A message's place in a log it was published to. All copies of it, one for each group, have the same object. */
export interface Seat {
  /** Messages the topic had got by then. */
  order: number;
  /** Where its key puts it, 0 up to 1, if its own luck decides that (EngineOptions.luck). */
  place?: number;
  /** Only once the topic has a hot key, and then kept: a message doesn't move when the key's share changes. */
  partition?: number;
}

/** One thread pool (a replica) of a consumer, or one call of a function, that reads some partitions alone. */
export interface Reader {
  node: Node;
  /** Which of its member's readers it is: also the replica that does its CPU work. */
  index: number;
  /** Dots handed to it and not yet acknowledged, and those of them that wait for a reply off its threads. */
  active: number;
  off: number;
  /** Real messages its slots are taken by. */
  held: number;
  /** Its partitions with something waiting, in turn. */
  ready: Deque<number>;
}

/** Lines by number with one order of their own each, behind the few questions a Deque answers. */
export class Lines<T> {
  private lines = new Map<number, Deque<T>>();
  private count = 0;
  /** Lines that were empty until something joined them, for whoever hands them out. */
  woken: number[] = [];

  constructor(
    private readonly lineOf: (item: T) => number,
    private readonly wakes: boolean,
  ) {}

  get length(): number {
    return this.count;
  }
  line(number: number): Deque<T> | undefined {
    return this.lines.get(number);
  }
  numbers(): number[] {
    return [...this.lines.keys()];
  }
  private join(item: T): Deque<T> {
    const number = this.lineOf(item);
    let line = this.lines.get(number);
    if (!line) {
      this.lines.set(number, (line = new Deque()));
      if (this.wakes) this.woken.push(number);
    }
    this.count++;
    return line;
  }
  push(item: T): void {
    this.join(item).push(item);
  }
  unshift(item: T): void {
    this.join(item).unshift(item);
  }
  take(number: number): T | undefined {
    const line = this.lines.get(number);
    const item = line?.shift();
    if (line) this.count--;
    if (line && !line.length) this.lines.delete(number);
    return item;
  }
  /** What was taken from the lines comes back, before anything that is newer in the same line. */
  putBack(items: readonly T[], order: (item: T) => number): void {
    for (const item of items) this.push(item);
    for (const number of new Set(items.map(this.lineOf))) {
      const sorted = [...this.lines.get(number)!].sort((a, b) => order(a) - order(b));
      const line = new Deque<T>();
      for (const item of sorted) line.push(item);
      this.lines.set(number, line);
    }
  }
  /** The next of any line. */
  shift(): T | undefined {
    for (const number of this.lines.keys()) return this.take(number);
    return undefined;
  }
  find(test: (item: T) => boolean): T | undefined {
    for (const item of this) if (test(item)) return item;
    return undefined;
  }
  *[Symbol.iterator](): IterableIterator<T> {
    for (const line of this.lines.values()) yield* line;
  }
  clear(): void {
    this.lines.clear();
    this.count = 0;
    this.woken = [];
  }
}

const partitionOf = (message: Message) => message.seat!.partition!;
export const orderOf = (message: Message) => message.seat!.order;
const readerOf = (work: Work) => work.delivery!.reader!.index;
export const stagedLines = () => new Lines<Work>(readerOf, false);

/** Partition 1 is the hot key's. All other messages are spread over every partition, that one too. `u` is 0 up to 1. */
export const partitionFor = (u: number, share: number, partitions: number): number =>
  u < share ? 0 : Math.min(partitions - 1, Math.floor(((u - share) / (1 - share)) * partitions));

/** The topic's next message takes its place. `place`: by the message's own luck. */
export function nextSeat(topic: Node, seed: number, place?: number): Seat {
  topic.keys ??= { start: drawStream(streamSeed(seed, topic.id, "key")).value, count: 0 };
  return { order: ++topic.keys.count, place, partition: undefined };
}

/**
 * The message has one of the topic's partitions: the one it had, unless that is gone. Where its key puts it comes from a
 * counter's golden-ratio steps, not the run's random numbers: any stretch of messages then has nearly the exact share, and
 * nothing else in the run draws differently.
 */
export function seat({ keys, props: { hotKeyShare, partitions } }: Node, message: Message): void {
  const own = message.seat!;
  own.partition =
    own.partition === undefined
      ? partitionFor(own.place ?? (keys!.start + own.order * 0.6180339887498949) % 1, hotKeyShare!, partitions)
      : own.partition % partitions;
}

export function readerAt(keyed: Keyed, node: Node, index: number): Reader {
  let readers = keyed.readers.get(node.id);
  if (!readers) keyed.readers.set(node.id, (readers = new Map()));
  let reader = readers.get(index);
  if (!reader) readers.set(index, (reader = { node, index, active: 0, off: 0, held: 0, ready: new Deque<number>() }));
  return reader;
}

/** A delivery that left before the topic had a key joins one of its consumer's readers. */
export function adopt(group: Group, node: Node, work: Work): void {
  const delivery = work.delivery!;
  if (delivery.reader) return;
  seat(delivery.broker, delivery.original);
  const readers = Math.max(1, group.allocations.get(node.id) ?? 1);
  delivery.reader = readerAt(group.keyed!, node, partitionOf(delivery.original) % readers);
  delivery.reader.active += delivery.units;
}

/** Gives the topic's groups a line for each partition, or one line again, as its settings say now. */
export function arrangeLines(topic: Node, nodes: ReadonlyMap<string, Node>, drain: (group: Group) => void): void {
  const { hotKeyShare, partitions } = topic.props;
  for (const group of topic.groups) {
    const keyed = group.keyed;
    if (hotKeyShare ? keyed?.partitions === partitions : !keyed) continue;
    // Lines that become one are read in the order of the topic.
    const waiting = [...group.pending].sort((a, b) => orderOf(a) - orderOf(b));
    if (hotKeyShare) {
      group.pending = new Lines<Message>(partitionOf, true);
      for (const message of waiting) seat(topic, message);
      group.keyed = { partitions, members: [], total: 0, readers: keyed?.readers ?? new Map(), waiting: new Set() };
    } else {
      group.pending = new Deque();
      delete group.keyed;
    }
    for (const message of waiting) group.pending.push(message);
    if (hotKeyShare && keyed) continue;
    for (const [id, queue] of group.staged) {
      const works = [...queue];
      const next = group.keyed ? stagedLines() : new Deque<Work>();
      for (const work of group.keyed
        ? works
        : works.sort((a, b) => orderOf(a.delivery!.original) - orderOf(b.delivery!.original))) {
        if (group.keyed) adopt(group, nodes.get(id)!, work);
        else work.delivery!.reader = undefined;
        next.push(work);
      }
      group.staged.set(id, next);
    }
    drain(group);
  }
}

/** Who reads partition `number`, or, for a message that one doesn't take, a reader of the member `after` it. */
export function readerFor(keyed: Keyed, number: number, after = 0): Reader {
  let left = number % keyed.total,
    at = 0;
  while (left >= keyed.members[at].readers) left -= keyed.members[at++].readers;
  if (!after) return readerAt(keyed, keyed.members[at].node, left);
  const { node, readers } = keyed.members[(at + after) % keyed.members.length];
  return readerAt(keyed, node, number % readers);
}

/** Deals the partitions out again when a member came, left, or has another number of readers. False: nobody reads. */
export function dealPartitions(
  group: Group,
  nodes: ReadonlyMap<string, Node>,
  cut: (edge: Group["edges"][number]) => boolean,
): boolean {
  const keyed = group.keyed!;
  const lines = group.pending as Lines<Message>;
  const members: Keyed["members"] = [];
  for (const id of group.members) {
    const node = nodes.get(id)!;
    const readers = group.allocations.get(id);
    if (readers && node.status === "up" && group.edges.some((edge) => edge.to === node && !edge.deny && !cut(edge)))
      members.push({ node, readers });
  }
  if (
    members.length !== keyed.members.length ||
    members.some(({ node, readers }, i) => keyed.members[i].node !== node || keyed.members[i].readers !== readers)
  ) {
    keyed.members = members;
    keyed.total = members.reduce((sum, { readers }) => sum + readers, 0);
    for (const readers of keyed.readers.values()) for (const reader of readers.values()) reader.ready.clear();
    keyed.waiting.clear();
    lines.woken = lines.numbers();
  }
  if (!keyed.total) {
    lines.woken = [];
    return false;
  }
  for (const number of lines.woken) {
    const reader = readerFor(keyed, number);
    reader.ready.push(number);
    keyed.waiting.add(reader);
  }
  lines.woken = [];
  return true;
}
