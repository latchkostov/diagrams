import type { JsonSchema } from "./jsonSchema";

// The file format's optional prices: the ones a person typed, never the app's own. `prices` on the file serves
// every component of a kind; `costInputs` on a node holds what only it knows (memory, batch, tokens) and, rarely,
// its own prices. Shapes and bounds only, because it loads with the validator: what they're for is in src/cost/.

/** What one unit of a driver costs: `price` for every `per` of them, as the vendor quotes it (2 per 1,000,000). */
export interface UnitPrice {
  price: number;
  per: number;
}
export type DriverPrices = Record<string, UnitPrice>;
interface Dated {
  /** An ISO 4217 code, e.g. "EUR". The app never converts between currencies. */
  currency: string;
  /** The day the prices were typed (YYYY-MM-DD); with several, the day of the oldest. */
  asOf: string;
}
export interface DiagramPrices extends Dated {
  /** Where the prices come from, in the person's words. */
  note?: string;
  /** By stencil id, then by cost driver id. */
  stencils: Record<string, DriverPrices>;
}
export interface NodePrices extends Dated {
  /** The stencil these were typed for: another kind of component ignores them. */
  for: string;
  drivers: DriverPrices;
}
export interface CostInputs {
  /** Memory given to a function, in MB. */
  memoryMB?: number;
  /** Messages a function or service takes from a queue or stream at a time. */
  batch?: number;
  /** The share of a store's operations that write, 0 to 100. */
  writePercent?: number;
  /** Tokens per call to a language model. */
  inputTokens?: number;
  outputTokens?: number;
  prices?: NodePrices;
}

const amount = (maximum: number, minimum = 0) => ({ type: "number", minimum, maximum });
const object = (required: string[], properties: Record<string, JsonSchema>) => ({
  type: "object",
  required,
  properties,
});
const drivers = {
  type: "object",
  additionalProperties: object(["price", "per"], { price: amount(1e9), per: amount(1e12, 1) }),
};
const dated = {
  currency: { type: "string", pattern: "^[A-Z]{3}$" },
  asOf: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$" },
};
export const pricesSchema = object(["currency", "asOf", "stencils"], {
  ...dated,
  note: { type: "string", maxLength: 200 },
  stencils: { type: "object", additionalProperties: drivers },
});
export const costInputsSchema = object([], {
  memoryMB: amount(1e7, 1),
  batch: amount(1e4, 1),
  writePercent: amount(100),
  inputTokens: amount(1e9),
  outputTokens: amount(1e9),
  prices: object(["for", "currency", "asOf", "drivers"], { for: { type: "string" }, ...dated, drivers }),
});
