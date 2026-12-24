import type { LuckKind, MessageLuck } from "../sim/types";

// Common random numbers for What breaks first. Two runs of the same traffic, one with a component down, are only worth
// comparing when the same message has the same luck in both: whether it fails somewhere, which way it goes, how long it
// takes. So each decision is drawn from the message's own number, the place, and how many times it was decided there
// before (a retry gets new luck), never from what happened to other messages.

/** A message as its source sent it. Sources send the same ones in every run, in the same order: that is its number. */
export interface Sent {
  /** Its copies still on the way (the engine's own count, kept up to date). */
  family: { readonly alive: number; readonly parked: number };
  /** Its source, type and route: messages of one kind are interchangeable to whoever sent them. */
  kind: string;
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
 * Steps that spread a source's messages evenly over a load balancer's targets, with no message depending on another
 * (multiples of an irrational number, whole part left off). Several, so balancers in a row don't take the same turns.
 */
const STEPS = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31].map(Math.sqrt);

/** One run's luck, and the messages its sources sent, by number. */
export function createLuck(seed: number): MessageLuck & { messages: readonly Sent[] } {
  const messages: Sent[] = [];
  /** By what is decided where: that place's own bits, and how many times each message was decided about there. */
  const places: Partial<Record<LuckKind, Map<string, { bits: number; visits: number[] }>>> = {};
  return {
    messages,
    born(family, node, type, route) {
      return messages.push({ family, kind: JSON.stringify([node, type, route]) }) - 1;
    },
    draw(origin, place, what) {
      const known = (places[what] ??= new Map());
      let here = known.get(place);
      if (!here) known.set(place, (here = { bits: hash(`${what} ${place}`), visits: [] }));
      // 0 is the work no single message started.
      const message = origin === undefined ? 0 : origin + 1;
      const visit = here.visits[message] ?? 0;
      here.visits[message] = visit + 1;
      if (what === "turn" && !visit) return (here.bits / 2 ** 32 + message * STEPS[here.bits % STEPS.length]) % 1;
      return mix(mix(mix(seed, message), here.bits), visit) / 2 ** 32;
    },
  };
}
