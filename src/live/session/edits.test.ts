import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "../../i18n";
import type { EditHost } from "./edits";

// What Live changes in the diagram downloads on the first press. What happens meanwhile, and after a download that
// failed. (What drops an edit is in ./askedEdits.test.tsx.)

const said = vi.hoisted(() => vi.fn((_text: string) => 1));
vi.mock("../../interop/ui/toast", async (original) => ({
  ...(await original<typeof import("../../interop/ui/toast")>()),
  notify: said,
}));
let fail = true;
let arrive: (() => void)[] = [];
vi.mock("../../lib/lazyLoad", async (original) => ({
  ...(await original<typeof import("../../lib/lazyLoad")>()),
  loadOnce: () => async () => {
    await new Promise<void>((resolve) => arrive.push(resolve));
    if (fail) throw new Error("offline");
    return {};
  },
}));
const { editsFor, editsWaiting, forgetEdits } = await import("./edits");
const { retryFailed } = await import("../../lib/lazyLoad");
const ask = editsFor({
  document: "ours",
  controller: { getState: () => ({ simulation: null }) },
  getDiagram: () => ({ nodes: [] }),
  view: () => null,
  locked: () => false,
} as unknown as EditHost);
const press = (id: string, edit: () => void) => ask({ id, components: [] }, edit);
const settle = async () => {
  for (const next of arrive.splice(0)) next();
  await new Promise((resolve) => setTimeout(resolve));
};
beforeEach(() => {
  fail = true;
  arrive = [];
});
afterEach(() => {
  forgetEdits();
  said.mockClear();
});

it("makes an edit once however often it is pressed, and once more only when Retry is", async () => {
  const [first, last] = [vi.fn(), vi.fn()];
  press("consumer:orders", first);
  press("consumer:orders", last);
  await settle();
  expect(said).toHaveBeenCalledTimes(1);
  fail = false;
  retryFailed();
  expect(editsWaiting()).toBe(true);
  await settle();
  expect(editsWaiting()).toBe(false);
  expect(first).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledTimes(1);
});

it("makes every different edit asked for meanwhile, in their order, from one Retry too", async () => {
  const made: string[] = [];
  const both = () => {
    press("consumer:orders", () => made.push("orders"));
    press("consumer:payments", () => made.push("payments"));
  };
  both();
  await settle();
  expect(made).toEqual([]);
  fail = false;
  retryFailed();
  await settle();
  expect(made).toEqual(["orders", "payments"]);
  both();
  await settle();
  expect(made).toEqual(["orders", "payments", "orders", "payments"]);
});

it("offers no Retry once Live is left, before the download fails or after", async () => {
  const add = vi.fn();
  press("consumer:orders", add);
  forgetEdits();
  // What still waited is dropped, and the person is told.
  expect(said.mock.calls.map(([text]) => text)).toEqual([t("liveSession.askedChanged")]);
  await settle();
  expect(said).toHaveBeenCalledTimes(1);
  press("consumer:orders", add);
  await settle();
  expect(said).toHaveBeenCalledTimes(2);
  forgetEdits();
  expect(said).toHaveBeenCalledTimes(2);
  fail = false;
  retryFailed();
  await settle();
  expect(add).not.toHaveBeenCalled();
});
