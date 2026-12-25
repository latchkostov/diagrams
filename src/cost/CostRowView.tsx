import { useRef, useState } from "react";
import { Icon } from "../components/Icon";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import { getStencil } from "../stencils/registry";
import {
  driverName,
  formatMoney,
  formatQuantity,
  noteText,
  priceText,
  termName,
  unknownText,
  workingText,
} from "./format";
import { useRowEditing } from "./rowEditing";
import { WARNINGS, type CostRow } from "./usage";

/** One component: its quantities and prices, and on request how each number is worked out. */
export function CostRowView({
  row,
  before,
  shared,
  diagram,
  editor,
  alone = false,
}: {
  row: CostRow;
  before?: CostRow;
  /** The total's currency, which a row priced in another one stays out of. */
  shared?: string;
  diagram: DiagramFile;
  editor?: EditorApi;
  /** In the inspector: the component is already named and selected. */
  alone?: boolean;
}) {
  const [open, setOpen] = useState(alone);
  const root = useRef<HTMLDivElement>(null);
  const money = row.currency ?? diagram.prices?.currency ?? row.inputs.prices?.currency;
  const typing = useRowEditing({ row, diagram, editor, alone, root, money });
  const id = `cost-how-${row.id}`;
  return (
    <div ref={root} className="cost-row" data-testid={`cost-row-${row.id}`}>
      <div className="cost-row-head">
        {!alone &&
          (typing?.name() ?? (
            <span className="cost-name">
              <bdi>{row.label || row.id}</bdi>
            </span>
          ))}
        {row.cost !== undefined && money && (
          <strong data-testid={`cost-of-${row.id}`}>{t("cost.about", { cost: formatMoney(row.cost, money) })}</strong>
        )}
        {!alone && (
          <button
            type="button"
            className="cost-how"
            data-testid={`cost-how-${row.id}`}
            aria-expanded={open}
            aria-controls={id}
            aria-label={t("cost.how", { name: row.label || row.id })}
            title={t("cost.howHint")}
            onClick={() => setOpen(!open)}
          >
            <Icon name="chevron-right" size={12} />
          </button>
        )}
      </div>
      <dl>
        {row.lines.map((line) => {
          const then = before?.lines.find((l) => l.driver === line.driver)?.quantity;
          const change = line.quantity === undefined || then === undefined ? 0 : line.quantity - then;
          const name = driverName(line.driver, row.kind);
          return (
            <div key={line.driver} className="cost-line" data-testid={`cost-line-${row.id}-${line.driver}`}>
              <dt>{name}</dt>
              <dd>
                {line.quantity !== undefined ? (
                  <span
                    className="cost-quantity"
                    data-testid="cost-quantity"
                    title={line.terms.map((term) => workingText(term.steps)).join("\n")}
                  >
                    {formatQuantity(line.quantity)}
                  </span>
                ) : (
                  (typing?.need(line) ?? (
                    <span className="cost-unknown" data-testid="cost-unknown">
                      {unknownText(line.unknown!)}
                    </span>
                  ))
                )}
                {Math.abs(change) > (then ?? 0) * 0.0005 && (
                  <span className="cost-change" data-testid="cost-change">
                    {change > 0
                      ? t("cost.more", { value: formatQuantity(Math.abs(change)) })
                      : t("cost.less", { value: formatQuantity(Math.abs(change)) })}
                  </span>
                )}
              </dd>
              <dd className="cost-price">
                {typing
                  ? typing.price(line, name)
                  : line.price &&
                    money && <span data-testid={`cost-price-${line.driver}`}>{priceText(line.price, money)}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
      {row.notes
        .filter((note) => WARNINGS.has(note))
        .map((note) => (
          <p key={note} className="cost-missing" data-testid={`cost-note-${note}`}>
            {noteText(note, row.rule)}
          </p>
        ))}
      {row.currency && shared && (
        <p className="cost-missing" data-testid="cost-foreign">
          {t("cost.otherCurrency", { own: row.currency, shared })}
        </p>
      )}
      {row.stale && (
        <p className="cost-missing" data-testid="cost-stale">
          {t("cost.stale", { kind: getStencil(row.stale.for).label })}
        </p>
      )}
      <div id={id} hidden={!open} className="cost-working" data-testid={`cost-working-${row.id}`}>
        {open && (
          <>
            {row.lines.flatMap((line) =>
              line.terms.map((term, i) => (
                <p key={`${line.driver}:${i}`}>
                  <span>{termName(term.kind) || driverName(line.driver, row.kind)}</span>{" "}
                  <bdi data-testid={`cost-steps-${line.driver}`}>{workingText(term.steps)}</bdi>
                </p>
              )),
            )}
            {row.notes
              .filter((note) => !WARNINGS.has(note))
              .map((note) => (
                <p key={note} data-testid={`cost-note-${note}`}>
                  {noteText(note, row.rule)}
                </p>
              ))}
            {typing?.settings()}
            {row.rule.source && (
              <a href={row.rule.source} target="_blank" rel="noreferrer" data-testid="cost-source">
                {t("cost.source")}
              </a>
            )}
          </>
        )}
      </div>
    </div>
  );
}
