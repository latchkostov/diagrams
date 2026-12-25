import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { ReadoutDisclosure } from "../live/ReadoutDisclosure";
import type { DiagramFile } from "../model/types";
import { today } from "./edit";
import { CurrencyField } from "./fields";
import { formatDay } from "./format";
import "../styles/cost-editing.css";

/** Before the first price. */
export const NoPrices = () => (
  <p className="cost-lead" data-testid="cost-no-prices">
    {t("cost.noPrices")}
  </p>
);

/** The whole price list's currency and day. Changing the currency never converts anything, and says so. */
export function PriceList({ diagram, editor }: { diagram: DiagramFile; editor: EditorApi }) {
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
