// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import data from "../../examples/bad-release.json";
import type { DeployFault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveContext, type LiveUi } from "../context";
import { LiveController } from "../controller";
import { HandReport } from "./HandReport";

// Where the note stands on the canvas is its own business: here it is its words and its way to close.
vi.mock("../NoteCallout", () => ({
  NoteCallout: ({ report }: { report: { text: string; close(): void } }) => (
    <button data-testid="note" onClick={report.close}>
      {report.text}
    </button>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const fine: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", startMs: 500, watchMs: 1000 };
const undo: DeployFault = { kind: "deploy", node: "checkout", strategy: "undo" };
const stops: (() => void)[] = [];
beforeAll(() => loadScaling());
afterEach(() => stops.splice(0).forEach((stop) => stop()));

function live() {
  const controller = new LiveController(data as DiagramFile);
  controller.setTraffic(true);
  let now = 0;
  stops.push(() => controller.dispose());
  const play = (ms: number) => {
    for (const until = now + ms; now < until;) controller.advanceTo((now += 100) / 10);
    controller.publish();
  };
  return { controller, play };
}
function mount(controller: LiveController) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const ui = { controller } as unknown as LiveUi;
  const draw = () =>
    act(() =>
      root.render(
        <LiveContext value={ui}>
          <HandReport state={controller.getState()} />
        </LiveContext>,
      ),
    );
  const unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  draw();
  const note = () => host.querySelector<HTMLElement>('[data-testid="note"]');
  const told = async () => {
    for (let i = 0; i < 100 && !note(); i++) await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(note()).toBeTruthy();
  };
  const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  return { note, draw, unmount, settled, told };
}

describe("the report of a deployment made by hand", () => {
  it("isn't there for one that was undone before it did anything", async () => {
    const { controller, play } = live();
    play(2000);
    controller.setFault(fine);
    controller.setFault(undo);
    play(6000);
    const { note, settled } = mount(controller);
    await settled();
    expect(note()).toBeNull();
  });

  it("stays closed when slow motion or a recording took it away and gives the place back", async () => {
    const { controller, play } = live();
    controller.setFault(fine);
    play(6000);
    const first = mount(controller);
    await first.told();
    act(() => first.note()!.click());
    expect(first.note()).toBeNull();
    first.unmount();
    const again = mount(controller);
    await again.settled();
    expect(again.note()).toBeNull();
    again.unmount();
    // The same deployment in another run is another one.
    const other = live();
    other.controller.setFault(fine);
    other.play(6000);
    const fresh = mount(other.controller);
    await fresh.told();
    fresh.unmount();
  });

  it("doesn't come back as news when a version that was fine is rolled back later", async () => {
    const { controller, play } = live();
    controller.setFault(fine);
    play(6000);
    const report = mount(controller);
    await report.told();
    expect(report.note()!.textContent).toContain("New version out");
    controller.setFault(undo);
    play(6000);
    expect(controller.getState().snapshot.nodes.checkout.rollout!.phase).toBe("undone");
    report.draw();
    await report.settled();
    expect(report.note()).toBeNull();
    report.unmount();
  });

  it("waits while the run isn't where its log says it is", async () => {
    const { controller, play } = live();
    controller.setFault(fine);
    play(6000);
    const busy = vi.spyOn(controller, "busy", "get").mockReturnValue(true);
    const report = mount(controller);
    await report.settled();
    expect(report.note()).toBeNull();
    busy.mockReturnValue(false);
    report.draw();
    await report.told();
    report.unmount();
  });
});
