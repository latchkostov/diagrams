import { isBroker, type CheckContext } from "./context";
import { SAMPLE_MS, SOME, type Account, type Leads } from "./outageDamage";
import { OUTAGE_MS, type OutageOutcome } from "./outagePlan";

/**
 * Trouble in an outage: what it is, whose it is, when it starts, and when everything is back to normal. What breaks
 * first?, What would help? and the drill sheet all go by this.
 *
 * What. Something goes wrong at a component: a message is lost, turned away by a limit or set aside in a dead-letter
 * queue, or the component gives up on a call (out of time, or an open breaker) or answers it from a fallback. Counted as
 * often as it happens, half a second at a time, and compared with the run with nothing down. That sends the same messages
 * with the same luck, so what goes wrong there, goes wrong here at the same moment too. Each of those makes up for one
 * that is at most a second sooner or later, and once. What is left over is beyond normal: that is trouble.
 *
 * Whose. The component's where it goes wrong. What is lost at something that is down, or along a cut, is the trouble of
 * whoever sent it there. If nobody did, or that is down as well, it's nobody's: it's only counted as lost.
 *
 * Since when. The first half second that has more than can be made up for, going forwards from the start. What failed
 * before the outage and was only lost because of it counts from when it was lost.
 *
 * Until when. Everything is abnormal at a moment when somebody has trouble, when a message is still on its way more than a
 * second after it was done with nothing down, or when more waits at a component than it does within a second of that
 * moment. Back to normal is the end of the last such moment, and only when what follows is calm for longer than any pause
 * before it: where trouble comes and goes, a run that ends says nothing about the next time. It isn't back to normal
 * either while more than a few messages are held up at the end: one of two readers of a topic can still be behind where
 * the other always is, so that neither the topic nor the messages show it.
 */
export interface Trouble {
  /** Each component that has any, and the reading that first shows it. */
  since: ReadonlyMap<string, number>;
  /** From the end of the outage until everything was back to normal. Null: not in the time that was simulated. */
  recoveredMs: number | null;
}

/** Readings in a second, and in the outage. */
const SECOND = 1000 / SAMPLE_MS;
const OUTAGE = OUTAGE_MS / SAMPLE_MS;
/** More waits than normally when it's over this many, and over a tenth more: what the sweep calls piling up. */
const FEW = 3;
const MORE = 0.1;
/** Not a queue that nobody reads: what was set aside stays there. */
export const keepsWaiting = (ctx: CheckContext, id: string) => !isBroker(ctx, id) || ctx.routes(id).length > 0;
export const waitsMore = (now: number, normally: number) => now - normally > Math.max(FEW, MORE * normally);

/**
 * How much of each reading nothing makes up for, when they are gone through in order and each takes what is free of the
 * other run's: the soonest first, so as much as possible is made up for.
 */
function beyond(now: readonly number[], normally: readonly number[]): number[] {
  const free = [...normally];
  return now.map((count, i) => {
    let left = count;
    for (let j = Math.max(0, i - SECOND); j <= i + SECOND && j < free.length && left > SOME; j++) {
      const some = Math.min(left, free[j]);
      free[j] -= some;
      left -= some;
    }
    return left > SOME ? left : 0;
  });
}

type Down = Pick<OutageOutcome, "node" | "boundary" | "connection">;

/** What goes wrong at each component, by reading: with nothing down, or in an outage from a reading on. */
function wrong(
  ctx: CheckContext,
  { harm, losses }: Account,
  down: ReadonlySet<string>,
  cut?: string,
  start = Infinity,
) {
  const by = new Map([...harm].map(([id, counts]) => [id, [...counts]]));
  for (const { reading, node: at, dots, via, out } of losses) {
    const isDown = down.has(at) && (out || (reading > start && reading <= start + OUTAGE));
    const away = isDown || (out && via !== undefined && via === cut);
    const who = away ? via && ctx.edges.get(via)?.from : at;
    if (who && !(away && down.has(who))) by.get(who)![reading] += dots;
  }
  return by;
}

/**
 * Before the outage both runs are the same, but not what became of it: what failed then can be lost because its caller
 * got no answer in the outage. That goes wrong when it's lost, not when it failed.
 */
function asOfOutage(now: Account, normal: Account, start: number): Account {
  const key = ({ origin, at, node, via }: Account["losses"][number]) => [origin, at, node, via].join("\n");
  const early = (of: Account) => of.losses.filter(({ reading }) => reading <= start);
  const usual = new Set(early(normal).map(key));
  const only = new Set(early(now).filter((loss) => !usual.has(key(loss))));
  return only.size
    ? { ...now, losses: now.losses.map((loss) => (only.has(loss) ? { ...loss, reading: loss.told } : loss)) }
    : now;
}

/**
 * Whether more than a few messages are still on their way at the end to a component that has handled them in the other
 * run, over as many that are the other way round.
 */
function isBehind(normal: Account, now: Account, leads: Leads): boolean {
  const behind = (here: Account, there: Account) => {
    let late = 0;
    // Only those that are still somewhere: few, of all that were sent.
    here.still.forEach((at, origin) => {
      if (!at) return;
      for (const [id, by] of there.handled) {
        if (!by[origin] || here.handled.get(id)![origin] || ![...at].some((from) => leads(from, id))) continue;
        late++;
        return;
      }
    });
    return late;
  };
  return waitsMore(behind(now, normal) - behind(normal, now), 0);
}

export function troubleOf(
  ctx: CheckContext,
  startMs: number,
  normal: Account,
  now: Account,
  outage: Down,
  leads: Leads,
): Trouble {
  const start = startMs / SAMPLE_MS;
  const back = start + OUTAGE;
  const { node, boundary, connection } = outage;
  const down = new Set(boundary?.down ?? (connection ? [] : [node]));
  const usually = wrong(ctx, normal, down);
  const today = wrong(ctx, asOfOutage(now, normal, start), down, connection && node, start);
  const since = new Map<string, number>();
  let end = 0;
  /** By reading: whether anything wasn't normal in the half second before it. */
  const abnormal: boolean[] = [];
  for (const [id, counts] of today) {
    const before = usually.get(id)!;
    end = counts.length - 1;
    const first = beyond(counts, before).findIndex(Boolean);
    if (first < 0) continue;
    since.set(id, first);
    // From the end backwards, so what is left over is as early as it can be.
    beyond([...counts].reverse(), [...before].reverse()).forEach((left, i) => (abnormal[end - i] ||= left > 0));
  }
  for (const [origin, due] of normal.done.entries()) {
    if (due === undefined) continue;
    const done = now.done[origin] === undefined ? end + 1 : now.done[origin] / SAMPLE_MS;
    for (let i = Math.max(back, due / SAMPLE_MS + SECOND) + 1; i <= done; i++) abnormal[i] = true;
  }
  for (const [id, counts] of now.waiting) {
    if (!keepsWaiting(ctx, id)) continue;
    const before = normal.waiting.get(id)!;
    for (let i = back; i <= end; i++)
      if (waitsMore(counts[i], Math.max(...before.slice(Math.max(0, i - SECOND), i + SECOND + 1))))
        abnormal[i + 1] = true;
  }
  let over = back;
  let pause = SECOND;
  for (let i = back + 1; i <= end + 1; i++) {
    if (!abnormal[i]) continue;
    pause = Math.max(pause, i - 1 - over);
    over = i;
  }
  const isCalm = over === back || end - over >= pause;
  return { since, recoveredMs: isCalm && !isBehind(normal, now, leads) ? (over - back) * SAMPLE_MS : null };
}
