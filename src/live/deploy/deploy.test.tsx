// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import data from "../../examples/bad-release.json";
import type { DiagramFile } from "../../model/types";
import type { DeployFault } from "../../model/faults";
import type { DrillWindow } from "../../sim/drillReport";
import type { RolloutReadout } from "../../sim/rollout";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { DeployFields } from "./DeployFields";
import { DeployReport } from "./DeployReport";
import { RolloutChip } from "./RolloutChip";
import { withStrategy } from "./compare";
import { deployStory } from "./words";

const diagram = data as DiagramFile;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mounted: (() => void)[] = [];
beforeAll(() => loadScaling());
afterEach(() => mounted.splice(0).forEach((stop) => stop()));
function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  const get = <T extends HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);
  return { get, rerender: (next: ReactNode) => act(() => root.render(next)) };
}
const plain = (text?: string | null) => text?.replace(/[\u2066-\u2069]/g, "");
const window = (deploy: Partial<DrillWindow["deploy"]>, fault: Partial<DeployFault> = {}): DrillWindow => ({
  fault: { kind: "deploy", node: "checkout", strategy: "canary", rate: 0.5, rollbackAt: 5, ...fault },
  drill: "deployment",
  startMs: 5000,
  lost: 30,
  callers: [],
  deploy: { served: 30, failed: 15, failedAll: 15, ...deploy },
});

describe("the story of a deployment", () => {
  const story = (...args: Parameters<typeof window>) => deployStory(window(...args), diagram).map(plain);
  it("says what met it, when it was noticed and when it was undone", () => {
    expect(story({ noticedMs: 13_000, undoneMs: 13_000 })).toEqual([
      "30 requests met the new version",
      "15 failed there",
      "Noticed after 8 s",
      "The old version was back at once",
    ]);
    expect(story({ failedAll: 40, noticedMs: 13_000, undoneMs: 16_000 })).toEqual([
      "30 requests met the new version",
      "15 failed there",
      "25 more requests failed at the component meanwhile",
      "Noticed after 8 s",
      "The old version was back after 11 s",
    ]);
  });
  it("never says a limit was passed when there was none, or when nothing failed", () => {
    expect(story({ outMs: 20_000 }, { rollbackAt: undefined })).toContain("Nothing was set to roll it back");
    expect(story({ failed: 0, failedAll: 0, outMs: 20_000 })).toHaveLength(3);
  });
});

describe("a deployment's fields", () => {
  it("writes only what differs from the defaults", () => {
    const onChange = vi.fn();
    const fault: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", rate: 0.5, rollbackAt: 5 };
    const { get } = render(<DeployFields fault={fault} diagram={diagram} testId="f" onChange={onChange} />);
    const pick = (id: string, value: string) => {
      const select = get<HTMLSelectElement>(id)!;
      select.value = value;
      act(() => void select.dispatchEvent(new Event("change", { bubbles: true })));
      return onChange.mock.lastCall![0];
    };
    expect(pick("f-rate", "0")).toEqual({ kind: "deploy", node: "checkout", strategy: "canary", rollbackAt: 5 });
    expect(pick("f-rollback", "Infinity")).toEqual({ kind: "deploy", node: "checkout", strategy: "canary", rate: 0.5 });
    expect(pick("f-factor", "2")).toEqual({ ...fault, factor: 2 });
    expect(pick("f-strategy", "blue-green")).toEqual({ ...fault, strategy: "blue-green" });
  });
  it("offers a function no way of replacing instances, and a rollback only in a saved simulation", () => {
    const functions = structuredClone(diagram);
    functions.nodes.find((n) => n.id === "checkout")!.stencil = "aws.lambda";
    const fault: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary" };
    const options = (d: DiagramFile, timeline: boolean) => {
      const { get } = render(
        <DeployFields fault={fault} diagram={d} testId="f" onChange={() => {}} timeline={timeline} />,
      );
      const found = [...get<HTMLSelectElement>("f-strategy")!.options].map((o) => o.value);
      mounted.pop()!();
      return found;
    };
    expect(options(functions, false)).toEqual(["canary", "all-at-once"]);
    expect(options(diagram, true)).toEqual(["rolling", "canary", "blue-green", "all-at-once", "undo"]);
  });
});

describe("the two versions on a card", () => {
  const rollout = (over: Partial<RolloutReadout>): RolloutReadout => ({
    strategy: "rolling",
    phase: "rolling",
    old: 2,
    fresh: 2,
    starting: 1,
    share: 0.5,
    served: 40,
    failed: 10,
    others: 0,
    startedAt: 0,
    ...over,
  });
  it("draws an instance each, and at most eight", () => {
    const { get, rerender } = render(<RolloutChip id="api" name="Checkout" rollout={rollout({})} />);
    const pips = () => [...get("node-rollout-api")!.querySelectorAll("i")].map((i) => i.className);
    expect(pips()).toEqual(["is-old", "is-old", "is-new", "is-new", "is-starting"]);
    expect(plain(get("node-rollout-api")!.textContent)).toContain("25%");
    rerender(<RolloutChip id="api" name="Checkout" rollout={rollout({ old: 75, fresh: 25, starting: 0 })} />);
    expect(pips()).toHaveLength(8);
    expect(pips().filter((p) => p === "is-new")).toHaveLength(2);
  });
  it("announces a change of phase, not every number", () => {
    const { get, rerender } = render(<RolloutChip id="api" name="Checkout" rollout={rollout({})} />);
    const said = () => get("node-rollout-status-api")!.textContent;
    const before = said();
    rerender(<RolloutChip id="api" name="Checkout" rollout={rollout({ served: 80, failed: 20, fresh: 3 })} />);
    expect(said()).toBe(before);
    rerender(<RolloutChip id="api" name="Checkout" rollout={rollout({ phase: "undone", endedAt: 9 })} />);
    expect(said()).not.toBe(before);
  });
});

describe("the same deployment another way", () => {
  it("changes nothing but the strategy of the step that started it", () => {
    const [canary] = diagram.simulations!;
    const other = withStrategy(canary, window({}), "all-at-once")!;
    const steps = (s: typeof canary) => s.timeline!.map((x) => JSON.stringify(x));
    expect(steps(other).filter((s, i) => s !== steps(canary)[i])).toHaveLength(1);
    expect(withStrategy(canary, { ...window({}), startMs: 9000 }, "rolling")).toBeUndefined();
  });
  it("plays when asked, and marks the one that was seen", async () => {
    const controller = new LiveController(diagram);
    mounted.push(() => controller.dispose());
    controller.selectSimulation(diagram.simulations![0]);
    controller.seek(30_000);
    const [played] = controller.getState().run!.drills!;
    const { get } = render(
      <DeployReport window={played} index={0} diagram={diagram} context={() => controller.verificationContext()} />,
    );
    expect(get("live-deploy-report-0-table")).toBeNull();
    act(() => get("live-deploy-report-0-compare")!.click());
    expect(get("live-deploy-report-0-status")!.textContent).not.toBe("");
    await vi.waitFor(
      async () => {
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        expect(get("live-deploy-report-0-table")).toBeTruthy();
      },
      { timeout: 30_000 },
    );
    expect(get("live-deploy-report-0-row-canary")!.getAttribute("aria-current")).toBe("true");
    const failed = (s: string) =>
      Number(plain(get(`live-deploy-report-0-row-${s}`)!.querySelectorAll("td")[1].textContent));
    expect(failed("canary")).toBe(played.deploy!.failedAll);
    expect(failed("all-at-once")).toBeGreaterThan(failed("rolling"));
  });
});
