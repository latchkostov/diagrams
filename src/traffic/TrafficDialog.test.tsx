// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import type { DiagramFile, Simulation } from "../model/types";
import { paletteHost, publish } from "../palette/host";
import { samples } from "./samples";
import { TrafficDialog } from "./TrafficDialog";

const base: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  nodes: [
    { id: "api", stencil: "service.node", label: "Shop API", x: 300, y: 0 },
    { id: "web", stencil: "client.browser", label: "Web shop", x: 0, y: 0 },
  ],
  edges: [{ id: "e", from: "web", to: "api", kind: "sync" }],
};
let diagram = base;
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
  diagram = base;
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
  expect(text("traffic-reading-note")).toContain("Sum");
  expect(text("traffic-summary")).toContain("312/s");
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
  expect(text("traffic-reading-note")).toContain("60 times");
  expect(text("traffic-reading-note")).toContain("“1200”");
  expect(text("traffic-summary")).toBe("");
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
  ["just a sentence", "This file has only one column."],
  ["", "This file is empty."],
  ["a,b\nx,y\nz,w\n", "No column in this file holds numbers beside a time."],
  ["a,b\nx,5\nz,-6\n", "No column in this file holds times."],
  ["Label,2026-01-12 10:00,2026-01-12 10:05,2026-01-12 10:10\nshop,1,2,3\n", "It needs a row for each time"],
])("explains why %j can't be used, and takes another file", async (content, why) => {
  await show({ file: csv(content) });
  await until("traffic-problem");
  expect(text("traffic-problem")).toContain(why);
  expect(get("traffic-choose")).not.toBeNull();
});

const MINUTES = ["10:00", "10:01", "10:02", "10:03"];
const rows = (head: string, date: (minute: string, i: number) => string, values: (number | string)[]) =>
  csv([head, ...values.map((v, i) => `${date(MINUTES[i % 4], i)},${v}`)].join("\n"));

it("asks which date 01/06/2026 is when the curve depends on it, in the file's own words", async () => {
  await show({ file: rows("time,req/s", (_, i) => `0${i + 1}/06/2026`, [10, 20, 10]) });
  await until("traffic-dates");
  expect(text("traffic-date-note")).toBe("01/06/2026 may be January 6 or June 1.");
  expect(get("traffic-readings")).toBeNull();
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(true);
  await click("traffic-date-dmy");
  await until("traffic-chart");
  expect(text("traffic-reading-rate-1") + text("traffic-readings")).toContain("20/s");
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(false);
});

it("one day that can be two is said beside a chosen answer, and nothing waits", async () => {
  await show({ file: rows("time,req/s", (m) => `12/01/2026 ${m}`, [10, 20, 10]) });
  await until("traffic-chart");
  expect(text("traffic-date-note")).toBe("12/01/2026 may be December 1 or January 12.");
  expect(get("traffic-dates")).toBeNull();
  await pick("traffic-time-format", "dmy");
  await until("traffic-chart");
});

it("offers no choice of dates that can only be read one way", async () => {
  await show({ file: rows("time,req/s", (m) => `12/31/2026 ${m}`, [10, 20, 10]) });
  await until("traffic-chart");
  expect(get("traffic-time-format")).toBeNull();
  expect(get("traffic-date-note")).toBeNull();
});

it("asks what plain numbers count, and what a comma means, before it shows a rate", async () => {
  await show({ file: csv('t,req/s\n0,"1,234"\n5,"2,500"\n10,"1,234"') });
  await until("traffic-units");
  expect(text("traffic-units")).toContain("5 minutes");
  expect(text("traffic-units")).toContain("5 milliseconds");
  await click("traffic-unit-minutes");
  expect(get("traffic-readings")).toBeNull();
  expect(text("traffic-decimals")).toContain("“1,234” means");
  await click("traffic-decimal-comma");
  await until("traffic-chart");
  expect(text("traffic-readings")).toContain("2.5/s");
  await click("traffic-decimal-dot");
  await until("traffic-chart");
  expect(text("traffic-readings")).toContain("2,500/s");
});

it("offers each row as one request for a log, and never its status codes", async () => {
  const log = Array.from(
    { length: 40 },
    (_, i) => `2026-01-12T10:0${i % 10}:${10 + ((i * 7) % 50)}Z,GET,${i % 5 ? 200 : 404}`,
  );
  await show({ file: csv(["time,method,status", ...log].join("\n")) });
  await until("traffic-readings");
  expect(get<HTMLSelectElement>("traffic-column")!.value).toBe("none");
  expect(get("traffic-reading-rate-1")).toBeNull();
  expect(text("traffic-readings")).toContain("What is one request?");
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(true);
  await click("traffic-reading-rows");
  expect(get("traffic-chart")).not.toBeNull();
  // The column is still there for someone who wants it: then its numbers are asked about.
  await pick("traffic-column", "2");
  await until("traffic-reading-rate-1");
  expect(get("traffic-chart")).toBeNull();
});

it.each(["note", "nobody"])("starts at a source when the file was dropped on %s", async (node) => {
  diagram = { ...base, annotations: [{ id: "note", kind: "note", text: "Hi", x: 0, y: 0 }] } as DiagramFile;
  await show({ file: csv(samples.cloudwatch()), node });
  await until("traffic-chart");
  await click("traffic-apply");
  const [sim] = (updateMeta.mock.calls[0][0] as { simulations: Simulation[] }).simulations;
  expect(sim).toMatchObject({ title: "Traffic at Web shop", traffic: [{ node: "web" }] });
});

it("the note at the peak says what is played, not what the file had", async () => {
  // One second of 5,000/s in a quiet day: two minutes of stages can't reach it.
  const day = Array.from({ length: 1440 }, (_, i) => `${1768176000 + i * 60},${i === 700 ? 5000 : 1}`);
  await show({ file: csv(["ts,req/s", ...day].join("\n")) });
  await until("traffic-chart");
  await pick("traffic-play-in", "all-60");
  const reached = /the stages reach ([\d.,]+\/s)/.exec(text("traffic-fit"))?.[1];
  expect(reached).toBeDefined();
  await click("traffic-apply");
  const [sim] = (updateMeta.mock.calls[0][0] as { simulations: Simulation[] }).simulations;
  const note = JSON.stringify(sim.timeline!.at(-1));
  expect(note).toContain(reached);
  expect(note).not.toContain("5,000/s");
});

it("says before Play that a rate is more than a simulation can have", async () => {
  await show({ file: rows("time,req/s", (m) => `2026-01-12 ${m}`, ["25000000", "20000000", "25000000"]) });
  await until("traffic-too-fast");
  expect(text("traffic-too-fast")).toContain("10,000,000/s");
  expect(get<HTMLButtonElement>("traffic-apply")!.disabled).toBe(true);
});

it("takes a series of totals as it is, not added to the others", async () => {
  const at = (m: string) => `2026-01-12 ${m}`;
  const long = MINUTES.flatMap((m) => [`${at(m)},eu,10`, `${at(m)},us,5`, `${at(m)},Total,15`]);
  await show({ file: csv(["time,region,req/s", ...long].join("\n")) });
  await until("traffic-chart");
  expect(get<HTMLSelectElement>("traffic-series")!.value).toBe("2");
  expect(text("traffic-readings")).toContain("15/s");
  await pick("traffic-series", "all");
  expect(text("traffic-readings")).toContain("30/s");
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
