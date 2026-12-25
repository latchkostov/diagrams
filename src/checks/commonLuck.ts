import type { Lucky, LuckKind, MessageLuck } from "../sim/types";

// Common random numbers for What breaks first. Two runs of the same traffic, one with a component down, are only worth
// comparing when the same message has the same luck in both: whether it fails somewhere, which way it goes, how long it
// takes. So each decision is drawn from the message's own number, which copy of it this is, the place, and how many
// times it was decided there before (a retry gets new luck), never from what happened to other messages.

/** A message as its source sent it. Sources send the same ones in every run, in the same order: that is its number. */
export interface Sent {
  /** Its copies still on the way (the engine's own count, kept up to date). */
  family: { readonly alive: number; readonly parked: number };
  /** Its source, type and route. */
  kind: string;
  bornAt: number;
  /** What shares and weights decided about it, the first time each did: the connections it takes, and doesn't ("!"). */
  choices: string[];
}

/** 32 well-mixed bits from two (Murmur3's finalizer). */
function mix(a: number, b: number): number {
  let h = Math.imul(a ^ (a >>> 16), 0x85ebca6b) ^ Math.imul(b ^ (b >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** A text's own 32 bits (FNV-1a), so luck never depends on the order places are first reached in. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * Turns are dealt in blocks: this many messages in a row, by number, get a turn each, spread evenly over the targets,
 * in an order shuffled for that block and that place. So turns are even without any message depending on another, and
 * no two load balancers ever keep pace. Divisible by 2 to 6 targets.
 */
const BLOCK = 60;

function shuffled(seed: number): Uint8Array {
  const order = Uint8Array.from({ length: BLOCK }, (_, i) => i);
  for (let i = BLOCK - 1; i > 0; i--) {
    const j = mix(seed, i) % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

interface Place {
  bits: number;
  /** How many times each copy was decided about there. */
  visits: Map<number, number>;
  blocks: Uint8Array[];
}

/** One run's luck, and the messages its sources sent, by number. */
export function createLuck(
  seed: number,
  arrived: MessageLuck["arrived"] = () => {},
): MessageLuck & { messages: readonly Sent[] } {
  const messages: Sent[] = [];
  const places: Partial<Record<LuckKind, Map<string, Place>>> = {};
  const names = new Map<string, number>();
  const bitsOf = (name: string) => {
    let bits = names.get(name);
    if (bits === undefined) names.set(name, (bits = hash(name)));
    return bits;
  };
  return {
    messages,
    arrived,
    born(family, node, type, bornAt, route) {
      return messages.push({ family, kind: JSON.stringify([node, type, route]), bornAt, choices: [] }) - 1;
    },
    draw({ family: { origin = -1 }, lane = 0 }: Lucky, place, what, times) {
      const known = (places[what] ??= new Map());
      let here = known.get(place);
      if (!here) known.set(place, (here = { bits: hash(`${what} ${place}`), visits: new Map(), blocks: [] }));
      const who = mix(origin + 1, lane);
      const visit = times ?? here.visits.get(who) ?? 0;
      if (times === undefined) here.visits.set(who, visit + 1);
      if (what === "turn" && !visit && origin >= 0) {
        const block = Math.floor(origin / BLOCK);
        const order = (here.blocks[block] ??= shuffled(mix(mix(seed, here.bits), block)));
        return ((order[origin % BLOCK] + 0.5) / BLOCK + lane / 2 ** 32) % 1;
      }
      return mix(mix(mix(seed, who), here.bits), visit) / 2 ** 32;
    },
    // Never 0, which is a message no copy was made of.
    lane: (from = 0, name) => mix(from, bitsOf(name)) || 1,
    chose({ family: { origin } }, connection, takes) {
      const choices = origin === undefined ? undefined : messages[origin].choices;
      if (choices && !choices.includes(connection) && !choices.includes(`!${connection}`))
        choices.push(takes ? connection : `!${connection}`);
    },
  };
}
