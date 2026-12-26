import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FollowRequest } from "./followCalls";
import { followSlowCalls } from "./followCallsClient";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const request = { untilMs: 1, budgets: [] } as unknown as FollowRequest;
function start(create?: () => Worker) {
  const worker = { postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
  const done = vi.fn();
  return { worker, done, stop: followSlowCalls(request, done, create ?? (() => worker), 1000) };
}

it("hands the reports over once and ends the worker", () => {
  const { worker, done } = start();
  expect(worker.postMessage).toHaveBeenCalledWith(request);
  worker.onmessage!({ data: [undefined] } as MessageEvent);
  expect(done.mock.calls).toEqual([[[undefined]]]);
  expect(worker.terminate).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(2000);
  expect(done).toHaveBeenCalledOnce();
});

it("gives up on a worker that fails, takes too long or can't start", async () => {
  const failed = start();
  failed.worker.onerror!({ preventDefault: vi.fn() } as unknown as ErrorEvent);
  const slow = start();
  vi.advanceTimersByTime(1000);
  const none = start(() => {
    throw new Error("no workers");
  });
  await Promise.resolve();
  for (const { done } of [failed, slow, none]) expect(done.mock.calls).toEqual([[undefined]]);
  expect(slow.worker.terminate).toHaveBeenCalled();
});

it("says nothing after it was stopped", () => {
  const { worker, done, stop } = start();
  stop();
  worker.onmessage!({ data: [] } as unknown as MessageEvent);
  vi.advanceTimersByTime(2000);
  expect(worker.terminate).toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});
