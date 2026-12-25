// @vitest-environment happy-dom
// The code that runs the checks comes with the first check. When it can't be downloaded, opening the Checks card tries
// again, and with the card open a toast offers Retry.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notify, toast } from "../../interop/ui/toast";
import { retryFailed } from "../../lib/lazyLoad";
import type { CheckResult } from "../../checks/types";
import type { DiagramFile } from "../../model/types";
import { checksPanel } from "./checksPanel";
import { createCheckScheduler } from "./scheduler";
import { CheckRuns } from "./useChecks";

const net = vi.hoisted(() => ({ fail: true }));
vi.mock("../../interop/ui/toast", () => ({ notify: vi.fn(() => 1), toast: { dismiss: vi.fn() } }));
const found: CheckResult = { findings: [], ignored: [], off: [], ran: ["capacity" as never] };
vi.mock("./runner", () => ({
  // Vitest keeps a module that failed to load, so the failure is in reading it: the same rejection for the caller.
  get runChecksOffThread() {
    if (net.fail) throw new Error("offline");
    return async () => found;
  },
}));

const diagram: DiagramFile = {
  format: "diagrams/v1",
  title: "t",
  nodes: [{ id: "a", stencil: "service.go", label: "A", x: 0, y: 0 }],
  edges: [],
};
function start() {
  const delivered: CheckResult[] = [];
  const statuses: string[] = [];
  const runs = new CheckRuns(
    (r) => delivered.push(r),
    undefined,
    (task) => createCheckScheduler(task, { idle: { request: (fn) => (queueMicrotask(fn), 0), cancel: () => {} } }),
  );
  runs.setRead(() => diagram);
  runs.setReport((status) => void statuses.push(status));
  runs.now();
  return { runs, delivered, statuses, settled: () => vi.waitFor(() => expect(runs.pending()).toBe(false)) };
}

beforeEach(() => {
  net.fail = true;
  vi.mocked(notify).mockClear();
  vi.mocked(toast.dismiss).mockClear();
  checksPanel.setAvailable(true);
});
afterEach(() => {
  checksPanel.close();
  checksPanel.setAvailable(false);
});

it("stays quiet in the background, and runs again when the Checks card opens", async () => {
  const { runs, delivered, statuses, settled } = start();
  await settled();
  expect(statuses).toEqual(["running", "failed"]);
  expect(notify).not.toHaveBeenCalled();
  net.fail = false;
  checksPanel.open();
  runs.retryFailed();
  await settled();
  expect(delivered).toEqual([found]);
  expect(notify).not.toHaveBeenCalled();
});

it("offers Retry while the Checks card is open", async () => {
  checksPanel.open();
  const { delivered, settled } = start();
  await settled();
  expect(delivered).toEqual([]);
  expect(notify).toHaveBeenCalledOnce();
  const { action } = vi.mocked(notify).mock.calls[0][1]!;
  expect(action!.testId).toBe("lazy-load-retry");
  net.fail = false;
  action!.run();
  await settled();
  expect(delivered).toEqual([found]);
});

it("takes Retry back when the checks stop, for good: a stopped one can't be started by it", async () => {
  checksPanel.open();
  const { runs, delivered, statuses, settled } = start();
  await settled();
  const { action } = vi.mocked(notify).mock.calls[0][1]!;
  runs.stop();
  expect(toast.dismiss).toHaveBeenCalledOnce();
  net.fail = false;
  action!.run();
  runs.retryFailed();
  expect(runs.pending()).toBe(false);
  expect(statuses).toEqual(["running", "failed", "cancelled"]);
  expect(delivered).toEqual([]);
});

it("a download that fails after the checks stopped offers nothing", async () => {
  checksPanel.open();
  const { runs, settled } = start();
  await Promise.resolve();
  runs.stop();
  await settled();
  expect(notify).not.toHaveBeenCalled();
  runs.retryFailed();
  expect(runs.pending()).toBe(false);
});

it("takes Retry back when the Checks card closes, and opening it again tries again", async () => {
  checksPanel.open();
  const { runs, delivered, settled } = start();
  await settled();
  runs.withdrawRetry();
  expect(toast.dismiss).toHaveBeenCalledOnce();
  net.fail = false;
  retryFailed();
  expect(runs.pending()).toBe(false);
  runs.retryFailed();
  await settled();
  expect(delivered).toEqual([found]);
});
