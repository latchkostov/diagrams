/** Whether a message is done a second time, without following messages (docs/research/duplicate-work.md). */
import type { Node, Once } from "./engine/model";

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
