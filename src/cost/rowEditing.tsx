import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { formatNumber } from "../i18n/format";
import type { CostInputs } from "../model/prices";
import type { DiagramFile } from "../model/types";
import { getStencil } from "../stencils/registry";
import { stencilRole } from "../stencils/roles";
import { setInput, setKindPrice, setOwnPrice, today, withoutOwnPrices } from "./edit";
import { AmountForm, CurrencyField } from "./fields";
import { perUnits, priceText } from "./format";
import { costRule, unitOf, type DriverId } from "./rules";
import type { CostLine, CostRow, Need } from "./usage";
import "../styles/cost-editing.css";

// Typing into a component's row. The read-only viewer leaves this file out (scripts/interactive-viewer.ts).

/** The numbers a component can be given: its own cost inputs, or a setting the simulation already has. */
type Setting = Exclude<keyof CostInputs, "prices"> | "messageKB" | "ingestUnits";
const LIMITS: Record<Setting, { min: number; max: number }> = {
  memoryMB: { min: 1, max: 1e7 },
  batch: { min: 1, max: 1e4 },
  writePercent: { min: 0, max: 100 },
  inputTokens: { min: 0, max: 1e9 },
  outputTokens: { min: 0, max: 1e9 },
  messageKB: { min: 0.01, max: 1e6 },
  ingestUnits: { min: 1, max: 1e6 },
};
const settingName = (s: Setting): string => {
  switch (s) {
    case "memoryMB":
      return t("cost.memory");
    case "batch":
      return t("cost.batch");
    case "writePercent":
      return t("cost.writeShare");
    case "inputTokens":
      return t("cost.inputPerCall");
    case "outputTokens":
      return t("cost.outputPerCall");
    case "messageKB":
      return t("cost.messageSize");
    case "ingestUnits":
      return t("cost.throughputUnits");
  }
};

const needText = (need: Need): string => {
  switch (need) {
    case "memoryMB":
      return t("cost.needMemory");
    case "messageKB":
      return t("cost.needSize");
    case "inputTokens":
    case "outputTokens":
      return t("cost.needTokens");
    case "ingestUnits":
      return t("cost.needUnits");
  }
};

/** The settings that change this component's numbers, whether or not they're set. */
function settingsOf(row: CostRow, readsBroker: boolean): Setting[] {
  switch (row.kind) {
    case "function":
      return readsBroker ? ["memoryMB", "batch"] : ["memoryMB"];
    case "service":
      return readsBroker ? ["batch"] : [];
    case "queue":
    case "topic":
    case "cdn":
      return row.rule.chunkKB || row.rule.drivers.gb || row.rule.drivers.tib ? ["messageKB"] : [];
    case "stream":
      return row.rule.drivers.unitHours ? ["ingestUnits", "messageKB"] : ["messageKB"];
    case "database":
    case "store":
      return ["writePercent"];
    case "model":
      return ["inputTokens", "outputTokens"];
    default:
      return [];
  }
}

type Editing = { price: DriverId } | { setting: Setting } | null;

export interface RowEditing {
  /** Its name, as a button that selects it. */
  name: () => ReactNode;
  /** What stands in for a quantity that needs a setting: a button, or the setting being typed. */
  need: (line: CostLine) => ReactNode;
  price: (line: CostLine, name: string) => ReactNode;
  settings: () => ReactNode;
}

/** Undefined where nothing can be edited. */
export function useRowEditing({
  row,
  diagram,
  editor,
  alone,
  root,
  money: known,
}: {
  row: CostRow;
  diagram: DiagramFile;
  editor?: EditorApi;
  alone: boolean;
  root: RefObject<HTMLDivElement | null>;
  /** The row's currency, once the diagram or the component has one. */
  money?: string;
}): RowEditing | undefined {
  const [own, setOwn] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  /** The button the open form replaced, by test id, until focus is back on something that stays. */
  const back = useRef<{ id: string; given?: boolean }>(undefined);
  useLayoutEffect(() => {
    const opener = back.current;
    if (editing || !opener) return;
    const find = (id: string) => root.current?.querySelector<HTMLElement>(`[data-testid="${CSS.escape(id)}"]`);
    const button = find(opener.id);
    if (button) {
      if (!opener.given) button.focus();
      opener.given = true;
      // "Set memory" goes once the value is set, which in Live is a moment after the form closes.
      if (!opener.id.startsWith("cost-need-")) back.current = undefined;
      return;
    }
    back.current = undefined;
    if (document.activeElement && document.activeElement !== document.body) return;
    (find(opener.id.replace("cost-need-", "cost-setting-")) ?? find(`cost-how-${row.id}`))?.focus();
  }, [editing, row, root]);
  const close = (opener: string) => (byKey: boolean) => {
    if (byKey) back.current = { id: opener };
    setEditing(null);
  };
  const [currency, setCurrency] = useState(diagram.prices?.currency ?? "USD");
  const node = diagram.nodes.find((n) => n.id === row.id);
  const money = known ?? currency;
  const hasOwn = !!row.inputs.prices && !row.stale;
  const same = diagram.nodes.filter((n) => n.stencil === row.stencil).length;
  const readsBroker = diagram.edges.some((e) => {
    const from = e.to === row.id && diagram.nodes.find((n) => n.id === e.from)?.stencil;
    return from && ["queue", "topic", "stream"].includes(stencilRole(from)) && !costRule(from)?.single;
  });
  const inputsNow = () =>
    editor?.getDiagram().nodes.find((n) => n.id === row.id)?.props?.costInputs as CostInputs | undefined;

  const savePrice = (line: CostLine, price: number | undefined) => {
    if (!editor) return;
    const shared = editor.getDiagram().prices;
    const edit = {
      stencil: row.stencil,
      driver: line.driver,
      price,
      per: line.price?.per ?? unitOf(row.stencil, line.driver),
      currency,
      day: today(),
    };
    if (own || hasOwn) editor.setNodeProps(row.id, { costInputs: setOwnPrice(inputsNow(), shared, edit) });
    else editor.updateMeta({ prices: setKindPrice(shared, edit) });
  };
  const valueOf = (s: Setting) =>
    s === "messageKB" || s === "ingestUnits" ? (node?.props?.[s] as number | undefined) : row.inputs[s];
  const saveSetting = (s: Setting, value: number | undefined) => {
    if (s === "messageKB" || s === "ingestUnits") editor?.setNodeProps(row.id, { [s]: value });
    else editor?.setNodeProps(row.id, { costInputs: setInput(inputsNow(), s, value) });
  };
  const settingForm = (s: Setting) => (
    <AmountForm
      testId={`cost-set-${s}`}
      label={settingName(s)}
      initial={valueOf(s) === undefined ? "" : formatNumber(valueOf(s)!, { useGrouping: false })}
      {...LIMITS[s]}
      onSave={(value) => saveSetting(s, value)}
      onClose={close(row.lines.some((l) => l.unknown === s) ? `cost-need-${s}` : `cost-setting-${s}`)}
    />
  );

  if (!editor) return undefined;
  return {
    name: () => (
      <button
        type="button"
        className="cost-name"
        data-testid={`cost-select-${row.id}`}
        title={t("cost.selectHint")}
        onClick={() => editor.select({ nodeIds: [row.id], edgeIds: [], groupIds: [] })}
      >
        <bdi>{row.label || row.id}</bdi>
      </button>
    ),
    need: (line) => {
      const need = line.unknown && line.unknown in LIMITS ? (line.unknown as Need) : undefined;
      if (!need) return undefined;
      if (editing && "setting" in editing && editing.setting === need) return settingForm(need);
      return (
        <button
          type="button"
          className="link-btn"
          data-testid={`cost-need-${need}`}
          onClick={() => setEditing({ setting: need })}
        >
          {needText(need)}
        </button>
      );
    },
    price: (line, name) => {
      if (editing && "price" in editing && editing.price === line.driver)
        return (
          <AmountForm
            testId="cost-price-input"
            label={t("cost.priceFor", { driver: name, unit: perUnits(unitFor(row, line)) })}
            currency={money}
            initial={
              line.price ? formatNumber(line.price.price, { useGrouping: false, maximumFractionDigits: 15 }) : ""
            }
            onSave={(price) => savePrice(line, price)}
            onClose={close(`cost-price-${line.driver}`)}
          >
            {diagram.prices || hasOwn ? (
              <span dir="ltr">{money}</span>
            ) : (
              <CurrencyField testId="cost-price-currency" value={currency} onChange={setCurrency} />
            )}
            <span>{perUnits(unitFor(row, line))}</span>
            {!own && !hasOwn && same > 1 && (
              <small>{t("cost.forAll", { number: formatNumber(same), kind: getStencil(row.stencil).label })}</small>
            )}
          </AmountForm>
        );
      return line.price ? (
        <button
          type="button"
          className="link-btn"
          data-testid={`cost-price-${line.driver}`}
          aria-label={t("cost.changePriceFor", {
            price: priceText(line.price, money),
            driver: name,
            name: row.label || row.id,
          })}
          onClick={() => setEditing({ price: line.driver })}
        >
          {priceText(line.price, money)}
        </button>
      ) : (
        <button
          type="button"
          className="link-btn cost-add"
          data-testid={`cost-price-${line.driver}`}
          aria-label={t("cost.addPriceFor", { driver: name, name: row.label || row.id })}
          onClick={() => setEditing({ price: line.driver })}
        >
          {t("cost.addPrice")}
        </button>
      );
    },
    settings: () => (
      <>
        {settingsOf(row, readsBroker)
          // One the numbers can't do without is asked for in its own line above.
          .filter((s) => !row.lines.some((l) => l.unknown === s))
          .map((s) => (
            <div key={s} className="cost-setting">
              <span>{settingName(s)}</span>
              {editing && "setting" in editing && editing.setting === s ? (
                settingForm(s)
              ) : (
                <button
                  type="button"
                  className="link-btn"
                  data-testid={`cost-setting-${s}`}
                  aria-label={t("cost.changeSetting", { setting: settingName(s) })}
                  onClick={() => setEditing({ setting: s })}
                >
                  {valueOf(s) === undefined ? t("cost.notSet") : formatNumber(valueOf(s)!)}
                </button>
              )}
            </div>
          ))}
        {row.inputs.prices ? (
          <button
            type="button"
            className="link-btn"
            data-testid="cost-own-remove"
            onClick={() => {
              setOwn(false);
              editor.setNodeProps(row.id, { costInputs: withoutOwnPrices(inputsNow()) });
            }}
          >
            {row.stale ? t("cost.removeStale") : t("cost.useShared")}
          </button>
        ) : (
          (same > 1 || alone) && (
            <label className="cost-own">
              <input
                type="checkbox"
                data-testid="cost-own"
                checked={own}
                onChange={(e) => setOwn(e.currentTarget.checked)}
              />
              {t("cost.ownPrice")}
            </label>
          )
        )}
      </>
    ),
  };
}

const unitFor = (row: CostRow, line: CostLine) => line.price?.per ?? unitOf(row.stencil, line.driver);
