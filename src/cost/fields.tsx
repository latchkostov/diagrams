import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t } from "../i18n";
import { inOtherCurrency, parseAmount } from "./format";

/** Codes offered while typing; any three-letter code is accepted. */
const COMMON = ["USD", "EUR", "GBP", "JPY", "INR", "CAD", "AUD", "CHF", "SEK", "BRL", "PLN", "KRW", "CNY", "MXN"];
const CODE = /^[A-Z]{3}$/;

export function CurrencyField({
  testId,
  value,
  onChange,
}: {
  testId: string;
  value: string;
  onChange: (currency: string) => void;
}) {
  const list = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(value);
  }
  return (
    <>
      <input
        className="insp-input cost-currency"
        data-testid={testId}
        aria-label={t("cost.currency")}
        aria-invalid={!CODE.test(text)}
        value={text}
        list={list}
        maxLength={3}
        dir="ltr"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          const next = e.currentTarget.value.toUpperCase();
          setText(next);
          if (CODE.test(next)) onChange(next);
        }}
        onBlur={() => setText(value)}
      />
      <datalist id={list}>
        {COMMON.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>
    </>
  );
}

/**
 * One amount being typed. Enter (or leaving the field) keeps it as one Undo step, Escape doesn't. Empty means no
 * amount, which `onSave` hears as undefined. Text that isn't a number stays, marked, and saves nothing.
 */
export function AmountForm({
  testId,
  label,
  initial,
  min = 0,
  max = 1e9,
  currency,
  children,
  onSave,
  onClose,
}: {
  testId: string;
  label: string;
  initial: string;
  min?: number;
  max?: number;
  /** A price's currency: its own sign may be typed along, another's is refused. */
  currency?: string;
  children?: ReactNode;
  onSave: (value: number | undefined) => void;
  /** `byKey`: Enter or Escape closed it, so the keyboard needs somewhere to be. */
  onClose: (byKey: boolean) => void;
}) {
  const [text, setText] = useState(initial);
  const [bad, setBad] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const error = useId();
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const save = (leaving = false) => {
    if (done.current) return;
    const value = text.trim() ? parseAmount(text, currency) : undefined;
    if (text.trim() && (value === undefined || value < min || value > max)) {
      // Leaving a half-typed amount drops it, as Escape does; Enter says what's wrong.
      if (!leaving)
        return setBad(
          currency && inOtherCurrency(text, currency) ? t("cost.wrongCurrency", { currency }) : t("cost.notANumber"),
        );
    } else if (text !== initial) onSave(value);
    done.current = true;
    onClose(!leaving);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      // This Escape is the field's: the panel stays open.
      e.preventDefault();
      e.stopPropagation();
      done.current = true;
      onClose(true);
    }
  };
  return (
    // Escape and leaving are handled for the whole group: the amount, the currency and the button.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <form
      className="cost-form"
      onKeyDown={keys}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) save(true);
      }}
    >
      <input
        ref={field}
        className="insp-input"
        data-testid={testId}
        aria-label={label}
        aria-invalid={!!bad}
        aria-describedby={bad ? error : undefined}
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.currentTarget.value);
          setBad("");
        }}
      />
      {children}
      {/* Enter needs a submit button once a form has two fields. */}
      <button type="submit" className="cap-preset" data-testid={`${testId}-save`}>
        {t("cost.save")}
      </button>
      {bad && (
        <span id={error} role="alert" className="cost-bad" data-testid={`${testId}-error`}>
          {bad}
        </span>
      )}
    </form>
  );
}
