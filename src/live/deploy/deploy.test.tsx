// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import data from "../../examples/bad-release.json";
import type { DiagramFile } from "../../model/types";
import { isSteps, type DeployFault } from "../../model/faults";
import type { DrillWindow } from "../../sim/drillReport";
import type { RolloutReadout } from "../../sim/rollout";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { DeployFields } from "./DeployFields";
import { DeployReport } from "./DeployReport";
import { RolloutChip } from "./RolloutChip";
import { withStrategy } from "./compare";
import { deployResult } from "../drillWords";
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
    // A slow version comes with a limit for being slow, which any other error limit doesn't have.
    expect(pick("f-factor", "2")).toEqual({ ...fault, factor: 2, rollbackSlower: 1.5 });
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
    const other = withStrategy(canary, window({}), { strategy: "all-at-once" })!;
    const steps = (s: typeof canary) => s.timeline!.map((x) => JSON.stringify(x));
    expect(steps(other).filter((s, i) => s !== steps(canary)[i])).toHaveLength(1);
    expect(withStrategy(canary, { ...window({}), startMs: 9000 }, { strategy: "rolling" })).toBeUndefined();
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

describe("a new version that is slow, grows in steps, or never gets ready", () => {
  const base: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", rollbackAt: 5 };
  function fields(start: DeployFault, d = diagram) {
    let fault = start;
    const element = () => <DeployFields fault={fault} diagram={d} testId="f" onChange={(next) => (fault = next)} />;
    const { get, rerender } = render(element());
    const change = (id: string, value: string, event = "change") => {
      const field = get<HTMLSelectElement | HTMLInputElement>(id)!;
      const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
      act(() => void field.dispatchEvent(new Event(event, { bubbles: true })));
      rerender(element());
      return fault;
    };
    return { get, change };
  }

  it("asks about slowness only of a slow version, and never brings back a limit somebody took away", () => {
    const { get, change } = fields(base);
    expect(get("f-rollback-slower")).toBeNull();
    expect(change("f-factor", "2").rollbackSlower).toBe(1.5);
    expect(change("f-rollback-slower", "3").rollbackSlower).toBe(3);
    expect(change("f-factor", "5").rollbackSlower).toBe(3);
    expect(change("f-rollback-slower", "Infinity")).toEqual({ ...base, factor: 5 });
    expect(change("f-factor", "10")).toEqual({ ...base, factor: 10 });
    expect(change("f-factor", "1")).toEqual(base);
    expect(get("f-rollback-slower")).toBeNull();
  });

  it("offers a version that never gets ready, and a time to give up", () => {
    const { get, change } = fields(base);
    // It fails no request, so nothing about failing ones is written into a file.
    const { rollbackAt: _, ...stuck } = base;
    expect(change("f-rate", "50")).toEqual({ ...base, rate: 0.5 });
    expect(change("f-factor", "Infinity")).toEqual({ ...stuck, neverReady: true, deadlineMs: 10_000 });
    expect(get("f-rate")).toBeNull();
    expect(change("f-deadline", "Infinity")).toEqual({ ...stuck, neverReady: true });
    // It comes back with a version that takes requests.
    expect(change("f-factor", "1")).toEqual({ ...base, rate: 0.5 });
    expect(get("f-deadline")).toBeNull();
    // A deadline a file gives another version isn't lost with its speed.
    const kept = fields({ ...base, deadlineMs: 30_000 });
    expect(kept.change("f-factor", "2").deadlineMs).toBe(30_000);
  });

  it("has one step until somebody asks for more, and takes only shares that rise", () => {
    const { get, change } = fields({ ...base, share: 20 });
    expect(get("f-shares")).toBeNull();
    expect(get<HTMLInputElement>("f-share")!.value).toBe("20");
    expect(change("f-steps", "growing")).toEqual({ ...base, steps: [5, 25, 50] });
    expect(get("f-share")).toBeNull();
    expect(change("f-steps", "even").steps).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90]);
    change("f-steps", "own");
    expect(change("f-shares", "1%, 10 50", "input").steps).toEqual([1, 10, 50]);
    // Not the last good list: whoever saves or deploys has to see that this one can't be used.
    expect(change("f-shares", "50, 10", "input").steps).toEqual([50, 10]);
    expect(get("f-shares")!.getAttribute("aria-invalid")).toBe("true");
    expect(get("f-shares-problem")!.textContent).toContain("rising");
    // Left like that, it still says so, and a form with it can't be sent.
    const shares = get<HTMLInputElement>("f-shares")!;
    act(() => void shares.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(shares.value).toBe("50, 10");
    expect(shares.validity.customError).toBe(true);
    change("f-shares", "5 10", "input");
    expect(shares.validity.valid).toBe(true);
    for (const typed of ["-5, 25, 50", "1.2.3, 50", "5, x, 50", "5-25", "0x10, 50", "1e1, 50", ""]) {
      expect(isSteps(change("f-shares", typed, "input").steps), typed).toBe(false);
      expect(shares.value).toBe(typed);
      expect(shares.getAttribute("aria-invalid"), typed).toBe("true");
    }
    expect(change("f-shares", "2.5%, 25%; 50", "input").steps).toEqual([2.5, 25, 50]);
    // Another strategy has no steps, and one step has none.
    expect(change("f-strategy", "blue-green")).toEqual({ ...base, strategy: "blue-green" });
    expect(change("f-strategy", "canary")).toEqual(base);
  });

  it("keeps the field while a list passes one that has a name", () => {
    const { get, change } = fields({ ...base, steps: [5, 25] });
    expect(change("f-shares", "5, 25, 50", "input").steps).toEqual([5, 25, 50]);
    expect(get("f-shares")).not.toBeNull();
    expect(change("f-shares", "5, 25, 50, 75", "input").steps).toEqual([5, 25, 50, 75]);
  });

  it("shows the list it is given, whatever had been typed", () => {
    const element = (steps: number[]) => (
      <DeployFields fault={{ ...base, steps }} diagram={diagram} testId="f" onChange={() => {}} />
    );
    const { get, rerender } = render(element([1, 2]));
    const shares = get<HTMLInputElement>("f-shares")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(shares, "50, 10");
    act(() => void shares.dispatchEvent(new Event("input", { bubbles: true })));
    rerender(element([50, 10]));
    expect(shares.value).toBe("50, 10");
    rerender(element([1, 2, 3]));
    expect(shares.value).toBe("1, 2, 3");
    expect(shares.getAttribute("aria-invalid")).toBe("false");
  });

  it("opens More settings when what is wrong is in there", () => {
    const { get, change } = fields({ ...base, steps: [5, 25, 50] });
    change("f-steps", "own");
    change("f-shares", "50, 10", "input");
    const more = get<HTMLDetailsElement>("f-more")!;
    more.open = false;
    act(() => void get("f-shares")!.dispatchEvent(new Event("invalid", { cancelable: true })));
    expect(more.open).toBe(true);
  });

  it("says the share a canary really gets", () => {
    const share = (fault: DeployFault, d: DiagramFile) => plain(fields(fault, d).get("f-real-share")!.textContent);
    expect(share(base, diagram)).toContain("exactly");
    const queued = structuredClone(diagram);
    queued.nodes.find((n) => n.id === "shoppers")!.stencil = "aws.sqs";
    queued.nodes.find((n) => n.id === "checkout")!.props!.replicas = 3;
    expect(share({ ...base, share: 5 }, queued)).toContain("25%");
    expect(share({ ...base, steps: [5, 25, 50] }, queued)).toContain("25% and 40%");
  });

  it("tells why it was rolled back, or why it wasn't", () => {
    const story = (...args: Parameters<typeof window>) => deployStory(window(...args), diagram).map(plain);
    const slow = { rate: undefined, factor: 5, rollbackSlower: 1.5 } as const;
    const none = { failed: 0, failedAll: 0 };
    expect(
      story({ ...none, noticedMs: 13_000, undoneMs: 13_000, cause: "slow", slower: { fresh: 240, old: 80 } }, slow),
    ).toEqual([
      "30 requests met the new version",
      "None failed there",
      "Noticed after 8 s because it was slow: 95% of its requests took up to 240 ms, the old version's up to 80 ms",
      "The old version was back at once",
    ]);
    expect(story({ ...none, outMs: 20_000, unjudged: true }, slow)).toContain(
      "It had too few requests to tell whether it is slow",
    );
    expect(story({ ...none, outMs: 20_000 }, slow)).toContain("It was never slow enough to roll back");
    // Rolled back by hand before it could be judged: nothing about its speed.
    expect(story({ ...none, undoneMs: 6000 }, slow).join()).not.toMatch(/slow|too few/);
    const stuck = { rate: undefined, neverReady: true } as const;
    const nobody = { ...none, served: 0 };
    expect(story(nobody, stuck)).toEqual([
      "No request met the new version",
      "It never got ready, and nothing was set to roll it back",
    ]);
    expect(story({ ...nobody, noticedMs: 15_000, undoneMs: 15_000, cause: "stuck" }, stuck)).toContain(
      "Given up after 10 s because it never got ready",
    );
  });

  it("is named on the card with its reason, and in the headline also when nothing failed", () => {
    const rollout: RolloutReadout = {
      strategy: "canary",
      phase: "undone",
      old: 5,
      fresh: 0,
      starting: 0,
      share: 0,
      served: 30,
      failed: 0,
      others: 0,
      startedAt: 5000,
      endedAt: 13_000,
      cause: "slow",
    };
    const { get, rerender } = render(<RolloutChip id="c" name="Checkout" rollout={rollout} />);
    expect(get("node-rollout-c")!.textContent).toBe("Rolled back: too slow");
    expect(get("node-rollout-status-c")!.textContent).toContain("too slow");
    rerender(<RolloutChip id="c" name="Checkout" rollout={{ ...rollout, cause: "stuck" }} />);
    expect(get("node-rollout-c")!.textContent).toBe("Rolled back: never ready");
    const { endedAt: _, cause: __, ...moving } = rollout;
    rerender(
      <RolloutChip id="c" name="Checkout" rollout={{ ...moving, phase: "canary", step: { at: 2, of: 3 }, fresh: 1 }} />,
    );
    expect(get("node-rollout-c")!.title).toContain("Step 2 of 3.");

    const ended = window(
      { failed: 0, failedAll: 0, noticedMs: 13_000, undoneMs: 13_000, cause: "slow" },
      { rate: undefined, factor: 5 },
    );
    expect(plain(deployResult([ended], 0, diagram))).toBe("Rolled back after 8 s because it was slow");
    // Something else lost messages: that is the headline.
    expect(deployResult([ended], 50, diagram)).toBeUndefined();
    ended.deploy!.elsewhere = [{ node: "shoppers", lost: 12, gaveUp: 12 }];
    expect(plain(deployResult([ended], 12, diagram))).toBe(
      "Rolled back after 8 s because it was slow: 12 requests failed at Shoppers",
    );
  });
});
