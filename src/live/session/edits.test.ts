import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The code that adds a consumer or a dead-letter queue downloads on the first press. What happens meanwhile, and after
// a download that failed.

const said = vi.hoisted(() => vi.fn(() => 1));
vi.mock("../../interop/ui/toast", async (original) => ({
  ...(await original<typeof import("../../interop/ui/toast")>()),
  notify: said,
}));
let fail = true;
let arrive: (() => void) | undefined;
vi.mock("../../lib/lazyLoad", async (original) => ({
  ...(await original<typeof import("../../lib/lazyLoad")>()),
  loadOnce: () => async () => {
    await new Promise<void>((resolve) => (arrive = resolve));
    if (fail) throw new Error("offline");
    return {};
  },
}));
const { withEdits, forgetEdits } = await import("./edits");
const { retryFailed } = await import("../../lib/lazyLoad");
const settle = async () => {
  arrive?.();
  await new Promise((resolve) => setTimeout(resolve));
};
beforeEach(() => {
  fail = true;
  said.mockClear();
});
afterEach(forgetEdits);

it("adds once however often it is pressed, and once more only when Retry is", async () => {
  const [first, last] = [vi.fn(), vi.fn()];
  withEdits(first);
  withEdits(last);
  await settle();
  expect(said).toHaveBeenCalledTimes(1);
  fail = false;
  retryFailed();
  await settle();
  expect(first).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledTimes(1);
});

it("offers no Retry once Live is left, before the download fails or after", async () => {
  const add = vi.fn();
  withEdits(add);
  forgetEdits();
  await settle();
  expect(said).not.toHaveBeenCalled();
  withEdits(add);
  await settle();
  expect(said).toHaveBeenCalledTimes(1);
  forgetEdits();
  fail = false;
  retryFailed();
  await settle();
  expect(add).not.toHaveBeenCalled();
});
