import type { CheckContext } from "./context";
import { lastOf, SAMPLE_MS, SOME, type Account, type Event } from "./outageDamage";
import { OUTAGE_MS, type OutageOutcome } from "./outagePlan";

/**
 * Trouble in an outage: what it is, whose it is, and when it's over. What breaks first? names the callers it hit by this,
 * and the drill sheet everything it says about who has trouble and when.
 *
 * What. A message is dropped, turned away by a limit or set aside in a dead-letter queue, or a call about it is given up on
 * (it ran out of time, or met an open breaker) or answered from a fallback. Only what goes beyond normal is trouble: each
 * message is compared with itself in the run with nothing down, which sends the same messages with the same luck. Where
 * that run has trouble of its own, an outage also changes which messages it hits. So one that is spared makes up for one
 * that is hit within a second of it, at the same component.
 *
 * Whose. The component's where it goes wrong. While a component is down, or a connection cut, nobody is there to notice
 * it: then it's the trouble of whoever sent that message there, and of nobody who sent none, also when that component
 * would have failed it on a normal day. What started there by itself, or came from something that is down as well, is
 * nobody's: it's only counted as lost. Once it's back, what goes wrong there is its own again.
 *
 * When. At the reading that first shows it (every half a second).
 *
 * Over. Everything is back to normal once nobody has trouble any more, nothing is late or held up
 * (OutageOutcome.recoveredMs, which waits for whatever keeps messages from arriving) and no queue is longer than usual
 * within a second of the same moment (outageMoments.ts). Trouble in the last second of a run isn't over: nobody knows what comes next.
 */
export interface Trouble {
  /** Each component that has any: the simulated time of its first and its last, to the next reading. */
  by: ReadonlyMap<string, { firstMs: number; lastMs: number }>;
}

/** One spared makes up for one hit this close to it. */
const SLACK = 1000 / SAMPLE_MS;

type Down = Pick<OutageOutcome, "node" | "boundary" | "connection">;

export function troubleOf(
  ctx: CheckContext,
  normal: Account,
  now: Account,
  { node, boundary, connection }: Down,
): Trouble {
  const down = new Set(boundary?.down ?? (connection ? [] : [node]));
  const whose = ({ node: at, via, out }: Event): string | undefined => {
    if (!out || !(down.has(at) || (connection && via === node))) return at;
    const from = via === undefined ? undefined : ctx.edges.get(via)?.from;
    return from === undefined || down.has(from) ? undefined : from;
  };
  const hits = new Map<string, { more: Map<number, number>; fewer: Map<number, number> }>();
  const troubled = ({ lost, hurt }: Account, origin: number) => {
    const by = new Map<string, Event[]>();
    for (const e of [...(lost[origin] ?? []), ...(hurt[origin] ?? [])])
      if (e.dots > SOME) {
        const who = whose(e);
        if (who !== undefined) by.set(who, [...(by.get(who) ?? []), e]);
      }
    for (const events of by.values()) events.sort((a, b) => a.at - b.at);
    return by;
  };
  const sum = (events: readonly Event[] = []) => events.reduce((all, e) => all + e.dots, 0);
  for (const origin of normal.messages.keys()) {
    if (!now.lost[origin] && !now.hurt[origin] && !normal.lost[origin] && !normal.hurt[origin]) continue;
    const before = troubled(normal, origin);
    const today = troubled(now, origin);
    for (const who of new Set([...before.keys(), ...today.keys()])) {
      const extra = sum(today.get(who)) - sum(before.get(who));
      if (Math.abs(extra) <= SOME) continue;
      let hit = hits.get(who);
      if (!hit) hits.set(who, (hit = { more: new Map(), fewer: new Map() }));
      const to = extra > 0 ? hit.more : hit.fewer;
      for (const [reading, dots] of lastOf((extra > 0 ? today : before).get(who)!, Math.abs(extra)))
        to.set(reading, (to.get(reading) ?? 0) + dots);
    }
  }
  const by = new Map<string, { firstMs: number; lastMs: number }>();
  for (const [who, { more, fewer }] of hits)
    for (const reading of [...more.keys()].sort((a, b) => a - b)) {
      let left = more.get(reading)!;
      for (let i = reading - SLACK; i <= reading + SLACK && left > SOME; i++) {
        const part = Math.min(left, fewer.get(i) ?? 0);
        if (part) fewer.set(i, fewer.get(i)! - part);
        left -= part;
      }
      if (left <= SOME) continue;
      const at = reading * SAMPLE_MS;
      const known = by.get(who);
      if (known) known.lastMs = at;
      else by.set(who, { firstMs: at, lastMs: at });
    }
  return { by };
}

/** From coming back until the last of it. Null: it wasn't over when the run ended. */
export function troubleOver({ by }: Trouble, startMs: number, endMs: number): number | null {
  const last = Math.max(0, ...[...by.values()].map(({ lastMs }) => lastMs));
  return last > endMs - SLACK * SAMPLE_MS ? null : Math.max(0, last - startMs - OUTAGE_MS);
}
