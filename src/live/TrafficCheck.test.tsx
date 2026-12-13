// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import * as headroom from "./trafficHeadroom";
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

it("projects only higher tested settings and never reruns the planner for growth", () => {
  const d: DiagramFile = { format: "diagrams/v2", title: "Growth", nodes: [], edges: [] };
  const sim = freePlaySimulation(d, emptyInputs());
  const host = document.createElement("div");
  const root = createRoot(host);
  const probe = vi.spyOn(planner, "analyzePlanningCapacity");
  const growth = () => host.querySelector('[data-testid="capacity-growth-result"]');
  const draw = (start: number, kind: "exceeded" | "not-exceeded" | "unavailable", traffic: number) => {
    const workload: Workload = [d, { ...sim, multipliers: { traffic: start } }];
    vi.mocked(headroom.trafficHeadroom).mockImplementationOnce(function* () {
      yield { kind, traffic, limits: [], caveats: [] };
    });
    flushSync(() => root.render(<TrafficCheck workload={workload} />));
    flushSync(() => host.querySelector<HTMLButtonElement>("button")!.click());
    flushSync(() => vi.advanceTimersToNextFrame());
  };
  vi.useFakeTimers();
  const scan = vi.spyOn(headroom, "trafficHeadroom");
  try {
    draw(0, "exceeded", 1.5);
    expect(growth()).toBeNull();
    draw(1, "exceeded", 1);
    expect(growth()).toBeNull();
    draw(1, "unavailable", 3);
    expect(growth()).toBeNull();
    draw(1, "not-exceeded", 10);
    expect(growth()?.textContent).toContain("25 months");
    draw(1 / 1.21, "exceeded", 1);
    expect(growth()?.textContent).toContain("2 months");
    const input = host.querySelector("input")!;
    const change = (value: string) =>
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    change("");
    expect(growth()?.textContent).toContain("Enter at least");
    change("0.5");
    expect(growth()?.textContent).toContain("39 months");
    expect(scan).toHaveBeenCalledTimes(5);
    flushSync(() => host.querySelector("details")!.dispatchEvent(new Event("toggle")));
    draw(1, "unavailable", 3);
    expect(growth()?.textContent).toContain("can’t be projected");
    const check = () => flushSync(() => host.querySelector("button")!.click());
    check();
    expect(growth()?.textContent).toContain("Check traffic limits again");
    check();
    expect(growth()?.textContent).toContain("Checking traffic limits");
    expect(probe).not.toHaveBeenCalled();
  } finally {
    root.unmount();
    scan.mockRestore();
    probe.mockRestore();
    vi.useRealTimers();
  }
});
