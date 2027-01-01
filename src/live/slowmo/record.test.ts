import { afterEach, expect, it } from "vitest";
import { world, type Props } from "../../test/hotKeyWorld";
import { LiveController } from "../controller";
import { recordSlice, waitingAt } from "./record";
import { screenScript } from "./browser";

let controller: LiveController | undefined;
afterEach(() => controller?.dispose());

/** What slow motion says at the end of a message that still waits in the topic when the recording stops. */
function ending(topic: Props) {
  // One reader that takes a message every ten seconds: whatever comes next waits longer than is recorded.
  const d = world(topic, [{ props: { replicas: 1, latencyMs: 10_000, concurrency: 1 } }], 20);
  controller = new LiveController(d);
  controller.setTraffic(true);
  for (let i = 0; i < 200; i++) controller.step(50);
  controller.traceNext("source");
  const sandbox = controller.lookAhead();
  const from = sandbox.time();
  while (!recordSlice(sandbox, from));
  const trace = sandbox.tracer.current()!;
  const waiting = waitingAt(sandbox, trace);
  const lag = sandbox.lag("topic");
  sandbox.restore();
  const { summary } = screenScript({ trace, diagram: d, reduced: false, waiting, root: null, zoom: 1 });
  return { summary, lag };
}

it("a message still waiting at the end is in a partition of its own line, where the topic has a hot key", () => {
  const { summary, lag } = ending({ partitions: 6, hotKeyShare: 0.4 });
  const [, partition, count] = /^Still waiting at Orders, in partition (\d) · ([\d,]+) waiting there$/.exec(summary)!;
  expect(Number(partition)).toBeLessThanOrEqual(6);
  expect(Number(count)).toBeGreaterThan(0);
  expect(Number(count)).toBeLessThan(lag!);
});

it("and behind the whole lag where it has none", () => {
  const { summary, lag } = ending({ partitions: 6 });
  expect(summary).toBe(`Still waiting at Orders · lag ${lag}`);
});
