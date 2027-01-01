import type { Expectation } from "../../model/types";
import type { SimEngine } from "../../sim/types";
import { toRealUnits } from "../../sim/units";
import { FEW } from "./growth";
import { needsTraffic, type Missed, type Unsure } from "./plan";

// How a run's expectations came out, for Try it in the simulation: each by its own numbers, and by how much, since a dot
// that stands for several messages can decide a close one.

/** What an expectation can be about that isn't a number of messages. */
const SHARES: readonly string[] = ["p50", "p95", "hitRatio", "originOffload", "amplification"];
const isShare = ({ metric }: Expectation) => "field" in metric && SHARES.includes(metric.field);
/** The engine keeps response times in steps of 12%. */
const SHARE_STEP = 0.12;
const meets = ({ op, value }: Expectation, now: number) =>
  op === "=="
    ? now === value
    : op === "<"
      ? now < value
      : op === "<="
        ? now <= value
        : op === ">"
          ? now > value
          : now >= value;

/** How each expectation came out by its own numbers, and by how much it cleared its limit, or missed it (below 0). */
interface Outcome {
  e: Expectation;
  met?: boolean;
  atMs: number;
  margin?: number;
  /** What it's about isn't there. */
  unknown?: boolean;
  /** Nothing later counts. */
  asked?: boolean;
}

export function createOutcomes(engine: SimEngine, expectations: readonly Expectation[], scale: number) {
  const outcomes = expectations.map((e): Outcome => ({ e, atMs: 0 }));
  /** Call it after each step. `final`: the simulation is over. */
  const judge = (at: number, final: boolean) => {
    for (const o of outcomes) {
      const { e } = o;
      const when = e.when ?? "end";
      if (o.asked || (when === "end" ? !final : when === "at" && at < (e.atMs ?? 0))) continue;
      o.asked = when === "end" || when === "at";
      const measured = engine.measure(e.metric);
      if (measured === undefined) {
        o.unknown = true;
        continue;
      }
      if (isShare(e) && !measured && !hasData(e)) continue;
      const value = isShare(e) ? measured : toRealUnits(measured, scale);
      const met = meets(e, value);
      const margin =
        e.op === "==" ? -Math.abs(value - e.value) : e.op.startsWith("<") ? e.value - value : value - e.value;
      // Once is enough for "eventually", and to break an "always". By how much is only known in the end.
      if (o.met !== met && (o.met === undefined || o.met === (when === "always"))) {
        o.atMs = at;
        o.met = met;
      }
      const extreme = when === "always" ? Math.min : Math.max;
      o.margin = o.margin === undefined ? margin : extreme(o.margin, margin);
    }
  };
  /** A time or a share reads 0 when there's nothing to take it from, but 0 can also be what it is. */
  function hasData({ metric }: Expectation): boolean {
    if (!("node" in metric) || !engine.measure({ node: metric.node, field: "processed" })) return false;
    const recent = engine.snapshot().nodes[metric.node]?.cacheDetails?.window;
    return metric.field === "p50" || metric.field === "p95" || !recent || recent.requests > 0;
  }
  /** Where a dot is several messages, a few more or less would have decided it the other way. None at all is none. */
  const isClose = ({ e, margin = 0 }: Outcome) =>
    scale > 1 &&
    !(!e.op.startsWith(">") && margin === e.value) &&
    Math.abs(margin) < (isShare(e) ? e.value * SHARE_STEP : FEW * scale);
  const missed = () =>
    outcomes
      .filter((o) => o.met === false)
      .map(({ e, atMs }): Missed => ({
        label: e.label,
        atMs,
        ...("node" in e.metric && { node: e.metric.node }),
        ...(needsTraffic(e) && { more: true }),
      }));
  /** One that plainly wasn't met decides, whatever became of the others. */
  function undecided(): Unsure | undefined {
    const plain = (o: Outcome) => o.met !== undefined && !isClose(o);
    const open = outcomes.find((o) => !plain(o));
    if (!open || outcomes.some((o) => plain(o) && !o.met)) return undefined;
    return { why: open.unknown ? "pending" : open.met === undefined ? "unmeasured" : "close", label: open.e.label };
  }
  return { judge, missed, undecided };
}
