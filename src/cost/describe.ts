import type { DiagramFile, Simulation } from "../model/types";
import { MONTH_HOURS, costReport, type CostReport } from "./usage";

// The monthly quantities as an agent reads them (describe_diagram with `cost`): bounded, in the person's own prices.

const round = (n: number) => Number(n.toPrecision(4));

export function costFacts(d: DiagramFile, simulation?: Simulation, only?: ReadonlySet<string>) {
  const r: CostReport = costReport(d, simulation);
  return {
    for: simulation ? simulation.title : "the diagram's own rates",
    hoursPerMonth: MONTH_HOURS,
    components: r.rows
      .filter((row) => !only || only.has(row.id))
      .map((row) => ({
        id: row.id,
        monthly: Object.fromEntries(
          row.lines.flatMap((l) => (l.quantity === undefined ? [] : [[l.driver, round(l.quantity)]])),
        ),
        ...(row.lines.some((l) => l.unknown)
          ? { unknown: Object.fromEntries(row.lines.flatMap((l) => (l.unknown ? [[l.driver, l.unknown]] : []))) }
          : {}),
        ...(row.notes.length ? { notes: row.notes } : {}),
        ...(row.cost === undefined
          ? {}
          : { cost: round(row.cost), ...(row.currency ? { currency: row.currency } : {}) }),
      })),
    ...(r.total === undefined
      ? {}
      : {
          total: round(r.total),
          currency: r.currency,
          pricesAsOf: r.asOf,
          componentsWithoutFullPrice: r.missing,
          ...(r.foreign ? { componentsInOtherCurrency: r.foreign } : {}),
        }),
    notCounted: r.notCounted.filter((n) => !only || only.has(n.id)).map((n) => n.id),
  };
}

/** One line for the whole diagram and one per component, so a caller's line limit bounds it. */
export function* costLines(facts: ReturnType<typeof costFacts>, limit = Infinity): Generator<string> {
  const total =
    "total" in facts
      ? `about ${facts.total} ${facts.currency} (prices the person typed, from ${facts.pricesAsOf}; ${facts.componentsWithoutFullPrice} components without a full price${facts.componentsInOtherCurrency ? `, ${facts.componentsInOtherCurrency} priced in another currency and left out` : ""})`
      : "no prices in this file";
  yield `monthly use for ${JSON.stringify(facts.for)} if its steady traffic ran all month (${MONTH_HOURS} h): ${total}; storage, network traffic (except a CDN's and Pub/Sub's), free allowances, discounts, tax and support aren't counted`;
  for (const { id, ...rest } of facts.components) yield `  ${JSON.stringify(id)} ${JSON.stringify(rest)}`;
  const { notCounted } = facts;
  const more = notCounted.length > limit ? ` … ${notCounted.length - limit} more` : "";
  if (notCounted.length)
    yield `  not counted: ${notCounted
      .slice(0, limit)
      .map((id) => JSON.stringify(id))
      .join(", ")}${more}`;
}
