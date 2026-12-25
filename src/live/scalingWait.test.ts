import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installScalingRuntime, requireScalingRuntime } from "../sim/scalingBridge";
import { loadFailed, loadRecovered } from "../lib/lazyLoad";
import { whenScaling } from "./scalingWait";

const asked = vi.hoisted((): { resolve(): void; reject(error: Error): void }[] => []);
vi.mock("../sim/scalingBridge", async (original) => ({
  ...(await original<typeof import("../sim/scalingBridge")>()),
  loadScaling: () => new Promise<void>((resolve, reject) => asked.push({ resolve, reject })),
}));
vi.mock("../lib/lazyLoad", () => ({ loadFailed: vi.fn(), loadRecovered: vi.fn() }));

const policies = requireScalingRuntime();
const settled = () => new Promise((resolve) => setTimeout(resolve));
const retry = () => vi.mocked(loadFailed).mock.lastCall![0];
beforeEach(() => {
  asked.length = 0;
  vi.clearAllMocks();
  installScalingRuntime(undefined);
});
afterEach(async () => {
  asked.at(-1)?.resolve();
  await settled();
  installScalingRuntime(policies);
});

it("everyone waits for one attempt, and a failure says so once", async () => {
  const went: string[] = [];
  whenScaling(() => went.push("a"));
  whenScaling(() => went.push("b"));
  expect(asked).toHaveLength(1);
  asked[0].reject(new Error("offline"));
  await settled();
  expect(loadFailed).toHaveBeenCalledTimes(1);
  retry()();
  expect(asked).toHaveLength(2);
  // Joining while it's tried again starts nothing more.
  whenScaling(() => went.push("c"));
  expect(asked).toHaveLength(2);
  asked[1].resolve();
  await settled();
  expect(went).toEqual(["a", "b", "c"]);
  expect(loadFailed).toHaveBeenCalledTimes(1);
});

it("the notice goes when nobody waits any more, and a failure nobody waits for says nothing", async () => {
  const a = whenScaling(() => {});
  const b = whenScaling(() => {});
  asked[0].reject(new Error("offline"));
  await settled();
  vi.mocked(loadRecovered).mockClear();
  a();
  expect(loadRecovered).not.toHaveBeenCalled();
  b();
  expect(loadRecovered).toHaveBeenCalledWith(retry());
  whenScaling(() => {})();
  asked[1].reject(new Error("offline"));
  await settled();
  expect(loadFailed).toHaveBeenCalledTimes(1);
});

it("someone new after a failure starts it again, and the old notice goes meanwhile", async () => {
  whenScaling(() => {});
  asked[0].reject(new Error("offline"));
  await settled();
  vi.mocked(loadRecovered).mockClear();
  whenScaling(() => {});
  expect(loadRecovered).toHaveBeenCalledWith(retry());
  expect(asked).toHaveLength(2);
});

it("once they're here, it's now", () => {
  installScalingRuntime(policies);
  const go = vi.fn();
  whenScaling(go);
  expect(go).toHaveBeenCalledOnce();
  expect(asked).toHaveLength(0);
});

it("someone who leaves while the others go doesn't go", async () => {
  const went: string[] = [];
  const ways: (() => void)[] = [];
  whenScaling(() => {
    went.push("a");
    ways[0]();
  });
  ways.push(whenScaling(() => went.push("b")));
  whenScaling(() => went.push("c"));
  asked[0].resolve();
  await settled();
  expect(went).toEqual(["a", "c"]);
});
