import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import type { EditorApi } from "../editor/types";
import { t } from "../i18n";
import { formatNumber } from "../i18n/format";
import type { CostInputs } from "../model/prices";
import type { DiagramFile } from "../model/types";
import { getStencil } from "../stencils/registry";
import { stencilRole } from "../stencils/roles";
import { setInput, setKindPrice, setOwnPrice, today, withoutOwnPrices } from "./edit";
import { AmountForm, CurrencyField } from "./fields";
import {
  driverName,
  formatMoney,
  formatPrice,
  formatQuantity,
  noteText,
  perUnits,
  termName,
  unknownText,
  workingText,
} from "./format";
import { unitOf, type DriverId } from "./rules";
import type { CostLine, CostRow, Need } from "./usage";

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
      return row.rule.chunkKB || row.rule.drivers.gb ? ["messageKB"] : [];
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

/** One component: its quantities and prices, and on request how each number is worked out. */
export function CostRowView({
  row,
  before,
  diagram,
  editor,
  alone = false,
}: {
  row: CostRow;
  before?: CostRow;
  diagram: DiagramFile;
  editor?: EditorApi;
  /** In the inspector: the component is already named and selected. */
  alone?: boolean;
}) {
  const [open, setOpen] = useState(alone);
  const [own, setOwn] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The button the open form replaced, by test id: focus goes back to it. */
  const back = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (editing || !back.current) return;
    const ids = [back.current, back.current.replace("cost-need-", "cost-setting-")];
    for (const id of ids) root.current?.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.focus();
    back.current = undefined;
  }, [editing]);
  const close = (opener: string) => (byKey: boolean) => {
    if (byKey) back.current = opener;
    setEditing(null);
  };
  const [currency, setCurrency] = useState(diagram.prices?.currency ?? "USD");
  const node = diagram.nodes.find((n) => n.id === row.id);
  const money = row.currency ?? diagram.prices?.currency ?? row.inputs.prices?.currency ?? currency;
  const hasOwn = !!row.inputs.prices && !row.stale;
  const same = diagram.nodes.filter((n) => n.stencil === row.stencil).length;
  const readsBroker = diagram.edges.some(
    (e) =>
      e.to === row.id &&
      ["queue", "topic", "stream"].includes(stencilRole(diagram.nodes.find((n) => n.id === e.from)?.stencil ?? "")),
  );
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
  const id = `cost-how-${row.id}`;
  return (
    <div ref={root} className="cost-row" data-testid={`cost-row-${row.id}`}>
      <div className="cost-row-head">
        {!alone &&
          (editor ? (
            <button
              type="button"
              className="cost-name"
              data-testid={`cost-select-${row.id}`}
              title={t("cost.selectHint")}
              onClick={() => editor.select({ nodeIds: [row.id], edgeIds: [], groupIds: [] })}
            >
              <bdi>{row.label || row.id}</bdi>
            </button>
          ) : (
            <span className="cost-name">
              <bdi>{row.label || row.id}</bdi>
            </span>
          ))}
        {row.cost !== undefined && (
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
          const need = line.unknown && line.unknown in LIMITS ? (line.unknown as Need) : undefined;
          const name = driverName(line.driver, row.kind);
          const pricing = editing && "price" in editing && editing.price === line.driver;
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
                ) : need && editor && !(editing && "setting" in editing && editing.setting === need) ? (
                  <button
                    type="button"
                    className="link-btn"
                    data-testid={`cost-need-${need}`}
                    onClick={() => setEditing({ setting: need })}
                  >
                    {unknownText(need)}
                  </button>
                ) : need && editor ? (
                  settingForm(need)
                ) : (
                  <span className="cost-unknown" data-testid="cost-unknown">
                    {unknownText(line.unknown!)}
                  </span>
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
                {pricing ? (
                  <AmountForm
                    testId="cost-price-input"
                    label={t("cost.priceFor", { driver: name, unit: perUnits(unitFor(row, line)) })}
                    initial={
                      line.price
                        ? formatNumber(line.price.price, { useGrouping: false, maximumFractionDigits: 15 })
                        : ""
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
                      <small>
                        {t("cost.forAll", { number: formatNumber(same), kind: getStencil(row.stencil).label })}
                      </small>
                    )}
                  </AmountForm>
                ) : line.price ? (
                  <>
                    {editor ? (
                      <button
                        type="button"
                        className="link-btn"
                        data-testid={`cost-price-${line.driver}`}
                        onClick={() => setEditing({ price: line.driver })}
                      >
                        {t("cost.price", {
                          price: formatPrice(line.price.price, money),
                          unit: perUnits(line.price.per),
                        })}
                      </button>
                    ) : (
                      <span data-testid={`cost-price-${line.driver}`}>
                        {t("cost.price", {
                          price: formatPrice(line.price.price, money),
                          unit: perUnits(line.price.per),
                        })}
                      </span>
                    )}
                  </>
                ) : (
                  editor && (
                    <button
                      type="button"
                      className="link-btn cost-add"
                      data-testid={`cost-price-${line.driver}`}
                      aria-label={t("cost.addPriceFor", { driver: name, name: row.label || row.id })}
                      onClick={() => setEditing({ price: line.driver })}
                    >
                      {t("cost.addPrice")}
                    </button>
                  )
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {row.currency && diagram.prices && (
        <p className="cost-missing" data-testid="cost-foreign">
          {t("cost.otherCurrency", { own: row.currency, shared: diagram.prices.currency })}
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
            {row.notes.map((note) => (
              <p key={note} data-testid={`cost-note-${note}`}>
                {noteText(note, row.rule.chunkKB)}
              </p>
            ))}
            {editor &&
              settingsOf(row, readsBroker)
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
            {editor &&
              (row.inputs.prices ? (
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
              ))}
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

const unitFor = (row: CostRow, line: CostLine) => line.price?.per ?? unitOf(row.stencil, line.driver);
