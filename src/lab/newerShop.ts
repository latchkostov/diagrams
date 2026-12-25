import { SHOP, systemTraces, type Call } from "./systemTraces";

// The made-up shop's traces from two weeks: the second week has a slower catalog, failing orders, a new reviews service
// and no stock cache.

export const lastWeek = () => systemTraces({ entry: SHOP });

export function shopThisWeek(): Call {
  const shop = structuredClone(SHOP);
  const [catalog, orders] = shop.calls!;
  catalog.ms = 60;
  catalog.calls!.shift();
  orders.fails = 0.2;
  shop.calls!.push({ to: "reviews", ms: 9, calls: [{ to: "mongodb", db: "reviews", ms: 3 }] });
  return shop;
}
export const thisWeek = () => systemTraces({ entry: shopThisWeek(), seed: 3, requests: 2400, from: 1_790_604_800_000 });
