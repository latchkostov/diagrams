/** Whether a message is done a second time, without following messages (docs/research/duplicate-work.md). */
import type { Node, Work } from "./model";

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

/** The one for what `node` sends from it along `way`: the same for every try. */
export function onceMore(node: Node, once: Once | undefined, way: string): Once | undefined {
  if (!once) return;
  const unsure = once.unsure || (once.by !== undefined && once.by !== node.id);
  once.by ??= node.id;
  if (unsure) return { size: once.size, unsure };
  let next = once.next?.find((other) => other.way === way);
  if (!next) (once.next ??= []).push((next = { way, size: once.size }));
  return next;
}

/** A dot is cut in two that go separate ways: each is work of its own, if none of it was sent on before. */
export function cutOnce(a: { once?: Once }, b: { once?: Once }, left: number, right: number): void {
  const { once } = a;
  if (!once) return;
  const unsure = once.unsure || once.by !== undefined;
  once.unsure = true;
  a.once = { size: left, unsure };
  b.once = { size: right, unsure };
}

/** All of these requests were done here before. Undefined: some may have been. */
export function doneBefore(node: Node, once: Once, size: number): boolean | undefined {
  if (once.unsure) return;
  if (once.done === undefined) return false;
  return once.by === node.id && Math.max(once.size, size) <= once.done + 1e-9 ? true : undefined;
}
