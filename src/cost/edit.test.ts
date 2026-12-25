import { describe, expect, it } from "vitest";
import type { DiagramPrices } from "../model/prices";
import { setInput, setKindPrice, setOwnPrice, today, withoutOwnPrices } from "./edit";

const edit = {
  stencil: "aws.sqs",
  driver: "requests",
  price: 0.4 as number | undefined,
  per: 1e6,
  currency: "EUR",
  day: "2026-12-24",
};
const older: DiagramPrices = {
  currency: "USD",
  asOf: "2026-01-02",
  stencils: { "aws.lambda": { requests: { price: 0.2, per: 1e6 } } },
};

describe("typing a price", () => {
  it("starts the list with the first one, in the currency chosen, dated today", () => {
    expect(setKindPrice(undefined, edit)).toEqual({
      currency: "EUR",
      asOf: "2026-12-24",
      stencils: { "aws.sqs": { requests: { price: 0.4, per: 1e6 } } },
    });
  });

  it("keeps the list's currency and its oldest day when another is added", () => {
    const next = setKindPrice(older, edit)!;
    expect(next).toMatchObject({ currency: "USD", asOf: "2026-01-02" });
    expect(Object.keys(next.stencils)).toEqual(["aws.lambda", "aws.sqs"]);
    expect(older.stencils["aws.sqs"]).toBeUndefined();
  });

  it("moves the day when the only price is typed again", () => {
    const only = setKindPrice(older, { ...edit, stencil: "aws.lambda", price: 0.25 })!;
    expect(only.asOf).toBe("2026-12-24");
  });

  it("keeps a price of 0, and leaves nothing behind once the last price is removed", () => {
    const free = setKindPrice(undefined, { ...edit, price: 0 })!;
    expect(free.stencils["aws.sqs"].requests.price).toBe(0);
    expect(setKindPrice(free, { ...edit, price: undefined })).toBeUndefined();
    expect(setKindPrice(undefined, { ...edit, price: undefined })).toBeUndefined();
  });

  it("isn't confused by a kind named like something every object has", () => {
    expect(setKindPrice(older, { ...edit, stencil: "constructor" })!.stencils.constructor).toEqual({
      requests: { price: 0.4, per: 1e6 },
    });
  });
});

describe("one component's own price", () => {
  it("starts from its kind's prices, so the rest of its bill stays", () => {
    const own = setOwnPrice({ batch: 5 }, older, { ...edit, stencil: "aws.lambda", driver: "gbSeconds" })!;
    expect(own).toEqual({
      batch: 5,
      prices: {
        for: "aws.lambda",
        currency: "USD",
        asOf: "2026-01-02",
        drivers: { requests: { price: 0.2, per: 1e6 }, gbSeconds: { price: 0.4, per: 1e6 } },
      },
    });
  });

  it("replaces prices typed for another kind", () => {
    const stale = { prices: { for: "aws.ec2", currency: "GBP", asOf: "2025-01-01", drivers: {} } };
    expect(setOwnPrice(stale, undefined, edit)!.prices).toMatchObject({ for: "aws.sqs", currency: "EUR" });
  });

  it("goes away whole, leaving the component's other inputs", () => {
    const own = setOwnPrice({ memoryMB: 512 }, undefined, edit)!;
    expect(setOwnPrice(own, undefined, { ...edit, price: undefined })).toEqual({ memoryMB: 512 });
    expect(withoutOwnPrices(setOwnPrice(undefined, undefined, edit))).toBeUndefined();
    expect(setInput({ memoryMB: 512 }, "memoryMB", undefined)).toBeUndefined();
  });
});

it("writes the day where the person is", () => {
  expect(today(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
});
