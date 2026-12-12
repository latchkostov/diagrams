// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { state as i18n } from "../i18n";
import type { DiagramFile } from "../model/types";
import { refresh } from "./badgeSemantics";
import type { LiveState } from "./controller";
import * as format from "./format";
import * as health from "./healthWindow";

const idle = { status: "up", processed: 0, throughput: 0, dropped: 0, failed: 0, backlog: 0 };
const threads = { slots: 4, working: 2, waiting: 1, queued: 0, waitingOn: [] };
const create = (id: string) => {
  const badge = document.createElement("div");
  badge.dataset.testid = "node-badge-" + id;
  return badge;
};

it("only formats changed off-pane badges across fresh idle publications", () => {
  const nodes = Array.from({ length: 500 }, (_, i) => ({ id: String(i), stencil: "generic.service" }));
  const diagram = { nodes } as DiagramFile;
  const badges = nodes.map(({ id }) => create(id));
  const publish = (time: number, changed = 0) => {
    const values = nodes.map(({ id }, i) => [
      id,
      {
        id,
        role: ["source", "processor", "store", "sink", "gateway"][i % 5],
        ...idle,
        ...(i < changed ? { processed: time, throughput: time, threads } : {}),
      },
    ]);
    const state = { snapshot: { time, nodes: Object.fromEntries(values) } } as LiveState;
    refresh(badges, state, new Set(), diagram, new Set());
  };
  publish(0);
  const group = badges[0].lastElementChild!;
  const meter = group.firstElementChild!;
  const count = vi.spyOn(format, "formatCount");
  const rate = vi.spyOn(format, "formatRate");
  const label = vi.spyOn(group, "getAttribute");
  const value = vi.spyOn(meter, "getAttribute");
  const missing = vi.spyOn(meter, "hasAttribute");
  try {
    for (let i = 1; i <= 8; i++) publish(i);
    expect(count).toHaveBeenCalledTimes(0);
    expect(rate).toHaveBeenCalledTimes(0);
    expect(label).not.toHaveBeenCalled();
    expect(value).not.toHaveBeenCalled();
    expect(missing).not.toHaveBeenCalled();
    publish(9, 1);
    expect(count).toHaveBeenCalledTimes(1);
    expect(rate).toHaveBeenCalledTimes(1);
    expect(group.getAttribute("aria-label")).toBe("Processed: 9. Throughput: 9/s");
    expect(meter.getAttribute("aria-label")).toBe("3 of 4 threads busy");
    publish(10, 500);
    expect(count).toHaveBeenCalledTimes(501);
    expect(rate).toHaveBeenCalledTimes(501);
  } finally {
    vi.restoreAllMocks();
  }
});

it("matches a cold badge through interruptions to idle output and recent health", () => {
  const badge = create("api");
  const window = new health.HealthWindow();
  const diagram = { nodes: [{ id: "api", stencil: "generic.service" }] } as DiagramFile;
  let time = 0;
  const check = (patch: object = {}, dt = 1000) => {
    const node = { id: "api", role: "processor", ...idle, ...patch };
    time += dt;
    const snapshot = { time, nodes: { api: node }, edges: {} };
    window.observe(snapshot, 1);
    const cold = create("api");
    refresh([badge, cold], { snapshot } as unknown as LiveState, new Set(), diagram, new Set());
    expect(badge.innerHTML).toBe(cold.innerHTML);
  };
  check();
  for (const patch of [
    { processed: 1 },
    { throughput: 2 },
    { threads },
    { threads: { ...threads, slots: Infinity } },
    { status: "paused" },
    { status: "down" },
    { blocked: 1 },
    { shed: 1 },
    { queueLimit: 0 },
    { latency: { p95: 500 } },
    { failingOver: true },
    { replicas: 3, idleReplicas: 1 },
    { fleet: { ready: 1, desired: 2, starting: 1, draining: 0 } },
    { cacheDetails: { window: { hits: 1, misses: 4, requests: 5, fetches: 4 } } },
    { role: "queue" },
  ]) {
    check(patch);
    check();
  }
  check({ dropped: 3 });
  check({ dropped: 3 }, 11000);
  check({ dropped: 3, rejected: 2 });
  check({ dropped: 3, rejected: 2 }, 11000);
});

it("reuses the publication until the catalog, dirty labels or meter change", () => {
  const badge = create("api");
  const state = { snapshot: { nodes: { api: { ...idle, role: "processor" } } } } as unknown as LiveState;
  const diagram = { nodes: [{ id: "api", stencil: "generic.service" }] } as DiagramFile;
  const update = () => refresh([badge], state, new Set(), diagram, new Set([badge]));
  update();
  const group = badge.lastElementChild!;
  const catalog = i18n.c;
  const read = vi.spyOn(health, "currentHealth");
  try {
    update();
    expect(read).not.toHaveBeenCalled();
    i18n.c = new Proxy({}, { get: () => "Translated" });
    update();
    expect(group.getAttribute("aria-label")).toContain("Translated");
    i18n.c = catalog;
    const fault = document.createElement("span");
    fault.dataset.testid = "node-fault-api";
    fault.textContent = "Restoring";
    badge.append(fault);
    update();
    expect(group.getAttribute("aria-label")).toBe("Processed: 0. Throughput: 0/s. Restoring");
    fault.remove();
    update();
    const replacement = document.createElement("span");
    replacement.setAttribute("role", "meter");
    group.firstElementChild!.replaceWith(replacement);
    update();
    expect(replacement.hasAttribute("role")).toBe(false);
    replacement.remove();
    update();
    expect(group.firstElementChild?.getAttribute("data-testid")).toBe("thread-readout-api");
    expect(group.getAttribute("aria-label")).toBe("Processed: 0. Throughput: 0/s");
  } finally {
    i18n.c = catalog;
    read.mockRestore();
  }
});
