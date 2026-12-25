import { BREAKER_DEFAULTS } from "../sim/breaker";
import { backoffDelay } from "../sim/retryPolicy";
import { mulberry32 } from "../sim/rng";
import { brokerRole, deadLetterRoutes, type CompiledEdge } from "../sim/topology";
import { resolvedTiming } from "../sim/timing";
import { callerOf, classKey, type Asked, type Brokers, type Chances, type Design, type Message } from "./traffic";

// What the report doesn't count, found in what it did: a breaker that would open, a timeout that some calls make and
// others miss, calls given up because another one failed, and caches, whose hits are an estimate. Each names the
// components whose numbers it changes, and their rows say so. ./counted.ts lists every setting.

export type Doubt = "full" | "busy" | "breaker" | "timeout" | "time" | "siblings" | "cache";
export type Unsure = Record<Doubt, ReadonlySet<string>>;

export function unsure(
  design: Design,
  chances: Chances,
  brokers: Brokers,
  asked: Asked,
  full: ReadonlySet<string>,
  busy: ReadonlySet<string>,
  /** What a component is sent a second, each try counted. */
  arrives: (id: string) => number,
): Unsure {
  const { topology, roles, props, caches, inputs } = design;
  const { isCall, attempt, attempts, replyMs, deadline, own, sends, carries } = chances;
  const calls = [...asked.values()].filter(({ edge }) => isCall(edge));

  const graves = deadLetterRoutes(topology);
  /** Everywhere a message can go from here, its broker's dead letters included. */
  const onward = (id: string, m: Message) => {
    const grave = graves.get(id);
    const dead = grave && !grave.deny && carries(grave, m, true) ? [{ edge: grave, m }] : [];
    return [...sends(id, m), ...dead].map(({ edge, m }) => ({ id: edge.to, edge, m }));
  };
  /** Where the messages at `ids` and on `edges` come, by what each of them is and who would take it. */
  const reach = (edges: Iterable<CompiledEdge>, ids: Iterable<string> = []) => {
    const reached = new Set(ids);
    const met = new Set<string>();
    const next = [...reached].flatMap((id) => brokers.arriving(id).map((m) => ({ id, m })));
    for (const edge of edges) {
      reached.add(edge.to);
      for (const m of brokers.arriving(edge.from)) next.push(...onward(edge.from, m).filter((on) => on.edge === edge));
    }
    for (const { id, m } of next) {
      const key = classKey(id, m);
      if (met.has(key)) continue;
      met.add(key);
      reached.add(id);
      next.push(...onward(id, m));
    }
    return reached;
  };
  /**
   * What a reader changes when it's full or fails otherwise: its broker, whoever takes turns with it, and the dead
   * letters. The broker's other groups get what they always got.
   */
  const shared = (edge: CompiledEdge) => {
    const mates = (topology.groups.get(edge.from) ?? []).flatMap((g) => (g.edges.includes(edge) ? g.edges : []));
    const grave = graves.get(edge.from);
    return [...mates, ...(grave && !grave.deny ? [grave] : [])];
  };
  /**
   * What changes when calls along a connection go otherwise: the callee and all behind it, and how long the caller
   * and whoever waits for it run. Without a fallback the caller also fails more or less often, and with it what it
   * sends on, what its own callers retry and what its broker delivers again. The same for readers in `ids`.
   */
  const around = (edges: readonly CompiledEdge[], ids: Iterable<string> = []) => {
    const waiting = new Set<string>();
    const again = new Set(edges);
    const at = new Set(ids);
    const asked = new Set<string>();
    const seen = new Set<string>();
    const hand = (e: CompiledEdge) => {
      asked.add(e.from);
      for (const each of shared(e)) again.add(each);
    };
    const visit = (edge: CompiledEdge, before: boolean) => {
      const fails = before && !callerOf(design, edge)?.fallback;
      const key = `${edge.from}\0${fails}`;
      if (seen.has(key)) return;
      seen.add(key);
      waiting.add(edge.from);
      if (fails) for (const e of topology.outgoing.get(edge.from) ?? []) if (!isCall(e) && !e.deny) again.add(e);
      for (const e of topology.edges)
        if (e.to === edge.from && !e.deny) {
          if (isCall(e)) {
            if (fails && callerOf(design, e)?.retry) again.add(e);
            visit(e, fails);
          } else if (fails && brokerRole(roles.get(e.from)!)) hand(e);
        }
    };
    for (const edge of edges) visit(edge, true);
    for (const e of topology.edges) if (at.has(e.to) && !e.dlq && brokerRole(roles.get(e.from)!)) hand(e);
    return new Set([...[...waiting].filter((id) => roles.get(id) === "processor"), ...asked, ...reach(again, at)]);
  };
  const limited = (ids: ReadonlySet<string>) =>
    around(
      topology.edges.filter((e) => isCall(e) && ids.has(e.to)),
      ids,
    );

  /** How a connection's attempts end, over everything it carries. */
  const outcome = (edge: CompiledEdge) => {
    const sum = { rate: 0, failed: 0, late: 0, refused: 0 };
    for (const { m, rate } of asked.get(edge.id)?.classes.values() ?? []) {
      const each = attempt(edge, m);
      const tries = rate * attempts(edge, m);
      sum.rate += tries;
      sum.failed += tries * each.failed;
      sum.late += tries * each.late;
      sum.refused += tries * each.refused;
    }
    return sum;
  };

  /**
   * How long a component takes, drawn as playback would: its work varies, and a call may be left out, tried again, cut
   * off by its timeout, or ended because another one failed. `work` is what an error of its own leaves of it.
   */
  const random = mulberry32(1);
  const DRAWS = 1000;
  const draw = (one: () => number) => Array.from({ length: DRAWS }, one);
  const any = (times: readonly number[]) => times[Math.floor(random() * DRAWS)];
  const drawn = new Map<string, { work: number[]; all: number[] }>();
  function timesOf(id: string, endpoint?: string): { work: number[]; all: number[] } {
    const key = `${id}\0${endpoint ?? ""}`;
    const known = drawn.get(key);
    if (known) return known;
    const mean = resolvedTiming(props[id], 0, endpoint).workMs;
    const work = draw(() => mean * (1 + props[id].jitter * (2 * random() - 1)));
    drawn.set(key, { work, all: work }); // A ring has no answer; the analysis says so.
    const calls = caches.has(id)
      ? []
      : (topology.outgoing.get(id) ?? []).flatMap((edge) =>
          isCall(edge) ? [callOf(edge, arrives(id) * (1 - own(id, endpoint)))] : [],
        );
    const turns = roles.get(id) === "gateway";
    const all = calls.length
      ? draw(() => {
          let longest = 0;
          let ended = Infinity;
          let turn = random();
          for (const { part, make } of calls) {
            const made = turn < part;
            // A gateway makes one of its calls, anything else each by itself.
            turn = turns ? (made ? Infinity : turn - part) : random();
            if (!made) continue;
            const { ms, failed } = make();
            longest = Math.max(longest, ms);
            if (failed) ended = Math.min(ended, ms);
          }
          return any(work) + Math.min(longest, ended);
        })
      : work;
    const times = { work, all };
    drawn.set(key, times);
    return times;
  }
  const networkOf = (edge: CompiledEdge) => 2 * Number(inputs.get(edge.id)?.networkDelayMs ?? 0);
  /** The share of attempts refused, of the rest what the callee's own errors end, and of what's left the other failures. */
  const parts = (edge: CompiledEdge) => {
    const { rate, failed, refused } = outcome(edge);
    if (edge.deny || !(rate > refused)) return { no: 1, mine: 0, others: 0 };
    const mine = Math.min(1, (own(edge.to, edge.endpointId) * rate) / (rate - refused));
    const others = mine < 1 ? Math.max(0, failed / (rate - refused) - mine) / (1 - mine) : 0;
    return { no: refused / rate, mine, others };
  };
  /** The share of `arriving` requests that make a call, and one such call, its retries and fallback included. */
  function callOf(edge: CompiledEdge, arriving: number) {
    const requests = [...(asked.get(edge.id)?.classes.values() ?? [])].reduce((sum, c) => sum + c.rate, 0);
    const { no, mine, others } = parts(edge);
    const network = networkOf(edge);
    const { work, all } = edge.deny ? { work: [], all: [] } : timesOf(edge.to, edge.endpointId);
    const limit = deadline(edge);
    const { retry, fallback } = (design.retries && callerOf(design, edge)) || {};
    return {
      part: edge.deny ? (edge.share ?? 1) : arriving ? requests / arriving : 0,
      make() {
        if (no && random() < no) return { ms: network, failed: true };
        let ms = 0;
        for (let k = 1; ; k++) {
          const quick = random() < mine;
          const took = any(quick ? work : all) + network;
          ms += Math.min(took, limit);
          const late = took >= limit;
          if (!late && !quick && !(random() < others)) return { ms, failed: false };
          if (!retry || k >= retry.maxAttempts || !retry.retryOn.includes(late ? "timeout" : "transient")) break;
          ms += backoffDelay(retry, k);
        }
        return { ms: ms + (fallback?.latencyMs ?? 0), failed: !fallback };
      },
    };
  }
  /** Playback's clock, in milliseconds: an answer in 191 ms comes at 200. */
  const STEP = 10;
  /** And work begins with the next step, unless the component has limits of its own to let it in by. */
  const lags = new Map<string, number>();
  function lagOf(id: string): number {
    const known = lags.get(id);
    if (known !== undefined) return known;
    lags.set(id, 0);
    const behind = (topology.outgoing.get(id) ?? []).filter((e) => isCall(e) && !e.deny).map((e) => lagOf(e.to));
    const lag = (props[id].admission ? 0 : STEP) + Math.max(0, ...behind);
    lags.set(id, lag);
    return lag;
  }
  /** The share of a call's answers, its callee's own errors apart, that take this long or longer. */
  const tail = (edge: CompiledEdge, ms: number) => {
    const least = ms - networkOf(edge) - lagOf(edge.to);
    return timesOf(edge.to, edge.endpointId).all.reduce((sum, time) => sum + (time >= least ? 1 : 0), 0) / DRAWS;
  };
  const close = (edge: CompiledEdge) =>
    tail(edge, deadline(edge) - 2 * STEP + 0.1) > 0 && tail(edge, deadline(edge)) < 1;

  function opens(edge: CompiledEdge): boolean {
    const policy = design.retries && callerOf(design, edge)?.breaker;
    if (!policy) return false;
    const { failurePercent, slowPercent, windowMs, minimumCalls } = { ...BREAKER_DEFAULTS, ...policy };
    const { rate, refused } = outcome(edge);
    if (!(rate > refused)) return false;
    // It counts answers by how long they took, and not refusals. Once another call has failed and ended the run, it
    // still counts what fails here, and no more good answers.
    const others = (roles.get(edge.from) === "gateway" ? [] : (topology.outgoing.get(edge.from) ?? []))
      .filter((other) => other !== edge && isCall(other))
      .map((other) => callOf(other, arrives(edge.from) * (1 - own(edge.from))));
    const its = parts(edge);
    const times = timesOf(edge.to, edge.endpointId);
    const more = networkOf(edge) + lagOf(edge.to);
    const limit = deadline(edge);
    let [seen, bad, slow] = [0, 0, 0];
    for (let i = 0; i < DRAWS; i++) {
      let ended = Infinity;
      for (const { part, make } of others) {
        if (random() >= part) continue;
        const { ms, failed } = make();
        if (failed) ended = Math.min(ended, ms + STEP);
      }
      const quick = random() < its.mine;
      const took = Math.ceil((any(quick ? times.work : times.all) + more - 1e-6) / STEP) * STEP;
      const late = took >= limit;
      const failed = quick || late || random() < its.others;
      if (!failed && took > ended) continue;
      seen++;
      if (failed) bad++;
      if (late || took >= (policy.slowCallMs ?? Infinity)) slow++;
    }
    // What it counts in one window goes up and down around the average.
    const window = ((rate - refused) * (seen / DRAWS) * windowMs) / 1000;
    if (!(window + 3 * Math.sqrt(window) >= minimumCalls)) return false;
    // Early on, and each time it closes again, it judges by its first few calls, where chance counts for more.
    const over = (part: number, percent: number) => {
      const spread = Math.sqrt(part * (1 - part));
      const most = Math.max(
        (3 * spread) / Math.sqrt(Math.max(window, minimumCalls)),
        (2 * spread) / Math.sqrt(minimumCalls),
      );
      return part > 0 && part + most >= percent / 100;
    };
    return over(bad / seen, failurePercent) || over(slow / seen, slowPercent);
  }

  /** On average a run takes another time than the report says, which has every call made and answered in its mean. */
  const uneven = design.diagram.nodes.filter(({ id }) => {
    if (roles.get(id) !== "processor" || !arrives(id)) return false;
    // Each endpoint that is called has its own errors.
    const ends = calls.flatMap(({ edge }) => (edge.to === id && edge.endpointId ? [edge.endpointId] : []));
    return [undefined, ...new Set(ends)].some((endpoint) => {
      const { work, all } = timesOf(id, endpoint);
      const mine = own(id, endpoint);
      const sum = (times: readonly number[]) => times.reduce((a, b) => a + b, 0) / DRAWS;
      const said = replyMs(id, endpoint);
      return Math.abs(mine * sum(work) + (1 - mine) * sum(all) - said) > said * 0.05;
    });
  });

  const siblings = calls.filter(({ edge }) => {
    if (!callerOf(design, edge)?.retry || roles.get(edge.from) === "gateway") return false;
    const own = outcome(edge);
    return (
      own.failed + own.late > 0 &&
      (topology.outgoing.get(edge.from) ?? []).some((other) => {
        if (other === edge || !isCall(other)) return false;
        const { failed, late, refused } = outcome(other);
        return other.deny || failed + late + refused > 0;
      })
    );
  });
  const aside = topology.edges.filter((e) => callerOf(design, e)?.onMiss);
  return {
    full: limited(full),
    busy: limited(busy),
    breaker: around(calls.filter(({ edge }) => opens(edge)).map(({ edge }) => edge)),
    timeout: around(calls.filter(({ edge }) => close(edge)).map(({ edge }) => edge)),
    time: new Set(uneven.map((n) => n.id)),
    siblings: around(siblings.map(({ edge }) => edge)),
    cache: new Set([...reach(aside, caches.keys()), ...aside.map((e) => e.from)]),
  };
}
