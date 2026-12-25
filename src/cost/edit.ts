import type { CostInputs, DiagramPrices, DriverPrices } from "../model/prices";

// What typing a price does to the file. Pure: the caller writes the result as one undoable edit. An edit that
// leaves nothing returns undefined, so a file whose last price is removed is the file it was before the first.

const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

/** Today where the person is, as the file writes days. */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

interface PriceEdit {
  stencil: string;
  driver: string;
  /** Undefined removes it. 0 is a price. */
  price: number | undefined;
  per: number;
  currency: string;
  day: string;
}

const withDriver = (drivers: DriverPrices, { driver, price, per }: PriceEdit): DriverPrices =>
  price === undefined ? without(drivers, driver) : { ...drivers, [driver]: { price, per } };

/**
 * A price for every component of a kind. The date stays the day of the oldest price: retyping one doesn't make the
 * others newer. It moves to today only when this is the one price there is.
 */
export function setKindPrice(prices: DiagramPrices | undefined, edit: PriceEdit): DiagramPrices | undefined {
  const before = prices?.stencils ?? {};
  const drivers = withDriver(Object.hasOwn(before, edit.stencil) ? before[edit.stencil] : {}, edit);
  const rest = without(before, edit.stencil);
  const stencils = Object.keys(drivers).length ? { ...rest, [edit.stencil]: drivers } : rest;
  const count = Object.values(stencils).reduce((n, d) => n + Object.keys(d).length, 0);
  if (!count) return undefined;
  const only = count === 1 && edit.price !== undefined;
  return {
    ...(prices ?? { currency: edit.currency }),
    currency: prices?.currency ?? edit.currency,
    asOf: only || !prices ? edit.day : prices.asOf,
    stencils,
  };
}

/** One component's own price. Its first one starts from its kind's list, so its bill is still whole. */
export function setOwnPrice(
  inputs: CostInputs | undefined,
  kind: DiagramPrices | undefined,
  edit: PriceEdit,
): CostInputs | undefined {
  const own = inputs?.prices?.for === edit.stencil ? inputs.prices : undefined;
  const shared = kind && Object.hasOwn(kind.stencils, edit.stencil) ? kind.stencils[edit.stencil] : {};
  const drivers = withDriver(own?.drivers ?? shared, edit);
  if (!Object.keys(drivers).length) return withoutOwnPrices(inputs);
  const alone = Object.keys(drivers).length === 1 && edit.price !== undefined;
  return {
    ...inputs,
    prices: {
      for: edit.stencil,
      currency: own?.currency ?? kind?.currency ?? edit.currency,
      asOf: alone ? edit.day : (own?.asOf ?? kind?.asOf ?? edit.day),
      drivers,
    },
  };
}

export function withoutOwnPrices(inputs: CostInputs | undefined): CostInputs | undefined {
  return setInput(inputs, "prices", undefined);
}

export function setInput<K extends keyof CostInputs>(
  inputs: CostInputs | undefined,
  key: K,
  value: CostInputs[K],
): CostInputs | undefined {
  const next = value === undefined ? without({ ...inputs }, key) : { ...inputs, [key]: value };
  return Object.keys(next).length ? next : undefined;
}
