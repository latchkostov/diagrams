import { Deque } from "./deque";
import { drawStream, streamSeed } from "./routeMatching";
import type { Group, Message, Node, Work } from "./engine/model";
import type { PartitionLag } from "./types";
import { roundDots, unitsOf } from "./units";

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

/** What a topic remembers from when it first had a hot key (Node.keys). */
export interface Keys {
  /** Where the messages' places start, and how many came since. */
  start: number;
  count: number;
  /** Its settings, each from the message after number `after` on. */
  edits: { after: number; share: number; partitions: number }[];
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
    for (const number of new Set(items.map(this.lineOf))) this.sort(number, order);
  }
  sort(number: number, order: (item: T) => number): void {
    const line = new Deque<T>();
    for (const item of [...this.lines.get(number)!].sort((a, b) => order(a) - order(b))) line.push(item);
    this.lines.set(number, line);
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

const partitionOf = (message: Message) => message.partition!;
/** Messages from before the topic had a key have no number. They are older than all that do, and keep their sender's order. */
export const orderOf = (message: Message) => message.order ?? message.family.root - Number.MAX_SAFE_INTEGER;
const readerOf = (work: Work) => work.delivery!.reader!.index;
export const stagedLines = () => new Lines<Work>(readerOf, false);

/** Partition 1 is the hot key's. All other messages are spread over every partition, that one too. `u` is 0 up to 1. */
export const partitionFor = (u: number, share: number, partitions: number): number =>
  u < share ? 0 : Math.min(partitions - 1, Math.floor(((u - share) / (1 - share)) * partitions));

/** Remembers the topic's settings from now on, once it has had a key. */
export function noteKeys(topic: Node, seed: number): void {
  const { hotKeyShare: share = 0, partitions } = topic.props;
  const keys = (topic.keys ??= { start: drawStream(streamSeed(seed, topic.id, "key")).value, count: 0, edits: [] });
  const last = keys.edits.at(-1);
  if (last?.share !== share || last.partitions !== partitions)
    keys.edits.push({ after: keys.count, share, partitions });
}

/**
 * The message has one of the topic's partitions: by the settings it came with, and then the one it had, unless an edit
 * took that away. Only its number and the edits decide, so all groups agree, whatever is under way. Where its key puts it
 * comes from golden-ratio steps, not the run's random numbers: any stretch of messages then has nearly the exact share,
 * and nothing else in the run draws differently.
 */
export function seat({ keys }: Node, message: Message): void {
  const { start, edits } = keys!;
  const { order = 0, place = (start + (order || message.family.root) * 0.6180339887498949) % 1 } = message;
  let at = edits.length - 1;
  while (at && edits[at].after >= order) at--;
  let own: number | undefined;
  for (; at < edits.length; at++) {
    const { share, partitions } = edits[at];
    if (own !== undefined) own %= partitions;
    else if (share) own = partitionFor(place, share, partitions);
  }
  message.partition = own;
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
    const lines = group.pending;
    const before = lines instanceof Lines ? lines.numbers().map((number) => [...lines.line(number)!]) : [[...lines]];
    if (hotKeyShare) {
      const next = (group.pending = new Lines<Message>(partitionOf, true));
      for (const message of before.flat()) seat(topic, message);
      // A line that takes in another is read in the order of the topic. Any other keeps its own.
      const merged = new Set<number>();
      for (const line of keyed ? before : []) {
        const number = partitionOf(line[0]);
        if (next.line(number)) merged.add(number);
        for (const message of line) next.push(message);
      }
      for (const message of keyed ? [] : before[0]) next.push(message);
      for (const number of merged) next.sort(number, orderOf);
      group.keyed = { partitions, members: [], total: 0, readers: keyed?.readers ?? new Map(), waiting: new Set() };
    } else {
      const waiting = before.flat();
      if (before.length > 1) waiting.sort((a, b) => orderOf(a) - orderOf(b));
      group.pending = new Deque();
      for (const message of waiting) group.pending.push(message);
      delete group.keyed;
    }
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

/**
 * SimEngine.partitionLag, counted from the lines as they are now. A topic without readers keeps its messages itself and
 * has no group, so there is nothing to say of it; groups and members may come and go between two calls.
 */
export function readPartitionLag(topic: Node | undefined, scale: number, wanted?: number): PartitionLag | undefined {
  let found: PartitionLag | undefined;
  let most = -1;
  for (const { name: group, keyed, pending } of topic?.groups ?? []) {
    if (!keyed || keyed.partitions < 2) continue;
    let all = 0,
      number = 0,
      waiting = 0,
      has = wanted === undefined;
    const lines = pending as Lines<Message>;
    for (const at of lines.numbers()) {
      let dots = 0,
        here = false;
      for (const message of lines.line(at)!) {
        dots += unitsOf(message, scale);
        here ||= message.id === wanted;
      }
      all += dots;
      if (here || (wanted === undefined && (dots > waiting || (dots === waiting && at < number)))) {
        number = at;
        waiting = dots;
      }
      has ||= here;
    }
    if (!has || all <= most) continue;
    most = all;
    found = {
      group,
      partitions: keyed.partitions,
      partition: number + 1,
      waiting: roundDots(waiting),
      others: roundDots(all - waiting),
    };
  }
  return found;
}
