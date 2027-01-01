// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import data from "../examples/bad-release.json";
import type { DiagramFile, Simulation } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import { LiveContext, type LiveUi } from "./context";
import { LiveController } from "./controller";
import { drillsByHand } from "./deploy/handDrills";
import { NoteCallout } from "./NoteCallout";
import { emptyInputs } from "./playbackInputs";

vi.mock("./deploy/handDrills", async (original) => {
  const real = await original<typeof import("./deploy/handDrills")>();
  return { ...real, drillsByHand: vi.fn(real.drillsByHand) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const stops: (() => void)[] = [];
beforeAll(() => loadScaling());
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.mocked(drillsByHand).mockClear();
});

const quiet: Simulation = {
  id: "quiet",
  title: "Quiet",
  scale: 1,
  durationMs: 12_000,
  traffic: [{ id: "load", node: "shoppers", shape: { kind: "constant", ratePerSec: 60, durationMs: 12_000 } }],
};

/** The note at the end of a run that had `act` done to it at 4 s. */
function ended(act_: (c: LiveController) => void) {
  const controller = new LiveController({ ...(data as DiagramFile), simulations: [quiet] });
  controller.selectSimulation(quiet);
  controller.seek(4000);
  act_(controller);
  controller.seek(12_000);
  expect(controller.getState().run!.done).toBe(true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = () =>
    act(() =>
      root.render(
        <ReactFlowProvider>
          <LiveContext value={{ controller } as unknown as LiveUi}>
            <NoteCallout state={controller.getState()} docked />
          </LiveContext>
        </ReactFlowProvider>,
      ),
    );
  show();
  stops.push(() => {
    act(() => root.unmount());
    host.remove();
    controller.dispose();
  });
  const get = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  const seen = (id: string) =>
    vi.waitFor(
      async () => {
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        expect(get(id)).toBeTruthy();
      },
      { timeout: 10_000 },
    );
  return { get, seen, controller, show };
}

it("adds what was taken down by hand to the report at the end of a run", async () => {
  const { get, seen } = ended((c) => c.setNodeStatus("stock", "down"));
  expect(get("live-run-result")).toBeTruthy();
  await seen("live-drill-window-0");
  expect(get("live-drill-window-0-title")!.textContent).toMatch(/Take down: Stock at .4. s, never restored/u);
  expect(get("live-drill-without-hand")).toBeNull();
});

it("says so when the run is too big to play again", async () => {
  vi.mocked(drillsByHand).mockResolvedValueOnce(undefined);
  const { get, seen } = ended((c) => c.setNodeStatus("stock", "down"));
  await seen("live-drill-without-hand");
  expect(get("live-drill-report")).toBeNull();
});

it("plays nothing again after a run nobody broke anything in", async () => {
  const { get } = ended((c) => c.inject("shoppers", 5));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(drillsByHand).not.toHaveBeenCalled();
  expect(get("live-drill-report")).toBeNull();
});

it("waits while the run still catches up with a change", async () => {
  const { get, seen, controller, show } = ended((c) => {
    c.setNodeStatus("stock", "down");
  });
  await seen("live-drill-window-0");
  vi.mocked(drillsByHand).mockClear();
  controller.setInputs({ ...emptyInputs(), rates: { shoppers: 30 } });
  expect(controller.busy).toBe(true);
  show();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(get("live-run-result")).toBeTruthy();
  expect(drillsByHand).not.toHaveBeenCalled();
});
