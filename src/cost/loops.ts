import type { Rates } from "../sim/capacity";
import type { CompiledEdge } from "../sim/topology";

// Loops in a diagram: messages that come round again. One pass along the diagram settles everything else, and what
// comes back is guessed until it stops changing. A loop that lets 99% back would take a thousand passes by itself;
// from a few of them it can be worked out where they're heading (Anderson's method).

/** Components in the order messages reach them, so that only a loop has a connection that goes back. */
export function flowOrder(ids: Iterable<string>, edges: readonly CompiledEdge[]): Map<string, number> {
  const onward = new Map<string, string[]>([...ids].map((id) => [id, []]));
  for (const { from, to } of edges) onward.get(from)?.push(to);
  const done: string[] = [];
  const seen = new Set<string>();
  for (const start of onward.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const path = [{ id: start, next: 0 }];
    while (path.length) {
      const at = path.at(-1)!;
      const to = onward.get(at.id)![at.next++];
      if (to === undefined) done.push(path.pop()!.id);
      else if (!seen.has(to) && onward.has(to)) {
        seen.add(to);
        path.push({ id: to, next: 0 });
      }
    }
  }
  return new Map(done.reverse().map((id, i) => [id, i]));
}

/** Guesses worth remembering, and passes without getting closer before a loop is said not to settle. */
const MEMORY = 16;
const PATIENCE = 16;

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);
const minus = (a: readonly number[], b: readonly number[], times = 1) => a.map((v, i) => v - times * (b[i] ?? 0));

/** Finds the rates a loop settles at, from what each guess sends back. */
export function loopSettler() {
  const index = new Map<string, { id: string; key: string }>();
  const flat = (rates: Rates): number[] => {
    for (const [id, types] of rates)
      for (const key of types.keys()) if (!index.has(`${id}\0${key}`)) index.set(`${id}\0${key}`, { id, key });
    return [...index.values()].map(({ id, key }) => rates.get(id)?.get(key) ?? 0);
  };
  const guesses: { sent: number[]; off: number[] }[] = [];
  let least = Infinity;
  let stuck = 0;
  return function settle(back: Rates, sent: Rates): { back: Rates; error: number } | undefined {
    const known = index.size;
    flat(sent);
    const from = flat(back);
    const to = flat(sent);
    const off = minus(to, from);
    if (index.size > known) guesses.length = 0;
    // Closer than the analysis asks for elsewhere: here what's left is multiplied by every round it stands for.
    const error = 100 * off.reduce((most, v, i) => Math.max(most, Math.abs(v) / (Math.max(to[i], from[i]) || 1)), 0);
    const size = Math.sqrt(dot(off, off));
    stuck = size < least * 0.9 ? 0 : stuck + 1;
    least = Math.min(least, size);
    if (size && stuck > PATIENCE) return undefined;
    // The mix of the latest guesses that would have been off the least.
    let rest = off;
    let next = to;
    const basis: { sent: number[]; off: number[] }[] = [];
    let newer = { sent: to, off };
    for (const older of guesses) {
      const step = { sent: minus(newer.sent, older.sent), off: minus(newer.off, older.off) };
      newer = older;
      const before = Math.sqrt(dot(step.off, step.off));
      for (const b of basis) {
        const part = dot(b.off, step.off);
        step.off = minus(step.off, b.off, part);
        step.sent = minus(step.sent, b.sent, part);
      }
      const long = Math.sqrt(dot(step.off, step.off));
      if (!(long > before * 1e-8)) continue;
      const unit = { sent: step.sent.map((v) => v / long), off: step.off.map((v) => v / long) };
      basis.push(unit);
      const part = dot(unit.off, rest);
      rest = minus(rest, unit.off, part);
      next = minus(next, unit.sent, part);
    }
    guesses.unshift({ sent: to, off });
    guesses.length = Math.min(guesses.length, MEMORY);
    // A loop that feeds itself only balances at a rate below nothing, so it's left to grow until it's given up on.
    const nothing = -1e-9 * to.reduce((a, b) => Math.max(a, b), 1);
    const good = next.every((v) => v >= nothing && Number.isFinite(v)) ? next : to;
    const rates: Rates = new Map();
    [...index.values()].forEach(({ id, key }, i) => {
      if (!(good[i] > 0)) return;
      if (!rates.has(id)) rates.set(id, new Map());
      rates.get(id)!.set(key, good[i]);
    });
    return { back: rates, error };
  };
}
