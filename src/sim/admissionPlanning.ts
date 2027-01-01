import { configureAdmission, emptyAdmission, type AdmissionPolicy } from "./admission";
import {
  normalizeCall,
  slotsKey,
  transactionRequirements,
  type CompiledCall,
  type Requirement,
} from "./admissionPolicy";
import type { PlanningModel } from "../model/types";
import { type ResolvedTiming } from "./timing";
import { overrideWork } from "./responseTime";

type ManagedEntry = {
  id: string;
  policy: AdmissionPolicy;
  offered: number;
  /** Fed by brokers alone, from p4-w3: it shares a limit in turn with others like it, however busy each is. */
  turns?: boolean;
  timing: ResolvedTiming;
  /**
   * Workload rows: requests per second by endpoint (undefined: no endpoint) and, at a managed table router, by the
   * matched route action, whose quota buckets join the call's in one transaction (`rule`).
   */
  endpoints: { id?: string; rate: number; action?: string; route?: string; rule?: readonly Requirement[] }[];
};

/** A router's forwarded requests for one route-table action and the quota buckets they charge (request routing). */
export interface RoutedDemand {
  router: string;
  action: string;
  route: string;
  requirements: readonly Requirement[];
  rate: number;
}

type Transaction =
  { rejected: true } | { rejected: false; requirements: readonly Requirement[]; rule: readonly Requirement[] };
const readoutKey = (router: string, action: string, route: string) => JSON.stringify([router, action, route]);

/** Common workload multiplier: account and endpoint constraints apply to the same offered workload.
 * Steady-state estimate excludes bursts, cold starts and retries. */
export function admissionCapacities(entries: ManagedEntry[], planning?: PlanningModel): Map<string, number> {
  return admissionPlan(entries, planning).capacities;
}

/**
 * One steady-state ledger for every bucket: managed nodes' and endpoints' quotas and limits, and route-table rule
 * quotas (`routed`), so a shared quota named by both is one budget, as in playback. Returns each managed node's
 * capacity and the fraction of each routed demand its buckets admit (a bucket that can't hold one request admits
 * nothing). The capacity is the lower of two: `refusing` under its quotas, 0 when it can't take some call at all (what
 * it's offered beyond that is refused whoever sends it), and `calling` under its concurrent calls (what's short of one
 * may wait, p4-w3).
 */
export function admissionPlan(
  entries: ManagedEntry[],
  planning?: PlanningModel,
  routed: readonly RoutedDemand[] = [],
): {
  capacities: Map<string, number>;
  refusing: Map<string, number>;
  calling: Map<string, number>;
  admitted: number[];
} {
  const sharedState = emptyAdmission();
  configureAdmission(
    sharedState,
    entries.map((entry) => entry.policy),
    planning,
  );
  const budgets = new Map<string, { capacity: number; demand: number; members: Map<string, number>; calls: boolean }>();
  const add = (key: string, capacity: number, demand: number, id?: string, calls = false) => {
    const budget = budgets.get(key) ?? { capacity, demand: 0, members: new Map(), calls };
    budget.capacity = Math.min(budget.capacity, capacity);
    budget.demand += demand;
    if (id !== undefined) budget.members.set(id, (budget.members.get(id) ?? 0) + demand);
    budgets.set(key, budget);
  };
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const calling = new Map(entries.map((entry) => [entry.id, Infinity]));
  const refusing = new Map(calling);
  const refuse = (id: string) => refusing.set(id, 0);
  // Only the planner can say a transaction registered its budgets. Rejected calls remain in the ledger as
  // explicit zero-capacity results, including when another endpoint successfully uses the same rule.
  const transactions = new Map<string, Transaction>();
  const readouts = new Map<string, { key: string; rate: number }[]>();
  for (const entry of entries) {
    if (entry.policy.invalid) refuse(entry.id);
    // Index declarations once and aggregate repeated targets before interpreting their requirements.
    const endpoints = new Map(entry.policy.endpoints.map((endpoint) => [endpoint.id, endpoint]));
    const calls = new Map<string | undefined, CompiledCall>();
    // Rows by endpoint and matched action: each is one kind of admission transaction.
    const rows = new Map<
      string,
      { id?: string; action?: string; rate: number; rule: readonly Requirement[]; routes: Map<string, number> }
    >();
    for (const call of entry.endpoints) {
      if (!(call.rate > 0)) continue;
      const rowKey = JSON.stringify([call.id ?? null, call.action ?? null]);
      const row = rows.get(rowKey);
      const routes = row?.routes ?? new Map<string, number>();
      routes.set(call.route ?? "", (routes.get(call.route ?? "") ?? 0) + call.rate);
      if (row) row.rate += call.rate;
      else rows.set(rowKey, { id: call.id, action: call.action, rate: call.rate, rule: call.rule ?? [], routes });
    }
    let seconds = 0;
    for (const [rowKey, { id, action, rate, rule, routes }] of rows) {
      const endpoint = id === undefined ? undefined : endpoints.get(id);
      let call = calls.get(id);
      if (!call) {
        call = normalizeCall(sharedState, entry.id, entry.policy, endpoint);
        calls.set(id, call);
      }
      const transaction: Transaction =
        (id !== undefined && !endpoint) || call.rejected
          ? { rejected: true }
          : { rejected: false, requirements: transactionRequirements(call.requirements, rule), rule };
      const transactionKey = JSON.stringify([entry.id, rowKey]);
      transactions.set(transactionKey, transaction);
      if (action !== undefined)
        for (const [route, routeRate] of routes) {
          const key = readoutKey(entry.id, action, route);
          const references = readouts.get(key) ?? [];
          references.push({ key: transactionKey, rate: routeRate });
          readouts.set(key, references);
        }
      if (transaction.rejected) {
        refuse(entry.id);
        continue;
      }
      const timing = overrideWork(entry.timing, call.latencyMs);
      seconds += (rate * timing.threadHoldMs) / 1000;
      for (const { key, quota, cost } of transaction.requirements) {
        if (cost > (quota.burst ?? quota.amount)) refuse(entry.id);
        add(key, (quota.amount * 1000) / quota.windowMs, rate * cost, entry.id);
      }
      for (const [key, limit] of call.limits) {
        if (limit === 0) calling.set(entry.id, 0);
        add(key, limit, (rate * timing.memoryResidenceMs) / 1000, entry.id, true);
      }
    }
    const slots = Math.min(entry.policy.slots ?? Infinity, entry.policy.api.maxInFlight ?? Infinity);
    if (slots === 0 && rows.size) calling.set(entry.id, 0);
    if (slots < Infinity) add(slotsKey(entry.id), slots, seconds, entry.id, true);
  }
  // Unmanaged routers' rule quotas: one charge per forwarded request.
  for (const { router, action, route, requirements, rate } of routed) {
    if (byId.has(router)) continue;
    const transaction: Transaction = { rejected: false, requirements, rule: requirements };
    transactions.set(readoutKey(router, action, route), transaction);
    readouts.set(readoutKey(router, action, route), [{ key: readoutKey(router, action, route), rate }]);
    for (const { key, quota, cost } of transaction.requirements)
      add(key, cost > (quota.burst ?? quota.amount) ? 0 : (quota.amount * 1000) / quota.windowMs, rate * cost);
  }
  /** What each can take of a limit they use in turn, when it's too little for all: the quiet ones all they need. */
  const evenShare = ({
    capacity,
    demand,
    members,
  }: {
    capacity: number;
    demand: number;
    members: Map<string, number>;
  }) => {
    const users = [...members].flatMap(([id, used]) => {
      const { turns, offered } = byId.get(id)!;
      return turns && used > 0 ? [{ offered, cost: used / offered }] : [];
    });
    const covered = users.reduce((sum, { offered, cost }) => sum + offered * cost, 0);
    if (users.length < 2 || capacity >= demand || covered < demand * (1 - 1e-9)) return undefined;
    let left = capacity;
    let costs = users.reduce((sum, { cost }) => sum + cost, 0);
    for (const { offered, cost } of users.sort((a, b) => a.offered - b.offered)) {
      if (offered * costs > left) break;
      left -= offered * cost;
      costs -= cost;
    }
    return left / costs;
  };
  for (const budget of budgets.values())
    if (budget.demand > 0) {
      const even = evenShare(budget);
      const limits = budget.calls ? calling : refusing;
      for (const id of budget.members.keys()) {
        const entry = byId.get(id);
        if (entry)
          limits.set(id, Math.min(limits.get(id) ?? 0, even ?? (entry.offered * budget.capacity) / budget.demand));
      }
    }
  const admitted = routed.map(({ router, action, route, rate }) => {
    if (!(rate > 0)) return 1;
    const references = readouts.get(readoutKey(router, action, route)) ?? [];
    return (
      references.reduce((sum, { key, rate: offered }) => {
        const transaction = transactions.get(key);
        if (!transaction || transaction.rejected) return sum;
        const fraction = transaction.rule.reduce((fraction, { key, quota, cost }) => {
          const budget = budgets.get(key);
          if (!budget || cost > (quota.burst ?? quota.amount)) return 0;
          return Math.min(fraction, budget.demand > 0 ? Math.min(1, budget.capacity / budget.demand) : 1);
        }, 1);
        return sum + offered * fraction;
      }, 0) / rate
    );
  });
  const capacities = new Map([...calling].map(([id, calls]) => [id, Math.min(calls, refusing.get(id)!)]));
  return { capacities, refusing, calling, admitted };
}
