## A property test that can fail on a rounding

`src/sim/partialDots.test.ts`, "a partial dot of r requests at scale N runs exactly as a whole dot at scale r", compares
totals rounded to six decimals. A total that ends in a 5 there can round either way: 9.090026 against 9.090027, with fast-check seed 1459586289. It was seen once in a local run, and fails the same on master `095f4133`. Compare with a tolerance instead.
