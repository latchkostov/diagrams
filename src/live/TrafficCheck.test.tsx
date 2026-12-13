// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import * as planner from "../sim/capacityPlanning";
import { emptyInputs, freePlaySimulation, TRAFFIC_STOPS } from "./capacityModel";
import { TrafficCheck, type Workload } from "./TrafficCheck";

it("does no speculative work, cancels between probes and retires a result on a new plan", () => {
  const d: DiagramFile = {
    format: "diagrams/v2",
    title: "Traffic",
    nodes: [
      { id: "in", stencil: "client.browser", label: "In", x: 0, y: 0, props: { ratePerSec: 90 } },
      {
        id: "api",
        stencil: "service.go",
        label: "API",
        x: 1,
        y: 0,
        props: { replicas: 1, latencyMs: 10, concurrency: 1 },
      },
    ],
    edges: [{ id: "call", from: "in", to: "api" }],
  };
  const sim = freePlaySimulation(d, emptyInputs());
  const initial: Workload = [d, sim];
  const changed: Workload = [d, sim, { api: "paused" }];
  const original = planner.analyzePlanningCapacity;
  const analyze = vi.spyOn(planner, "analyzePlanningCapacity");
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (workload: Workload) => flushSync(() => root.render(<TrafficCheck workload={workload} />));
  const press = () =>
    flushSync(() => host.querySelector<HTMLButtonElement>('[data-testid="capacity-check-traffic"]')!.click());
  const frame = () => flushSync(() => vi.advanceTimersToNextFrame());
  vi.useFakeTimers();
  try {
    draw(initial);
    frame();
    expect(analyze).not.toHaveBeenCalled();
    press();
    // Simulate a probe consuming more than half a frame, then cancel during
    // the catch-up frame. The second scheduled callback must retire too.
    const now = vi.spyOn(performance, "now").mockReturnValue(10);
    analyze.mockImplementationOnce((...args) => {
      now.mockReturnValue(20);
      return original(...args);
    });
    try {
      frame();
      expect(analyze).toHaveBeenCalledTimes(1);
      frame();
      expect(analyze).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
    press();
    frame();
    expect(analyze).toHaveBeenCalledTimes(1);
    press();
    frame();
    draw(changed);
    frame();
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("Check traffic limits");
    draw(initial);
    press();
    frame();
    draw(initial);
    frame();
    expect(host.textContent).toContain("First tested overload at 1.25×");
    draw(changed);
    expect(host.textContent).toBe("Check traffic limits");
    press();
    const settings = TRAFFIC_STOPS.filter((t) => t >= 1);
    settings.forEach(frame);
    expect(host.textContent).toContain("API · Down or paused");
    draw(initial);
    press();
    root.unmount();
    frame();
    expect(analyze).toHaveBeenCalledTimes(4 + settings.length);
  } finally {
    if (host.firstChild) root.unmount();
    analyze.mockRestore();
    vi.useRealTimers();
  }
});
