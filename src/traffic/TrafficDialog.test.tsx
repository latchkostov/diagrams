// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import type { DiagramFile, Simulation } from "../model/types";
import { paletteHost, publish } from "../palette/host";
import { samples } from "./samples";
import { TrafficDialog } from "./TrafficDialog";

const diagram: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  nodes: [
    { id: "api", stencil: "service.node", label: "Shop API", x: 300, y: 0 },
    { id: "web", stencil: "client.browser", label: "Web shop", x: 0, y: 0 },
  ],
  edges: [{ id: "e", from: "web", to: "api", kind: "sync" }],
};
let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
const updateMeta = vi.fn();
const goLive = vi.fn();
const get = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const text = (id: string) => get(id)?.textContent ?? "";
const csv = (content: string, name = "traffic.csv") => new File([content], name, { type: "text/csv" });

async function show(props: Partial<ComponentProps<typeof TrafficDialog>>) {
  const onClose = vi.fn();
  await act(async () => root.render(<TrafficDialog onClose={onClose} {...props} />));
  return onClose;
}
/** A file is read in slices: wait for what comes after. */
const until = (id: string) =>
  vi.waitFor(async () => {
    await act(async () => new Promise((r) => setTimeout(r, 5)));
    expect(get(id)).not.toBeNull();
  });
const click = (id: string) => act(async () => get(id)!.click());
const pick = (id: string, value: string) =>
  act(async () => {
    const select = get<HTMLSelectElement>(id)!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const editor = { getDiagram: () => diagram, updateMeta } as unknown as EditorApi;
  publish("canvas", {
    editor,
    documentId: "shop",
    instanceId: "1",
    live: false,
    focusNode() {},
    addStencil: () => null,
  });
  publish("live", { toggle() {}, goLive });
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  paletteHost.reset();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("reads a hinted export, says why, and saves one simulation that plays", async () => {
  const onClose = await show({ file: csv(samples.cloudwatch()) });
  await until("traffic-chart");
  expect(text("traffic-sign")).toContain("RequestCount");
  expect(get<HTMLInputElement>("traffic-reading-count")!.checked).toBe(true);
  expect(get<HTMLSelectElement>("traffic-node")!.value).toBe("web");
  expect(text("traffic-means")).toContain("autoscaling");
  await click("traffic-apply");
  expect(updateMeta).toHaveBeenCalledTimes(1);
  const [sim] = (updateMeta.mock.calls[0][0] as { simulations: Simulation[] }).simulations;
  expect(sim.traffic[0]).toMatchObject({ node: "web", shape: { kind: "ramp" } });
  // Only the stages: neither the file's name nor its rows.
  expect(JSON.stringify(sim)).not.toMatch(/traffic\.csv|2024-05-30/);
  expect(goLive).toHaveBeenCalled();
  expect(paletteHost.get().pendingRun?.simulationId).toBe(sim.id);
  expect(onClose).toHaveBeenCalled();
});

it("never guesses what bare numbers count: Play waits for the answer", async () => {
  await show({ file: csv("time,shop\n2024-05-30 10:00:00,600\n2024-05-30 10:01:00,1200\n2024-05-30 10:02:00,600\n") });
  await until("traffic-readings");
  expect(get("traffic-chart")).toBeNull();
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(true);
  expect(text("traffic-sign")).toContain("60 times");
  // Every answer shows what it would mean, 60 times apart.
  expect(text("traffic-readings")).toContain("1,200/s");
  expect(text("traffic-readings")).toContain("20/s");
  await click("traffic-reading-rate-60");
  expect(get("traffic-chart")).not.toBeNull();
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(false);
});

it("asks again when another column becomes the traffic", async () => {
  await show({
    file: csv("time,req/s,shop\n2024-05-30 10:00:00,6,1\n2024-05-30 10:01:00,12,2\n2024-05-30 10:02:00,6,3\n"),
  });
  await until("traffic-chart");
  await pick("traffic-column", "2");
  await until("traffic-readings");
  expect(get("traffic-chart")).toBeNull();
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(true);
});

it.each([
  ["just a sentence", "oneColumn"],
  ["", "empty"],
  ["a,b\nx,y\nz,w\n", "times"],
])("explains why %j can't be used, and takes another file", async (content) => {
  await show({ file: csv(content) });
  await until("traffic-problem");
  expect(text("traffic-problem").length).toBeGreaterThan(10);
  expect(get("traffic-choose")).not.toBeNull();
});

it("has nothing to play when every number is zero", async () => {
  await show({ file: csv("time,req/s\n2024-05-30 10:00:00,0\n2024-05-30 10:01:00,0\n") });
  await until("traffic-problem");
  expect(text("traffic-problem")).toContain("zero");
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(true);
});

it("replaces only one traffic entry's shape for the simulation editor", async () => {
  const simulation: Simulation = {
    id: "mine",
    title: "Mine",
    traffic: [{ id: "a", node: "api", shape: { kind: "burst", atMs: 0, count: 5, spreadMs: 100 } }],
  };
  const onUse = vi.fn();
  await show({ file: csv(samples.grafana()), target: { simulation, index: 0, diagram, onUse } });
  await until("traffic-chart");
  expect(get("traffic-node")).toBeNull();
  await click("traffic-apply");
  expect(onUse.mock.calls[0][0]).toMatchObject({
    id: "mine",
    traffic: [{ id: "a", node: "api", shape: { kind: "ramp" } }],
  });
  expect(updateMeta).not.toHaveBeenCalled();
});

it("says what's missing without a diagram", async () => {
  paletteHost.reset();
  await show({ file: csv(samples.grafana()) });
  expect(get("traffic-no-diagram")).not.toBeNull();
});
