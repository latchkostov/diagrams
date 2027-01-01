import type { Call, Edge } from "../engine/model";
import type { CacheLookup, NodeCache } from "./cacheState";
import type { CacheRuntime } from "./cacheBridge";
import { joinCover, shareCovers, type Cover } from "../covers";

export interface AsideLease {
  owner: Call;
  waiting: number;
  waiters: Map<AsideFetch, { call: Call; edge: Edge }>;
  /** The shared fetch's own cover for each of its requests: what drops below one is lost unless every reader is
   * answered for it. */
  covers?: Map<string, Cover>;
}
export interface AsideFetch {
  cache: NodeCache;
  lookup: CacheLookup;
  size: number;
  key?: string;
  waiting?: boolean;
  edges?: Edge[];
  pending?: number;
  failed?: true;
  /** Origins of this shared fetch that its caller answered from a fallback, with what failed them. */
  causes?: Map<string, import("../retryPolicy").OutcomeKind>;
  /** The share of the fetched value that came from a fallback further down. */
  degraded?: number;
  /** Its lease's covers, on the fetch that sends the requests. */
  covers?: Map<string, Cover>;
}

/** A lease belongs to an item, not to a caller thread or a sampled cohort. */
export function prepareAside(
  call: Call,
  edge: Edge,
  response: { cache: NodeCache; lookup: CacheLookup },
  now: number,
  runtime: CacheRuntime,
  edges: Edge[] | undefined,
  /** What this caller answers for below the shared fetch's request on a connection. */
  coverFor: (id: string) => Cover | undefined,
): "send" | "wait" | "skip" {
  const { cache, lookup } = response;
  const size = lookup.size;
  if (lookup.outcome === "hit" || lookup.outcome === "stale") return "skip";
  const copy = { ...lookup, origin: edge.id, revalidate: undefined };
  const fetch: AsideFetch = { cache, lookup: copy, size };
  if (edges) {
    fetch.edges = edges;
    fetch.pending = edges.length;
  }
  if (lookup.outcome === "miss" && lookup.rule?.policy.coalesce && lookup.item >= 0) {
    const key = runtime.flightKey(lookup.rule.id, lookup.item);
    const leases = (cache.leases ??= new Map());
    const lease = leases.get(key);
    const filled = !lease && now < lookup.rule.freshUntil[lookup.item];
    const coalesced = size - (lease || filled ? 0 : 1);
    for (const counts of [cache.counts, lookup.rule.counts]) {
      counts.misses -= coalesced;
      counts.coalesced += coalesced;
    }
    if (filled) return "skip";
    fetch.key = key;
    if (lease) {
      fetch.waiting = true;
      lease.waiters.set(fetch, { call, edge });
      lease.waiting += size;
      runtime.invalidateSummary(cache);
      lease.covers?.forEach((cover: Cover, id: string) => joinCover(cover, coverFor(id)));
    } else {
      fetch.covers = shareCovers(edges ?? [edge], coverFor);
      leases.set(key, { owner: call, waiters: new Map(), waiting: size - 1, covers: fetch.covers });
      fetch.size = 1;
      if (edges) for (const origin of edges) call.branches.get(origin.id)!.represented = 1;
      else call.branches.get(edge.id)!.represented = 1;
    }
  }
  const origins = (call.aside ??= new Map());
  if (edges) for (const origin of edges) origins.set(origin.id, fetch);
  else origins.set(edge.id, fetch);
  if (fetch.waiting) return "wait";
  runtime.start(cache, copy, fetch.size);
  return "send";
}

/** Final replies fill once; failures and cancelled joins release every lease without a fill. */
export function finishAside(call: Call, edge: Edge, ok: boolean, now: number, runtime: CacheRuntime) {
  const fetch = call.aside?.get(edge.id);
  if (!fetch) return [];
  call.aside!.delete(edge.id);
  if (!ok) fetch.failed = true;
  if (fetch.pending !== undefined && --fetch.pending > 0) return [];
  const lease = fetch.key === undefined ? undefined : fetch.cache.leases?.get(fetch.key);
  if (fetch.waiting) {
    if (lease?.waiters.delete(fetch)) {
      lease.waiting -= fetch.size;
      runtime.invalidateSummary(fetch.cache);
    }
    return [];
  }
  runtime.settle(fetch.cache, fetch.lookup, now, fetch.size, ok && !fetch.failed);
  if (lease?.owner !== call) return [];
  fetch.cache.leases!.delete(fetch.key!);
  return lease.waiters.entries();
}
