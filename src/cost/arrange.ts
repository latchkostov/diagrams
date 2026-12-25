import { t } from "../i18n";
import { kindName } from "./format";
import type { CostReport, CostRow } from "./usage";

/** With prices, one list by cost. Without, by kind: requests and instance hours can't be put in one order. */
export function arrange(report: CostReport): { title: string; rows: CostRow[] }[] {
  const comparable = (r: CostRow) => r.cost !== undefined && !r.currency;
  const priced = report.rows.filter(comparable).sort((a, b) => b.cost! - a.cost!);
  const kinds = new Map<string, CostRow[]>();
  for (const row of report.rows)
    if (!comparable(row)) kinds.set(kindName(row.kind), [...(kinds.get(kindName(row.kind)) ?? []), row]);
  const size = (r: CostRow) => r.lines[0].quantity ?? -1;
  return [
    ...(priced.length ? [{ title: t("cost.byCost"), rows: priced }] : []),
    ...[...kinds].map(([title, rows]) => ({ title, rows: rows.sort((a, b) => size(b) - size(a)) })),
  ];
}
