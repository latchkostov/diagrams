import { expect, it, vi } from "vitest";
import { loadTestShop as shop } from "../lab/loadTestFixture";
import { playPlanned } from "./playClient";

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { preventDefault(): void }) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
}
const start = () => {
  const worker = new FakeWorker();
  const stop = new AbortController();
  const done = playPlanned(shop, shop.simulations![0], stop.signal, () => worker as unknown as Worker);
  return { worker, stop, done };
};

it("resolves with what was played and ends the worker", async () => {
  const { worker, done } = start();
  const played = { timed: true, sources: {}, queued: [], calls: {}, expectations: {} };
  worker.onmessage!({ data: { played } });
  await expect(done).resolves.toBe(played);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("rejects when the worker fails, or can't start", async () => {
  const one = start();
  one.worker.onmessage!({ data: { failed: true } });
  await expect(one.done).rejects.toThrow();
  const two = start();
  two.worker.onerror!({ preventDefault: () => {} });
  await expect(two.done).rejects.toThrow();
  await expect(
    playPlanned(shop, shop.simulations![0], new AbortController().signal, () => {
      throw new Error("no workers");
    }),
  ).rejects.toThrow();
});

it("is stopped at once", () => {
  const { worker, stop } = start();
  stop.abort();
  expect(worker.terminate).toHaveBeenCalledOnce();
});
