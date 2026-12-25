import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installCacheRuntime, requireCacheRuntime } from "../sim/cache/cacheBridge";
import { installScalingRuntime, requireScalingRuntime } from "../sim/scalingBridge";
import { loadFailed, loadRecovered } from "../lib/lazyLoad";
import { whenRuntimes } from "./runtimeWait";

const asked = vi.hoisted((): { resolve(): void; reject(error: Error): void }[] => []);
vi.mock("./runtimeLoad", () => ({
  loadRuntimes: () => new Promise<void>((resolve, reject) => asked.push({ resolve, reject })),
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
  whenRuntimes(() => went.push("a"));
  whenRuntimes(() => went.push("b"));
  expect(asked).toHaveLength(1);
  asked[0].reject(new Error("offline"));
  await settled();
  expect(loadFailed).toHaveBeenCalledTimes(1);
  retry()();
  expect(asked).toHaveLength(2);
  // Joining while it's tried again starts nothing more.
  whenRuntimes(() => went.push("c"));
  expect(asked).toHaveLength(2);
  asked[1].resolve();
  await settled();
  expect(went).toEqual(["a", "b", "c"]);
  expect(loadFailed).toHaveBeenCalledTimes(1);
});

it("the notice goes when nobody waits any more, and a failure nobody waits for says nothing", async () => {
  const a = whenRuntimes(() => {});
  const b = whenRuntimes(() => {});
  asked[0].reject(new Error("offline"));
  await settled();
  vi.mocked(loadRecovered).mockClear();
  a();
  expect(loadRecovered).not.toHaveBeenCalled();
  b();
  expect(loadRecovered).toHaveBeenCalledWith(retry());
  whenRuntimes(() => {})();
  asked[1].reject(new Error("offline"));
  await settled();
  expect(loadFailed).toHaveBeenCalledTimes(1);
});

it("someone new after a failure starts it again, and the old notice goes meanwhile", async () => {
  whenRuntimes(() => {});
  asked[0].reject(new Error("offline"));
  await settled();
  vi.mocked(loadRecovered).mockClear();
  whenRuntimes(() => {});
  expect(loadRecovered).toHaveBeenCalledWith(retry());
  expect(asked).toHaveLength(2);
});

it("once both are here, it's now", () => {
  const caches = requireCacheRuntime();
  installScalingRuntime(policies);
  const go = vi.fn();
  whenRuntimes(go);
  expect(go).toHaveBeenCalledOnce();
  expect(asked).toHaveLength(0);
  installCacheRuntime(undefined);
  try {
    whenRuntimes(go);
    expect(go).toHaveBeenCalledOnce();
    expect(asked).toHaveLength(1);
  } finally {
    installCacheRuntime(caches);
  }
});

it("someone who leaves while the others go doesn't go", async () => {
  const went: string[] = [];
  const ways: (() => void)[] = [];
  whenRuntimes(() => {
    went.push("a");
    ways[0]();
  });
  ways.push(whenRuntimes(() => went.push("b")));
  whenRuntimes(() => went.push("c"));
  asked[0].resolve();
  await settled();
  expect(went).toEqual(["a", "c"]);
});
