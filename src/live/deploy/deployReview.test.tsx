// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import data from "../../examples/bad-release.json";
import { InteractionContext, type InteractionController } from "../../canvas/interaction";
import { ActionRegistry } from "../../editor/actions";
import type { EditorApi } from "../../editor/types";
import en from "../../i18n/en";
import { setLocale } from "../../i18n/load";
import { formatNumber } from "../../i18n/number";
import type { DeployFault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import type { DrillWindow } from "../../sim/drillReport";
import type { RolloutReadout } from "../../sim/rollout";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { drillWindowWords } from "../drillWords";
import { explainTrouble } from "../faultTrouble";
import { liveActions, type LiveActionsHost } from "../liveActions";
import type { Trouble } from "../observedTrouble";
import { runEndResult } from "../runEndResult";
import { DeployFields } from "./DeployFields";
import { DeployReport } from "./DeployReport";
import { RolloutChip } from "./RolloutChip";
import { deployStory } from "./words";

const diagram = data as unknown as DiagramFile;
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
  return { host, get, rerender: (next: ReactNode) => act(() => root.render(next)) };
}
const plain = (text?: string | null) => text?.replace(/[\u2066-\u2069]/g, "");

function played(id: string, d = diagram) {
  const controller = new LiveController(d);
  mounted.push(() => controller.dispose());
  controller.selectSimulation(d.simulations!.find((s) => s.id === id)!);
  controller.seek(30_000);
  return controller;
}

describe("the Fault menu while nothing runs", () => {
  it("leaves out a Restore that would do nothing, and offers the way back", () => {
    const controller = new LiveController(diagram);
    mounted.push(() => controller.dispose());
    const registry = new ActionRegistry();
    registry.register(
      liveActions({
        controller,
        slowMotionActive: () => false,
        messageType: () => "Order",
        openInject: vi.fn(),
      } as unknown as LiveActionsHost),
    );
    const ids = () => {
      const flat = (rows: ReturnType<typeof registry.build>): string[] =>
        rows.flatMap((r) => (r.type === "item" ? [r.id, ...flat(r.children ?? [])] : []));
      return flat(
        registry.build({
          target: "node",
          nodeId: "checkout",
          mode: "live",
          editor: {} as EditorApi,
          selection: { nodeIds: ["checkout"], edgeIds: [], groupIds: [] },
        }),
      );
    };
    controller.setFault({ kind: "deploy", node: "checkout", strategy: "all-at-once", startMs: 3000 });
    controller.step(500);
    expect(controller.snapshot().nodes.checkout.status).toBe("down");
    expect(ids()).toContain("sim.deploy-undo");
    expect(ids()).not.toContain("sim.kill");
    controller.step(4000);
    expect(controller.snapshot().nodes.checkout.status).toBe("up");
    expect(ids()).toContain("sim.kill");
    // Taken down by hand: Restore is what brings it back.
    controller.setNodeStatus("checkout", "down");
    expect(ids()).toContain("sim.kill");
  });
});

describe("the warning about lost messages", () => {
  const chain = (): DiagramFile => ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p3-w2" },
    nodes: [
      { id: "users", stencil: "client.browser", label: "Users", x: 0, y: 0, props: { ratePerSec: 40 } },
      { id: "gateway", stencil: "generic.service", label: "Gateway", x: 200, y: 0 },
      { id: "bff", stencil: "generic.service", label: "Web backend", x: 400, y: 0 },
      { id: "orders", stencil: "generic.service", label: "Orders", x: 600, y: 0, props: { replicas: 4 } },
      { id: "auth", stencil: "generic.service", label: "Sign-in", x: 400, y: 200 },
    ],
    edges: [
      { id: "1", from: "users", to: "gateway", kind: "sync" },
      { id: "2", from: "gateway", to: "bff", kind: "sync" },
      { id: "3", from: "bff", to: "orders", kind: "sync" },
      { id: "4", from: "gateway", to: "auth", kind: "sync" },
    ],
  });
  const warning = (controller: LiveController, node: string) => {
    const trouble: Trouble = {
      key: `dropping:${node}`,
      kind: "dropping",
      node,
      headline: "",
      announce: "",
      detail: "",
      action: { kind: "events", node },
    };
    return explainTrouble(trouble, null, controller.currentDiagram, controller.getState())!.action;
  };
  const run = (change: (c: LiveController) => void) => {
    const controller = new LiveController(chain());
    mounted.push(() => controller.dispose());
    controller.setTraffic(true);
    controller.step(2000);
    change(controller);
    for (let i = 0; i < 8; i++) controller.step(1000);
    return controller;
  };
  it("follows the calls that failed to the version that fails them, however far", () => {
    const controller = run((c) =>
      c.setFault({ kind: "deploy", node: "orders", strategy: "canary", rate: 1, share: 50 }),
    );
    for (const from of ["users", "gateway", "bff", "orders"])
      expect(warning(controller, from), from).toEqual({ kind: "clear-fault", node: "orders", version: "Orders" });
  });
  it("blames no deployment when something else failed them", () => {
    const controller = run((c) => {
      c.setFault({ kind: "deploy", node: "orders", strategy: "canary" });
      c.setFault({ kind: "fail", node: "auth", rate: 0.5 });
    });
    expect(warning(controller, "gateway").kind).toBe("events");
  });
});

describe("the instances on a card", () => {
  const readout = (over: Partial<RolloutReadout>): RolloutReadout => ({
    strategy: "canary",
    phase: "canary",
    old: 20,
    fresh: 1,
    starting: 0,
    share: 0.05,
    served: 0,
    failed: 0,
    others: 0,
    startedAt: 0,
    ...over,
  });
  const pips = (over: Partial<RolloutReadout>) => {
    const { get } = render(<RolloutChip id="api" name="Catalogue" rollout={readout(over)} />);
    const found = [...get("node-rollout-api")!.querySelectorAll("i")].map((i) => i.className);
    mounted.pop()!();
    return ["is-old", "is-new", "is-starting"].map((kind) => found.filter((f) => f === kind).length);
  };
  it("shows every state there is, however small", () => {
    expect(pips({})).toEqual([7, 1, 0]);
    expect(pips({ old: 100, fresh: 1 })).toEqual([7, 1, 0]);
    expect(pips({ old: 1, fresh: 100, starting: 1 })).toEqual([1, 6, 1]);
    expect(pips({ old: 75, fresh: 25 })).toEqual([6, 2, 0]);
    expect(pips({ old: 0, fresh: 0, starting: 40 })).toEqual([0, 0, 8]);
    expect(pips({ old: 7, fresh: 1 })).toEqual([7, 1, 0]);
  });
});

describe("the report's numbers", () => {
  const words = (w: DrillWindow) => plain(drillWindowWords(w, diagram).title);
  it("names the deployment and its result, not the caller that comes first", () => {
    const controller = played("canary");
    expect(plain(runEndResult(controller.getState(), diagram))).toBe(
      "Rolled back after 8 s: 15 requests failed at Checkout",
    );
    const [window] = controller.getState().run!.drills!;
    const { host } = render(<DeployReport window={window} index={0} diagram={diagram} />);
    const text = plain(host.textContent)!;
    expect(text).toContain("30 requests met the new version");
    expect(text).toContain("15 failed there");
    expect(text).not.toMatch(/lost|across the diagram/);
  });
  it("leaves another fault's loss to its own words", () => {
    const d = structuredClone(diagram);
    const canary = d.simulations!.find((s) => s.id === "canary")!;
    canary.timeline!.push(
      { atMs: 15_000, action: { do: "fault", fault: { kind: "node", node: "stock", down: true } } },
      { atMs: 25_000, action: { do: "fault", fault: { kind: "node", node: "stock", down: false } } },
    );
    expect(plain(runEndResult(played("canary", d).getState(), d))).toMatch(/^Lost /);
  });
  it("says never rolled back only of a version that is fully out", () => {
    const base: DrillWindow = {
      fault: { kind: "deploy", node: "checkout", strategy: "rolling", rate: 0 },
      drill: "deployment",
      startMs: 5000,
      lost: 0,
      callers: [],
      deploy: { served: 100, failed: 0, failedAll: 0 },
    };
    expect(words(base)).toMatch(/still going out$/);
    expect(words({ ...base, deploy: { ...base.deploy!, noticedMs: 9000 } })).toMatch(/still rolling back$/);
    expect(words({ ...base, deploy: { ...base.deploy!, outMs: 9000 } })).toMatch(/never rolled back$/);
    const replaced = { ...base, endMs: 9000, deploy: { ...base.deploy!, replaced: true as const } };
    expect(deployStory(replaced, diagram).map(plain).at(-1)).toMatch(/another version/i);
  });
  it("says what else was lost, and where", () => {
    const w: DrillWindow = {
      fault: { kind: "deploy", node: "checkout", strategy: "rolling", factor: 10 },
      startMs: 5000,
      lost: 12,
      callers: ["shoppers"],
      deploy: { served: 100, failed: 0, failedAll: 0, outMs: 9000, elsewhere: [{ node: "shoppers", lost: 12 }] },
    };
    expect(deployStory(w, diagram).map(plain)).toContain("12 messages lost at Shoppers");
  });
});

it("moves the keyboard to the comparison and says it is there", async () => {
  const controller = played("canary");
  const [window] = controller.getState().run!.drills!;
  const interaction = {
    dispatch: (event: { type: string; target: HTMLElement }) => event.target.focus(),
  } as unknown as InteractionController;
  const { get } = render(
    <InteractionContext.Provider value={interaction}>
      <DeployReport window={window} index={0} diagram={diagram} context={() => controller.verificationContext()} />
    </InteractionContext.Provider>,
  );
  const button = get("live-deploy-report-0-compare")!;
  button.focus();
  act(() => button.click());
  await vi.waitFor(
    async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(get("live-deploy-report-0-table")).toBeTruthy();
    },
    { timeout: 30_000 },
  );
  expect(document.activeElement).toBe(get("live-deploy-report-0-table"));
  expect(get("live-deploy-report-0-status")!.textContent).not.toBe("");
});

describe("a deployment's number fields", () => {
  it("show what counts: the limit once left, and a value changed elsewhere", () => {
    const onChange = vi.fn();
    const fault: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", watchMs: 7000 };
    const fields = (f: DeployFault) => <DeployFields fault={f} diagram={diagram} testId="f" onChange={onChange} />;
    const { get, rerender, host } = render(fields(fault));
    host.querySelector("details")?.setAttribute("open", "");
    const input = get<HTMLInputElement>("f-watchMs")!;
    expect(input.value).toBe("7");
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    input.focus();
    type("9999");
    expect(input.value).toBe("9999");
    expect(onChange.mock.lastCall![0].watchMs).toBe(600_000);
    rerender(fields(onChange.mock.lastCall![0]));
    act(() => input.blur());
    expect(input.value).toBe("600");
    rerender(fields(fault));
    expect(input.value).toBe("7");
  });
});

it("leaves the order of the chip's words, its plurals and its numbers to the language", () => {
  // As a catalog has them after the build (src/i18n/index.test.ts): by number, a function for each.
  const id = (key: keyof typeof en) => Object.keys(en).sort().indexOf(key);
  setLocale("de", {
    [id("deploy.chipErrors")]: (v) => `${String(v.percent)} schlecht: ${String(v.words)}`,
    [id("deploy.chipUndoing")]: (v) => `${formatNumber(v.fresh as number)} neue`,
  });
  mounted.push(() => setLocale("en"));
  const rollout: RolloutReadout = {
    strategy: "rolling",
    phase: "undoing",
    old: 3,
    fresh: 1200,
    starting: 0,
    share: 0.5,
    served: 4000,
    failed: 2000,
    others: 0,
    startedAt: 0,
  };
  const { get } = render(<RolloutChip id="api" name="Checkout" rollout={rollout} />);
  expect(plain(get("node-rollout-api")!.textContent)!.replace(/\s/g, " ")).toBe("50 % schlecht: 1.200 neue");
});
