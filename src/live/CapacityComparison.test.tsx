// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { CapacityPanel } from "./CapacityPanel";
import { LiveController } from "./controller";
import { trafficHeadroom } from "./trafficHeadroom";
import { capacityView } from "./capacityView";
import type { CapacityView, NodeHeat } from "./capacityModel";
import type { DiagramFile } from "../model/types";
import kafka from "../examples/kafka-order-pipeline.json";

const diagram = kafka as DiagramFile;
const simulation = diagram.simulations!.find((s) => s.id === "black-friday")!;
const view = capacityView(diagram, simulation);
const orders = view.nodes.orders;

it("keeps the pinned estimate through missing or unreliable readings and distinguishes real zero demand", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const controller = new LiveController(diagram);
  const draw = (plan: CapacityView) =>
    flushSync(() =>
      root.render(
        <CapacityPanel
          view={plan}
          workload={[diagram, simulation]}
          diagram={diagram}
          controller={controller}
          inputs={controller.getState().inputs}
          base={simulation}
          running={simulation}
          scale={1}
          onClose={() => {}}
        />,
      ),
    );
  const get = (id: string) => host.querySelector<HTMLElement>(`[data-testid="capacity-${id}"]`);
  const plan = (patch: Partial<NodeHeat>) => {
    const top = { ...orders, ...patch };
    return { ...view, top, busiest: undefined, nodes: { orders: top } };
  };
  const unavailable = [
    { ...view, converged: false },
    { ...view, top: undefined, busiest: undefined, nodes: {} },
    plan({ status: "down" }),
    plan({ status: "paused" }),
    plan({ noReader: true }),
    plan({ modeled: false }),
    plan({ capacity: Infinity }),
    plan({ capacity: 0, utilization: 0 }),
    plan({ utilization: Infinity }),
  ];
  const idle = plan({ offered: 0, utilization: 0 });
  try {
    for (const next of [...unavailable, idle]) {
      draw(next);
      expect(get("pin")?.getAttribute("aria-disabled")).toBe("true");
    }
    draw(view);
    flushSync(() => get("pin")!.click());
    for (const next of unavailable) {
      draw(next);
      expect(get("before")?.textContent).toBe("78%");
      expect(get("now")?.textContent).toBe("Unavailable");
    }
    draw(plan({ label: "Renamed", status: "paused" }));
    expect(get("comparison")?.textContent).toContain("Renamed");
    draw(idle);
    expect(get("now")?.textContent).toBe("0%");
    draw({
      ...view,
      top: { ...view.nodes.inventory, label: orders.label },
      nodes: { orders: { ...orders, utilization: 0.45 } },
    });
    expect(get("now")?.textContent).toBe("45%");
    draw(unavailable[0]);
    get("clear")!.focus();
    flushSync(() => get("clear")!.click());
    expect(document.activeElement).toBe(get("pin"));
    draw(view);
    expect(get("comparison")).toBeNull();
  } finally {
    root.unmount();
    controller.dispose();
    host.remove();
  }
});

it("finds the busiest usable estimate when an outage or an unread broker leads the callout", () => {
  const outage = capacityView(diagram, simulation, { payments: "down" });
  expect(outage.top?.status).toBe("down");
  expect(outage.busiest?.id).toBe("orders");
  const unread = capacityView(
    { ...diagram, edges: diagram.edges.filter((e) => e.from !== "order-events") },
    simulation,
  );
  expect(unread.top?.noReader).toBe(true);
  expect(unread.busiest?.id).toBe("orders");
});

it("fits each Black Friday probe into the interactive budget and agrees with full heat maps", () => {
  const samples = [...trafficHeadroom(diagram, simulation)];
  expect(samples.map((s) => s.traffic)).toEqual([1, 1.25, 1.5]);
  expect(samples.at(-1)).toMatchObject({
    kind: "exceeded",
    limits: expect.arrayContaining([expect.objectContaining({ nodeId: "orders" })]),
  });
  for (const sample of samples) {
    const full = capacityView(diagram, {
      ...simulation,
      multipliers: { ...simulation.multipliers, traffic: sample.traffic },
    });
    expect(full.converged).toBe(true);
    expect(full.nodes.orders.utilization > 1).toBe(sample.kind === "exceeded");
  }
});
