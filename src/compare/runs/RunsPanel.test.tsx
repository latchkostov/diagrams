// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { surfaceCatalogs } from "../../i18n/surfaces";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import { compareRunsStates } from "../../lab/compareRunsFixture";
import { compareVersions } from "../compare";
import type { RunsEvents } from "./client";
import type { Versions } from "./plan";
import { RunsPanel } from "./RunsPanel";

const copied = vi.hoisted(() => vi.fn(async (_text: string) => true));
vi.mock("../../interop/ui/copyText", () => ({ copyText: copied }));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let runs: { versions: Versions; id: string; on: RunsEvents; stop: ReturnType<typeof vi.fn> }[];
const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="compare-runs${id}"]`);
const click = (id: string) => act(async () => find(id)!.click());
const names = { older: "Before", newer: "After" };
const play = (versions: Versions, simulation: { id: string }, on: RunsEvents) => {
  const stop = vi.fn();
  runs.push({ versions, id: simulation.id, on, stop });
  return stop;
};
const show = (comparison: ReturnType<typeof compareVersions>) =>
  act(async () => root.render(<RunsPanel comparison={comparison} names={names} play={play} />));
const finish = (run = runs.at(-1)!) => {
  const { state } = compareRunsStates.better;
  return act(async () => run.on.end((state as Extract<typeof state, { status: "ended" }>).end));
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await surfaceCatalogs(["compareRuns", "simulation", "compare"]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  runs = [];
  copied.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("plays Free play at once, and shows and copies what came of it", async () => {
  await show(compareVersions(shopBefore, shopAfter));
  expect(runs.map((r) => r.id)).toEqual(["compare-free-play"]);
  await act(async () => runs[0].on.playing(2, 4));
  expect(find("-status")!.textContent).toContain("run 3 of 4");
  expect(find("-table")).toBeNull();
  await finish();
  expect(find("-row-short")!.dataset.verdict).toBe("better");
  expect(find("-missing")).not.toBeNull();
  await click("-copy");
  expect(copied.mock.calls[0][0]).toContain("How they run: Before → After");
});

it("can be cancelled, and played again", async () => {
  await show(compareVersions(shopBefore, shopAfter));
  await click("-cancel");
  expect(runs[0].stop).toHaveBeenCalled();
  expect(find("-status")!.textContent).toMatch(/^Cancelled/);
  await click("-again");
  expect(runs).toHaveLength(2);
  expect(find("-cancel")).not.toBeNull();
});

it("plays another traffic when it's chosen, and drops the first", async () => {
  await show(compareVersions(shopBefore, shopAfter));
  await finish();
  const select = find("-traffic") as HTMLSelectElement;
  await act(async () => {
    select.value = "newer:friday";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(runs.map((r) => r.id)).toEqual(["compare-free-play", "friday"]);
  expect(runs[0].stop).toHaveBeenCalled();
  expect(find("-table")).toBeNull();
});

it("drops the results when a version changes, and plays the new one only when asked", async () => {
  await show(compareVersions(shopBefore, shopAfter));
  await finish();
  const edited = {
    ...shopAfter,
    nodes: shopAfter.nodes.filter((n) => n.id !== "invoices"),
    edges: shopAfter.edges.slice(0, 3),
  };
  await show(compareVersions(shopBefore, edited));
  expect(find("-table")).toBeNull();
  expect(find("-status")!.textContent).toMatch(/changed/);
  expect(runs).toHaveLength(1);
  await click("-again");
  expect(runs).toHaveLength(2);
  expect(runs[1].versions.newer.nodes.some((n) => n.label === "Invoices")).toBe(false);
});

it("says so when no traffic can be the same", async () => {
  const other = { ...shopAfter, nodes: shopAfter.nodes.slice(1), edges: [], simulations: [] };
  await show(compareVersions({ ...shopBefore, simulations: [] }, other, false));
  expect(runs).toHaveLength(0);
  expect(find("-status")!.textContent).toMatch(/no traffic/);
  expect(find("-missing")!.textContent).toContain("no source that is in both versions");
  expect(find("-cancel")).toBeNull();
  expect(find("-again")).toBeNull();
});
