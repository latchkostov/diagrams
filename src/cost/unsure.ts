import { BREAKER_DEFAULTS } from "../sim/breaker";
import { backoffDelay } from "../sim/retryPolicy";
import { brokerRole, type CompiledEdge } from "../sim/topology";
import { resolvedTiming } from "../sim/timing";
import { callerOf, type Asked, type Chances, type Design } from "./traffic";

// What the report doesn't count, found in what it did: a breaker that would open, a timeout that some calls make and
// others miss, calls given up because another one failed, and caches, whose hits are an estimate. Each names the
// components whose numbers it changes, and their rows say so. ./counted.ts lists every setting.

export type Doubt = "full" | "busy" | "breaker" | "timeout" | "time" | "siblings" | "cache";
export type Unsure = Record<Doubt, ReadonlySet<string>>;

export function unsure(
  design: Design,
  chances: Chances,
  asked: Asked,
  full: ReadonlySet<string>,
  busy: ReadonlySet<string>,
): Unsure {
  const { topology, roles, props, caches, inputs } = design;
  const { isCall, attempt, attempts, response, deadline, own } = chances;
  const calls = [...asked.values()].filter(({ edge }) => isCall(edge));

  /** Everything messages reach from here, itself included. */
  const from = (ids: Iterable<string>) => {
    const reached = new Set(ids);
    for (const id of reached) for (const e of topology.edges) if (e.from === id && !e.deny) reached.add(e.to);
    return reached;
  };
  /**
   * What changes when calls along a connection go otherwise: the callee and all behind it, and how long the caller
   * and whoever waits for it run. Without a fallback the caller also fails more or less often, and with it what it
   * sends on, what its own callers retry and what its broker delivers again.
   */
  const around = (edges: readonly CompiledEdge[], ids: Iterable<string> = []) => {
    const waiting = new Set<string>();
    const again = new Set([...edges.map((e) => e.to), ...ids]);
    const seen = new Set<string>();
    const visit = (edge: CompiledEdge, before: boolean) => {
      const fails = before && !callerOf(design, edge)?.fallback;
      const key = `${edge.from}\0${fails}`;
      if (seen.has(key)) return;
      seen.add(key);
      waiting.add(edge.from);
      if (fails) for (const e of topology.outgoing.get(edge.from) ?? []) if (!isCall(e) && !e.deny) again.add(e.to);
      for (const e of topology.edges)
        if (e.to === edge.from && !e.deny) {
          if (isCall(e)) {
            if (fails && callerOf(design, e)?.retry) again.add(e.to);
            visit(e, fails);
          } else if (fails && brokerRole(roles.get(e.from)!)) again.add(e.from);
        }
    };
    for (const edge of edges) visit(edge, true);
    return new Set([...waiting].filter((id) => roles.get(id) === "processor").concat([...from(again)]));
  };
  /** Limits change what the brokers in front of a reader do as well. */
  const limited = (ids: ReadonlySet<string>) =>
    around(
      topology.edges.filter((e) => isCall(e) && ids.has(e.to)),
      [...ids, ...topology.edges.flatMap((e) => (ids.has(e.to) && brokerRole(roles.get(e.from)!) ? [e.from] : []))],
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

  function opens(edge: CompiledEdge): boolean {
    const policy = design.retries && callerOf(design, edge)?.breaker;
    if (!policy) return false;
    const { failurePercent, slowPercent, windowMs, minimumCalls } = { ...BREAKER_DEFAULTS, ...policy };
    const { rate, failed, late, refused } = outcome(edge);
    // A breaker doesn't count refusals, nor answers that come after another call has failed and ended the run. What
    // it counts in one window goes up and down around the average.
    let waited = 1;
    if (roles.get(edge.from) !== "gateway")
      for (const other of topology.outgoing.get(edge.from) ?? []) {
        if (other === edge || !isCall(other)) continue;
        const its = outcome(other);
        if (other.deny) waited = 0;
        else if (its.rate && !callerOf(design, other)?.fallback)
          waited *= Math.max(0, 1 - (its.failed + its.late + its.refused) / its.rate);
      }
    const seen = failed + late + (rate - refused - failed - late) * waited;
    const window = (seen * windowMs) / 1000;
    const most = ((rate - refused) * windowMs) / 1000;
    if (!(most + 3 * Math.sqrt(most) >= minimumCalls)) return false;
    const over = (part: number, percent: number) =>
      part > 0 && part + 3 * Math.sqrt((part * (1 - part)) / Math.max(window, minimumCalls)) >= percent / 100;
    const slow = policy.slowCallMs !== undefined && response(edge) >= policy.slowCallMs ? 1 : late / seen;
    return over(Math.min(1, (failed + late) / seen), failurePercent) || over(Math.min(1, slow), slowPercent);
  }

  /** The quickest and slowest a component answers: work varies, and a call may be left out, tried again or cut off. */
  const spans = new Map<string, readonly [number, number]>();
  function span(id: string, endpoint?: string): readonly [number, number] {
    const key = `${id}\0${endpoint ?? ""}`;
    const known = spans.get(key);
    if (known) return known;
    const work = resolvedTiming(props[id], 0, endpoint).workMs;
    const { jitter } = props[id];
    spans.set(key, [work, work]);
    let least = 0;
    let most = 0;
    if (!caches.has(id))
      for (const edge of topology.outgoing.get(id) ?? []) {
        if (!isCall(edge) || edge.deny || edge.share === 0) continue;
        const [quick, slow] = reply(edge);
        const { retry, fallback } = (design.retries && callerOf(design, edge)) || {};
        const { failed, late, rate } = outcome(edge);
        let longest = Math.min(slow, deadline(edge));
        if (retry && failed + late > 0) {
          const tries = Math.min(retry.maxAttempts, 10);
          longest *= tries;
          for (let k = 1; k < tries; k++) longest += backoffDelay(retry, k);
        }
        if (fallback && failed + late > 0) longest += fallback.latencyMs ?? 0;
        const always = rate > 0 && edge.share === undefined && !edge.filter && !design.filters.has(edge.id);
        least = Math.max(least, always && roles.get(id) !== "gateway" ? Math.min(quick, deadline(edge)) : 0);
        most = Math.max(most, longest);
      }
    const all = [work * (1 - jitter) + least, work * (1 + jitter) + most] as const;
    spans.set(key, all);
    return all;
  }
  function reply(edge: CompiledEdge): readonly [number, number] {
    const [quick, slow] = span(edge.to, edge.endpointId);
    const network = 2 * Number(inputs.get(edge.id)?.networkDelayMs ?? 0);
    // Playback's clock goes by 10 ms, at either end of a call.
    return [quick + network, slow + network + 20];
  }
  const close = (edge: CompiledEdge) => {
    const limits = [deadline(edge)];
    const [quick, slow] = reply(edge);
    return limits.some((limit) => quick < limit && slow >= limit);
  };

  /** How long an answer takes when every call is made and waited for, and when as many as can be are left out. */
  function lengths(id: string, endpoint?: string, seen: readonly string[] = []): { all: number; least: number } {
    const work = resolvedTiming(props[id], 0, endpoint).workMs;
    if (caches.has(id) || seen.includes(id)) return { all: work, least: work };
    const each = (topology.outgoing.get(id) ?? []).flatMap((edge) => {
      if (!isCall(edge) || edge.deny || edge.share === 0) return [];
      const network = 2 * Number(inputs.get(edge.id)?.networkDelayMs ?? 0);
      const to = lengths(edge.to, edge.endpointId, [...seen, id]);
      const always = edge.share === undefined && !edge.filter && !design.filters.has(edge.id);
      const { failed, late, refused } = outcome(edge);
      // A gateway refuses at once. Only a fallback keeps a failure from ending the other calls.
      const least = refused > 0 ? network : Math.min(deadline(edge), to.least + network);
      const ends = refused > 0 || (failed + late > 0 && !callerOf(design, edge)?.fallback);
      return [
        { all: Math.min(deadline(edge), to.all + network), quick: always ? least : 0, ends: ends ? least : Infinity },
      ];
    });
    if (!each.length) return { all: work, least: work };
    const all = work + Math.max(...each.map((e) => e.all));
    const denied = (topology.outgoing.get(id) ?? []).some((e) => e.deny && isCall(e));
    if (own(id, endpoint) > 0 || denied) return { all, least: work };
    const quick = each.map((e) => e.quick);
    const quickest = roles.get(id) === "gateway" ? Math.min(...quick) : Math.max(...quick);
    return { all, least: work + Math.min(quickest, ...each.map((e) => e.ends)) };
  }
  const uneven = design.diagram.nodes.filter(({ id }) => {
    if (roles.get(id) !== "processor") return false;
    // Each endpoint that is called has its own errors.
    const ends = calls.flatMap(({ edge }) => (edge.to === id && edge.endpointId ? [edge.endpointId] : []));
    return [undefined, ...new Set(ends)].some((endpoint) => {
      const { all, least } = lengths(id, endpoint);
      return least < all * 0.95;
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
    cache: new Set([...from([...caches.keys(), ...aside.map((e) => e.to)]), ...aside.map((e) => e.from)]),
  };
}
