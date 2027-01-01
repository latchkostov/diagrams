import { afterEach, expect, it, vi } from "vitest";
import blackFriday from "../examples/black-friday-commerce.json";
import type { DiagramFile } from "../model/types";
import type { HelpMessage, HelpRequest, OutageMessage, OutageRequest } from "./outageWorker";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("plays an autoscaled diagram: the worker brings the scaling policies itself", async () => {
  // Modules of its own, as a worker has: the policies the test setup installed aren't among them.
  vi.resetModules();
  const bridge = await import("../sim/scalingBridge");
  expect(bridge.scalingReady()).toBe(false);
  const sent: (OutageMessage | HelpMessage)[] = [];
  const scope = {
    onmessage: null as ((e: { data: OutageRequest | HelpRequest }) => void) | null,
    postMessage: (m: OutageMessage | HelpMessage) => sent.push(m),
  };
  vi.stubGlobal("self", scope);
  await import("./outageWorker");
  const diagram = blackFriday as unknown as DiagramFile;
  expect(bridge.needsScaling({ ...diagram })).toBe(false);
  // One share of many: the run with nothing down, and one component's outage.
  scope.onmessage!({ data: { diagram, options: { part: 0, of: 60, wallMs: 60_000 } } });
  expect(sent.map((m) => m.kind)).not.toContain("error");
  expect(sent[0].kind).toBe("plan");
  expect(sent.some((m) => m.kind === "outcome")).toBe(true);
  expect(sent.at(-1)).toEqual({ kind: "end", end: "complete" });
  // The same worker plays What would help?. Out of time at once: what there is to try comes first.
  sent.length = 0;
  scope.onmessage!({ data: { diagram, help: { node: "checkout-api", wallMs: -1 } } });
  expect(sent.map((m) => m.kind)).toEqual(["choice", "end"]);
  expect(sent.at(-1)).toEqual({ kind: "end", end: "time" });
}, 30_000);
