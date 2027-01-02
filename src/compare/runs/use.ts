import { costReport, WARNINGS, type CostReport, type Unknown } from "../../cost/usage";
import type { CostKind, DriverId } from "../../cost/rules";
import type { DiagramFile, Simulation } from "../../model/types";
import { trafficWindow } from "../../sim/simulation";
import { SIDES, type Side, type Versions } from "./plan";

// Monthly use of two versions under the same traffic, as docs/COST.md works it out: calculated, not played. Requests of one
// kind of component add up; what can't be known, or counts traffic that wouldn't be served, isn't given a number.

/** `limit`: more arrives than is served, a breaker would open, or it starts out down. */
export type Amount = { quantity: number } | { none: true } | { why: Unknown | "limit" };
export interface UseRow extends Record<Side, Amount> {
  stencil: string;
  kind: CostKind;
  driver: DriverId;
}
export interface MonthlyUse {
  /** Only what differs, or can't be told in one of them. */
  rows: UseRow[];
  /** What both use, and as much of it. */
  same: number;
  /** Both priced in full, with the same prices. */
  cost?: Record<Side, number> & { currency: string; asOf: string };
  /** The newer version has prices, but not for all of it. */
  unpriced?: true;
  /** Components without a rule, in either version. What people use themselves is nobody's bill. */
  notCounted: string[];
}

/** Less than this is how computers round. */
const SAME = 0.0005;

/** The older version at the newer one's prices: another price list isn't another design. */
function repriced(older: DiagramFile, newer: DiagramFile): DiagramFile {
  const own = new Map(newer.nodes.map((n) => [n.id, n.props?.costInputs as { prices?: unknown } | undefined]));
  return {
    ...older,
    prices: newer.prices,
    nodes: older.nodes.map((n) => {
      const inputs = n.props?.costInputs as object | undefined;
      const prices = own.get(n.id)?.prices;
      return inputs || prices ? { ...n, props: { ...n.props, costInputs: { ...inputs, prices } } } : n;
    }),
  };
}

const warns = ({ rows }: CostReport) => rows.some((row) => row.notes.some((note) => WARNINGS.has(note)));

function amounts({ rows }: CostReport) {
  const all = new Map<string, { row: Pick<UseRow, "stencil" | "kind" | "driver">; amount: Amount }>();
  for (const { stencil, kind, lines, notes } of rows)
    for (const { driver, quantity, unknown } of lines) {
      const key = JSON.stringify([stencil, driver]);
      const before = all.get(key)?.amount;
      const limit = notes.some((note) => WARNINGS.has(note));
      const mine: Amount =
        quantity === undefined ? { why: unknown! } : limit ? { why: "limit" } : { quantity: quantity };
      const amount =
        before && "why" in before
          ? before
          : before && "quantity" in before && "quantity" in mine
            ? { quantity: before.quantity + mine.quantity }
            : mine;
      all.set(key, { row: { stencil, kind, driver }, amount });
    }
  return all;
}

const alike = (a: Amount, b: Amount) =>
  "quantity" in a && "quantity" in b
    ? Math.abs(a.quantity - b.quantity) <= SAME * Math.max(a.quantity, b.quantity)
    : false;

/** One rate from start to end, so all sources over the same time: what there is a month of. */
const isSteady = ({ traffic, timeline = [] }: Simulation) =>
  traffic.length > 0 &&
  traffic.every(({ shape }) => shape.kind === "constant") &&
  new Set(traffic.map(({ shape }) => JSON.stringify(trafficWindow(shape)))).size === 1 &&
  timeline.every(({ action }) => action.do === "note" || action.do === "trace");

/** Undefined when neither version has anything that is billed by a rule. */
export function monthlyUse(versions: Versions, simulation: Simulation): MonthlyUse | "unsteady" | undefined {
  if (!isSteady(simulation)) return "unsteady";
  const reports = {
    older: costReport(repriced(versions.older, versions.newer), simulation),
    newer: costReport(versions.newer, simulation),
  };
  const [older, newer] = SIDES.map((side) => amounts(reports[side]));
  const keys = [...new Set([...older.keys(), ...newer.keys()])];
  if (!keys.length) return undefined;
  const none: Amount = { none: true };
  const rows = keys.map((key) => ({
    ...(newer.get(key) ?? older.get(key))!.row,
    older: older.get(key)?.amount ?? none,
    newer: newer.get(key)?.amount ?? none,
  }));
  const differ = rows.filter((row) => !alike(row.older, row.newer));
  const full = (r: CostReport) => r.total !== undefined && !r.missing && !r.foreign && !warns(r);
  const people = new Set(
    SIDES.flatMap((side) => versions[side].nodes.flatMap((n) => (n.stencil.startsWith("client.") ? [n.id] : []))),
  );
  const { older: then, newer: now } = reports;
  const currency = now.currency;
  const priced = full(then) && full(now) && !!currency && then.currency === currency;
  return {
    rows: differ,
    same: rows.length - differ.length,
    ...(priced && { cost: { older: then.total!, newer: now.total!, currency, asOf: now.asOf! } }),
    ...(!priced && now.total !== undefined && { unpriced: true as const }),
    notCounted: [
      ...new Set(
        SIDES.flatMap((side) => reports[side].notCounted.flatMap((n) => (people.has(n.id) ? [] : [n.label || n.id]))),
      ),
    ],
  };
}
