import { t } from "../i18n";
import { driverName } from "./format";
import type { CostReport } from "./usage";

/** Tab-separated, so it pastes into a spreadsheet as cells. Numbers stay plain: a sheet formats its own. */
export function costTable(report: CostReport): string {
  // A label that starts like a formula would run as one in the sheet it's pasted into.
  const cell = (value: string | number | undefined) => {
    const text = String(value ?? "")
      .replace(/[\t\r\n]+/g, " ")
      .trim();
    return typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text;
  };
  const plain = (n: number | undefined) => (n === undefined ? undefined : Number(n.toPrecision(6)));
  const rows = report.rows.flatMap((row) =>
    row.lines.map((line) => [
      row.label || row.id,
      driverName(line.driver, row.kind),
      plain(line.quantity),
      line.price?.price,
      line.price?.per,
      plain(line.cost),
      line.price ? (row.currency ?? report.currency) : undefined,
    ]),
  );
  const head = [
    t("cost.colComponent"),
    t("cost.colDriver"),
    t("cost.colQuantity"),
    t("cost.colPrice"),
    t("cost.colPer"),
    t("cost.colCost"),
    t("cost.currency"),
  ];
  return [head, ...rows].map((r) => r.map(cell).join("\t")).join("\n") + "\n";
}
