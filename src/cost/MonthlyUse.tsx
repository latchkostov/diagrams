import { useMemo, useState } from "react";
import type { EditorApi } from "../editor/types";
import { t, useLocale } from "../i18n";
import { formatPercent } from "../i18n/format";
import { copyText } from "../interop/ui/copyText";
import { notify } from "../interop/ui/toast";
import { ReadoutDisclosure } from "../live/ReadoutDisclosure";
import type { DiagramFile, Simulation } from "../model/types";
import { CostRowView } from "./CostRowView";
import { today } from "./edit";
import { formatDay, formatMoney, kindName } from "./format";
import { CurrencyField } from "./fields";
import { costTable } from "./table";
import { costReport, type CostReport, type CostRow } from "./usage";
import "../styles/cost.css";

interface Props {
  diagram: DiagramFile;
  /** The effective simulation: the saved one, or free play, with the panel's inputs. */
  simulation: Simulation;
  /** Omitted where nothing can be edited: prices then only show. */
  editor?: EditorApi;
}

/** The panel's Monthly use: what each component would use in a month, and what that costs once prices are typed. */
export function MonthlyUse({ diagram, simulation, editor }: Props) {
  useLocale();
  const [opened] = useState({ diagram, simulation });
  const [against, setAgainst] = useState("");
  const report = useMemo(() => costReport(diagram, simulation), [diagram, simulation]);
  const others = diagram.simulations ?? [];
  const other = others.find((s) => s.id === against);
  // The same count for what it's compared with, at today's prices: a price just typed isn't a change to the design.
  // A slider moves only this side, so the other one isn't counted again at each step.
  const untouched = !other && opened.diagram === diagram && opened.simulation === simulation;
  const then = useMemo(
    () =>
      untouched
        ? undefined
        : other
          ? costReport(diagram, other)
          : costReport(repriced(opened.diagram, diagram), opened.simulation),
    [untouched, other, opened, diagram],
  );
  const before = then ?? report;
  const rowsBefore = useMemo(() => new Map(before.rows.map((r) => [r.id, r])), [before]);
  const groups = useMemo(() => arrange(report), [report]);

  if (!report.rows.length) return <p data-testid="cost-empty">{t("cost.nothingCounted")}</p>;
  const copy = async () => {
    const ok = await copyText(costTable(report));
    notify(ok ? t("cost.copied") : t("cost.copyFailed"), { kind: ok ? "success" : "error" });
  };
  return (
    <div className="cost" data-testid="cost">
      <p className="cost-lead">
        {t("cost.lead")} {report.shaped && <span data-testid="cost-steady">{t("cost.steady")}</span>}{" "}
        {report.events && <span data-testid="cost-timed">{t("cost.timed")}</span>}
      </p>
      <Total report={report} before={before} prices={diagram.prices} />
      <div className="cost-compare">
        <label>
          <span>{t("cost.compareWith")}</span>
          <select
            className="insp-input"
            data-testid="cost-compare"
            value={other ? against : ""}
            onChange={(e) => setAgainst(e.currentTarget.value)}
          >
            <option value="">{t("cost.sinceOpened")}</option>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {/* One flat list: a row that moves to another group stays open and keeps the keyboard where it was. */}
      <div className="cost-rows">
        {groups.flatMap(({ title, rows }) => [
          <h5 key={`title:${title}`}>{title}</h5>,
          ...rows.map((row) => (
            <CostRowView
              key={`row:${row.id}`}
              row={row}
              before={rowsBefore.get(row.id)}
              shared={report.currency}
              diagram={diagram}
              editor={editor}
            />
          )),
        ])}
      </div>
      {diagram.prices && editor && <PriceList diagram={diagram} editor={editor} />}
      <div className="cost-foot">
        <button type="button" className="cap-preset" data-testid="cost-copy" onClick={() => void copy()}>
          {t("cost.copyTable")}
        </button>
        <p data-testid="cost-excluded">{t("cost.excluded")}</p>
        {report.notCounted.length > 0 && (
          <ReadoutDisclosure
            testId="cost-not-counted"
            title={t("cost.notCounted", { count: report.notCounted.length })}
          >
            <p>{t("cost.notCountedWhy")}</p>
            <ul>
              {report.notCounted.map((n) => (
                <li key={n.id}>
                  <bdi>{n.label || n.id}</bdi>
                </li>
              ))}
            </ul>
          </ReadoutDisclosure>
        )}
      </div>
    </div>
  );
}

/** The opened diagram with today's prices, the shared ones and each component's own. */
function repriced(then: DiagramFile, now: DiagramFile): DiagramFile {
  const own = new Map(now.nodes.map((n) => [n.id, n.props?.costInputs as { prices?: unknown } | undefined]));
  return {
    ...then,
    prices: now.prices,
    nodes: then.nodes.map((n) => ({
      ...n,
      props: {
        ...n.props,
        costInputs: { ...(n.props?.costInputs as object | undefined), prices: own.get(n.id)?.prices },
      },
    })),
  };
}

/** With prices, one list by cost. Without, by kind: requests and instance hours can't be put in one order. */
function arrange(report: CostReport): { title: string; rows: CostRow[] }[] {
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

function Total({ report, before, prices }: { report: CostReport; before: CostReport; prices: DiagramFile["prices"] }) {
  const { total, currency, asOf } = report;
  if (total === undefined || !currency)
    return (
      <p className="cost-lead" data-testid="cost-no-prices">
        {t("cost.noPrices")}
      </p>
    );
  const change = before.total === undefined || before.currency !== currency ? 0 : total - before.total;
  const changed = Math.abs(change) > Math.max(total, before.total ?? 0) * 0.0005;
  return (
    <div className="cost-total" role="status" data-testid="cost-total">
      <strong data-testid="cost-total-amount">{t("cost.total", { cost: formatMoney(total, currency) })}</strong>
      {changed && (
        <span data-testid="cost-total-change">
          {before.total
            ? change > 0
              ? t("cost.moreBy", {
                  cost: formatMoney(Math.abs(change), currency),
                  percent: formatPercent(Math.abs(change) / before.total),
                })
              : t("cost.lessBy", {
                  cost: formatMoney(Math.abs(change), currency),
                  percent: formatPercent(Math.abs(change) / before.total),
                })
            : t("cost.more", { value: formatMoney(change, currency) })}
        </span>
      )}
      <span data-testid="cost-dated">{t("cost.asOf", { date: formatDay(asOf!) })}</span>
      {prices?.note && (
        <span data-testid="cost-note">
          <bdi>{prices.note}</bdi>
        </span>
      )}
      {report.missing > 0 && (
        <span className="cost-missing" data-testid="cost-missing">
          {t("cost.missing", { count: report.missing })}
        </span>
      )}
      {report.foreign > 0 && (
        <span className="cost-missing" data-testid="cost-foreign-count">
          {t("cost.foreign", { count: report.foreign, shared: currency })}
        </span>
      )}
    </div>
  );
}

/** The whole price list's currency and day. Changing the currency never converts anything, and says so. */
function PriceList({ diagram, editor }: { diagram: DiagramFile; editor: EditorApi }) {
  const prices = diagram.prices!;
  const update = (patch: Partial<typeof prices>) => {
    const now = editor.getDiagram().prices;
    if (now) editor.updateMeta({ prices: { ...now, ...patch } });
  };
  return (
    <ReadoutDisclosure
      testId="cost-prices"
      title={t("cost.priceList")}
      summary={t("cost.priceListSummary", { currency: prices.currency, date: formatDay(prices.asOf) })}
    >
      <div className="cost-prices">
        <label>
          <span>{t("cost.currency")}</span>
          <CurrencyField
            testId="cost-currency"
            value={prices.currency}
            onChange={(currency) => currency !== prices.currency && update({ currency })}
          />
        </label>
        <label>
          <span>{t("cost.typedOn")}</span>
          <input
            type="date"
            className="insp-input"
            data-testid="cost-as-of"
            max={today()}
            value={prices.asOf}
            onChange={(e) => e.currentTarget.value && update({ asOf: e.currentTarget.value })}
          />
        </label>
        <p>{t("cost.currencyHint")}</p>
        <button
          type="button"
          className="cap-preset"
          data-testid="cost-clear"
          onClick={() => editor.updateMeta({ prices: undefined })}
        >
          {t("cost.clearPrices")}
        </button>
      </div>
    </ReadoutDisclosure>
  );
}
