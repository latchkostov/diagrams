import { STEP } from "../sim/timing";
import { isBroker, type CheckContext } from "./context";
import { SOME, type Account, type Leads, type Moment } from "./outageDamage";
import { OUTAGE_MS, type Down, type Recovery } from "./outagePlan";

/**
 * Trouble in an outage: what it is, whose it is, when it starts and ends, and when everything is back to normal. What
 * breaks first?, What would help? and the drill sheet all go by this. Everything is seen at every step of the engine.
 *
 * What. Something goes wrong at a component: a message is lost, turned away by a limit or set aside in a dead-letter
 * queue, or the component gives up on a call (out of time, or an open breaker) or answers it from a fallback. Each
 * moment is compared with the same moment in the run with nothing down, which sends the same messages with the same luck.
 * What goes wrong now and didn't then is made up for by something that went wrong then and doesn't now, at most a second
 * sooner or later: in order of time, each one once, the soonest first. What nothing makes up for is trouble. This is
 * done once, and both the first and the last trouble are read off it.
 *
 * Whose. The component's where it goes wrong. What is lost at something that is down, or along a cut, is the trouble of
 * whoever sent it there. If nobody did, or that is down as well, it's nobody's: it's only counted as lost. What failed
 * before the outage and was only lost because of it counts from when it was lost.
 *
 * Until when. It isn't normal at a moment when somebody has trouble, when a message is still on its way more than a
 * second after it was done with nothing down, or when more waits at a component than it does within a second of that
 * moment. The simulation ends, so there are three answers:
 * - Back to normal, at the last such moment: when what follows is calm for a second, and for as long as any pause before.
 * - Not back to normal (null): it's still going on in the last two seconds, or more messages are late at the end than
 *   are early, or more than a few are held up that normally aren't. One of two readers of a topic can still be behind
 *   where the other always is, so that neither the topic nor the messages show it.
 * - "unknown" for the rest: trouble comes and goes, or its last second is too soon to say, as what would make up for it
 *   can come after the end, or some messages are late and as many are early.
 */
export interface Trouble {
  /** Each component that has any, and when it first does, in ms from the start of the simulation. */
  since: ReadonlyMap<string, number>;
  /** When somebody last had any. Undefined: nobody did. */
  last?: number;
  recoveredMs: Recovery;
}

const SECOND = 1000;
/** More waits than normally when it's over this many, and over a tenth more: what the sweep calls piling up. */
const FEW = 3;
const MORE = 0.1;
/** Not a queue that nobody reads: what was set aside stays there. */
export const keepsWaiting = (ctx: CheckContext, id: string) => !isBroker(ctx, id) || ctx.routes(id).length > 0;
export const waitsMore = (now: number, normally: number) => now - normally > Math.max(FEW, MORE * normally);

/** What goes wrong now and nothing makes up for, in order of time. */
function beyond(now: readonly Readonly<Moment>[], normally: readonly Readonly<Moment>[]): Moment[] {
  const more = new Map<number, number>();
  for (const { at, dots } of now) more.set(at, (more.get(at) ?? 0) + dots);
  for (const { at, dots } of normally) more.set(at, (more.get(at) ?? 0) - dots);
  const all = [...more].sort(([a], [b]) => a - b).map(([at, dots]) => ({ at, dots }));
  const spare = all.flatMap(({ at, dots }) => (dots < 0 ? [{ at, dots: -dots }] : []));
  let next = 0;
  return all.flatMap(({ at, dots }) => {
    for (; dots > SOME && next < spare.length && spare[next].at <= at + SECOND;) {
      const some = spare[next].at < at - SECOND ? 0 : Math.min(dots, spare[next].dots);
      dots -= some;
      spare[next].dots -= some;
      if (!some || spare[next].dots <= SOME) next++;
    }
    return dots > SOME ? [{ at, dots }] : [];
  });
}

/** What goes wrong at each component: with nothing down, or in an outage that starts then. */
function wrong(
  ctx: CheckContext,
  { harm, losses }: Account,
  down: ReadonlySet<string>,
  cut?: string,
  startMs = Infinity,
): Map<string, Readonly<Moment>[]> {
  const by = new Map([...harm].map(([id, all]) => [id, [...all]]));
  for (const { at, node, dots, via, out } of losses) {
    const isDown = down.has(node) && (out || (at > startMs && at <= startMs + OUTAGE_MS));
    const away = isDown || (out && via !== undefined && via === cut);
    const who = away ? via && ctx.edges.get(via)?.from : node;
    if (who && !(away && down.has(who))) by.get(who)!.push({ at, dots });
  }
  return by;
}

/**
 * Before the outage both runs are the same, but not what became of it: what failed then can be lost because its caller
 * got no answer in the outage. That goes wrong when it's lost, not when it failed.
 */
function asOfOutage(now: Account, normal: Account, startMs: number): Account {
  const key = ({ origin, at, node, via }: Account["losses"][number]) => [origin, at, node, via].join("\n");
  const early = (of: Account) => of.losses.filter(({ at }) => at <= startMs);
  const usual = new Set(early(normal).map(key));
  const only = new Set(early(now).filter((loss) => !usual.has(key(loss))));
  return only.size
    ? { ...now, losses: now.losses.map((loss) => (only.has(loss) ? { ...loss, at: loss.told } : loss)) }
    : now;
}

/**
 * How many messages are still on their way at the end to a component that had handled them in the other run by then, over
 * as many that are the other way round. `until`: what that run only did after this may just be a little sooner.
 */
function behind(normal: Account, now: Account, leads: Leads, until: number): number {
  const count = (here: Account, there: Account) => {
    let late = 0;
    // Only those that are still somewhere: few, of all that were sent.
    here.still.forEach((at, origin) => {
      if (!at) return;
      for (const [id, by] of there.handled) {
        const then = by[origin];
        if (then === undefined || then > until || here.handled.get(id)![origin] !== undefined) continue;
        if (![...at].some((from) => leads(from, id))) continue;
        late++;
        return;
      }
    });
    return late;
  };
  return count(now, normal) - count(normal, now);
}

export function troubleOf(
  ctx: CheckContext,
  startMs: number,
  normal: Account,
  now: Account,
  outage: Down,
  leads: Leads,
): Trouble {
  const { node, boundary, connection, slow } = outage;
  // One that is only slow is up: what goes wrong there is its own.
  const down = new Set(boundary?.down ?? (connection || slow ? [] : [node]));
  const usually = wrong(ctx, normal, down);
  const today = wrong(ctx, asOfOutage(now, normal, startMs), down, connection && node, startMs);
  const [waits] = now.waiting.values();
  const end = waits.length - 1;
  const back = (startMs + OUTAGE_MS) / STEP;
  const second = SECOND / STEP;
  const since = new Map<string, number>();
  let last: number | undefined;
  /** By step: 1 when something wasn't normal then. 2: only that a message is still on its way, which more may make up for. */
  const bad = new Uint8Array(end + 1);
  for (const [id, all] of today) {
    const excess = beyond(all, usually.get(id)!);
    if (!excess.length) continue;
    since.set(id, excess[0].at);
    last = Math.max(last ?? 0, excess.at(-1)!.at);
    for (const { at } of excess) bad[Math.ceil(at / STEP)] = 1;
  }
  let late = 0;
  let open = end;
  for (let origin = 0; origin < Math.max(normal.done.length, now.done.length); origin++) {
    const due = normal.done[origin];
    const done = now.done[origin];
    // Normally it's done as late as this, so it isn't clear which is later.
    const isOpen = (ms: number | undefined) => ms === undefined;
    const clear = (ms: number | undefined) => ms !== undefined && ms / STEP < end - second;
    late += Number(isOpen(done) && clear(due)) - Number(isOpen(due) && clear(done));
    if (due === undefined) continue;
    const from = Math.max(back, due / STEP + second);
    if (done === undefined) open = Math.min(open, from);
    else bad.fill(1, from + 1, done / STEP + 1);
  }
  for (const [id, counts] of now.waiting) {
    if (!keepsWaiting(ctx, id)) continue;
    const before = normal.waiting.get(id)!;
    for (let i = back + 1; i <= end; i++)
      if (waitsMore(counts[i], before[i]) && waitsMore(counts[i], most(before, i - second, i + second))) bad[i] = 1;
  }
  for (let i = open + 1; i <= end; i++) bad[i] ||= 2;
  let over = back;
  let pause = second;
  for (let i = back + 1; i <= end; i++) {
    if (!bad[i]) continue;
    pause = Math.max(pause, i - over);
    over = i;
  }
  const inSecond = (to: number) => bad.subarray(to - second + 1, to + 1).includes(1);
  const goesOn = inSecond(end) && inSecond(end - second);
  const isStill = goesOn || late > 0 || waitsMore(behind(normal, now, leads, (end - second) * STEP), 0);
  const isBack = over === back || end - over >= pause;
  return { since, last, recoveredMs: isStill ? null : isBack ? (over - back) * STEP : "unknown" };
}

function most(all: Readonly<Float64Array>, from: number, to: number): number {
  let max = 0;
  for (let i = Math.max(0, from); i <= to && i < all.length; i++) max = Math.max(max, all[i]);
  return max;
}
