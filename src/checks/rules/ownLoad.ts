import type { NodeCapacity } from "../../sim/capacity";
import { formatRate, type CheckContext } from "../context";

const DEFAULT_RATE = 2;

/** What a component gets and handles at the diagram's own rates: in English, and as data for its words. */
export function ownLoad(ctx: CheckContext, n: NodeCapacity) {
  const sources = ctx.diagram.nodes.filter((node) => ctx.role(node.id) === "source");
  const unset = sources.filter((node) => typeof node.props?.ratePerSec !== "number");
  const all = unset.length === sources.length;
  const rates = unset.length
    ? `the diagram's own rates (${all ? "" : "sources without a rate send "}${formatRate(DEFAULT_RATE)}${all ? " per source" : ""})`
    : "the diagram's own rates";
  const percent = Math.round(n.utilization * 100);
  const finite = Number.isFinite(n.utilization);
  const load = finite
    ? `it gets ${formatRate(n.offered)} and handles ${formatRate(n.capacity)} (${percent}%)`
    : `it gets ${formatRate(n.offered)} and can't handle any`;
  return {
    text: `At ${rates}, ${load}`,
    words: {
      ...(unset.length ? { unset: { rate: DEFAULT_RATE, all } } : {}),
      offered: n.offered,
      ...(finite ? { capacity: n.capacity, percent } : {}),
    },
  };
}
