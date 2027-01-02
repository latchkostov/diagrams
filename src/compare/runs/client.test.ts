import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import { runVersions, type RunsEvents } from "./client";

class FakeWorker {
  onmessage?: (e: { data: unknown }) => void;
  onerror?: (e: { preventDefault(): void }) => void;
  sent: unknown[] = [];
  ended = false;
  postMessage(data: unknown) {
    this.sent.push(data);
  }
  terminate() {
    this.ended = true;
  }
}
const simulation = { id: "s", title: "S", traffic: [] };
function start(wallMs?: number) {
  const worker = new FakeWorker();
  const on = { playing: vi.fn(), end: vi.fn() } satisfies RunsEvents;
  const stop = runVersions({ older: shopBefore, newer: shopAfter }, simulation, on, {
    wallMs,
    create: () => worker as unknown as Worker,
  });
  return { worker, on, stop };
}

describe("playing two versions in the worker", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("passes on how far it is and how it ended, then ends the worker", () => {
    const { worker, on } = start();
    expect(worker.sent).toHaveLength(1);
    worker.onmessage!({ data: { kind: "playing", done: 1, total: 4 } });
    expect(on.playing).toHaveBeenCalledWith(1, 4);
    worker.onmessage!({ data: { kind: "end", end: { end: "time" } } });
    expect(on.end).toHaveBeenCalledExactlyOnceWith({ end: "time" });
    expect(worker.ended).toBe(true);
  });

  it("says nothing more once it's stopped", () => {
    const { worker, on, stop } = start();
    stop();
    expect(worker.ended).toBe(true);
    worker.onmessage!({ data: { kind: "end", end: { end: "time" } } });
    vi.runAllTimers();
    expect(on.end).not.toHaveBeenCalled();
  });

  it("ends a worker that never answers", () => {
    const { worker, on } = start(1000);
    vi.runAllTimers();
    expect(on.end).toHaveBeenCalledExactlyOnceWith({ end: "time" });
    expect(worker.ended).toBe(true);
  });

  it("tells a worker that can't start from one that broke", () => {
    const e = { preventDefault() {} };
    const never = start();
    never.worker.onerror!(e);
    expect(never.on.end).toHaveBeenCalledWith({ end: "unsupported" });
    const broke = start();
    broke.worker.onmessage!({ data: { kind: "playing", done: 0, total: 4 } });
    broke.worker.onerror!(e);
    expect(broke.on.end).toHaveBeenCalledWith({ end: "failed" });
  });
});
