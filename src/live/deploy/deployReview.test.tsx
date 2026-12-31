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
import { validateDiagram } from "../../interop/native";
import type { DeployFault, Fault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext } from "../../sim/headless";
import type { RolloutReadout } from "../../sim/rollout";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { deployResult, drillWindowWords } from "../drillWords";
import { explainTrouble } from "../faultTrouble";
import { liveActions, type LiveActionsHost } from "../liveActions";
import { liveSubmenus } from "../liveSubmenus";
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
      liveActions(
        {
          controller,
          slowMotionActive: () => false,
          messageType: () => "Order",
          openInject: vi.fn(),
        } as unknown as LiveActionsHost,
        liveSubmenus,
      ),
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
  const run = (change: (c: LiveController) => void, d = chain()) => {
    const controller = new LiveController(d);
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
  it("follows no connection that carries nothing, and no message its sender doesn't wait for", () => {
    for (const edge of [{ relation: "telemetry" }, { kind: "async" }]) {
      const d = chain();
      Object.assign(
        d.edges.find((e) => e.id === "3")!,
        { kind: undefined, ...edge },
      );
      d.nodes.push({ id: "own", stencil: "client.browser", label: "App", x: 0, y: 200, props: { ratePerSec: 40 } });
      d.edges.push({ id: "5", from: "own", to: "orders", kind: "sync" });
      const controller = run((c) => {
        c.setFault({ kind: "deploy", node: "orders", strategy: "canary", rate: 1, share: 50 });
      }, d);
      expect(controller.snapshot().nodes.orders.failed).toBeGreaterThan(0);
      expect(warning(controller, "bff").kind, JSON.stringify(edge)).toBe("events");
      expect(warning(controller, "own")).toMatchObject({ kind: "clear-fault", node: "orders" });
    }
  });
  it("offers Roll back in a gap, also on a component that is slow or failing", () => {
    for (const other of [
      { kind: "slow", node: "orders", factor: 5 },
      { kind: "fail", node: "orders", rate: 0.5 },
    ] as const) {
      const controller = new LiveController(chain());
      mounted.push(() => controller.dispose());
      controller.setTraffic(true);
      controller.setFault(other);
      controller.setFault({ kind: "deploy", node: "orders", strategy: "all-at-once", startMs: 60_000 });
      controller.step(2000);
      expect(controller.snapshot().nodes.orders.status).toBe("down");
      const down: Trouble = {
        ...{ key: "down:orders", kind: "down", node: "orders", headline: "", announce: "", detail: "" },
        action: { kind: "revive", node: "orders" },
      };
      expect(explainTrouble(down, null, controller.currentDiagram, controller.getState())!.action).toEqual({
        kind: "clear-fault",
        node: "orders",
        version: "Orders",
      });
    }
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
  describe("with two systems side by side", () => {
    const healthy = { kind: "deploy", node: "orders", strategy: "rolling", rollbackAt: 5, watchMs: 4000 } as const;
    const result = (faults: [number, Fault][], billing: Record<string, unknown> = {}) => {
      const d = {
        format: "diagrams/v2",
        title: "Two systems",
        planning: { revision: "p3-w2" },
        nodes: [
          { id: "a", stencil: "client.browser", label: "Users A", x: 0, y: 0, props: { ratePerSec: 10 } },
          { id: "b", stencil: "client.browser", label: "Users B", x: 0, y: 200, props: { ratePerSec: 10 } },
          { id: "orders", stencil: "generic.service", label: "Orders", x: 300, y: 0, props: { replicas: 4 } },
          { id: "billing", stencil: "generic.service", label: "Billing", x: 300, y: 200, props: { replicas: 4 } },
        ],
        edges: [
          { id: "ao", from: "a", to: "orders", kind: "sync" },
          { id: "bb", from: "b", to: "billing", kind: "sync", ...billing },
        ],
        simulations: [
          {
            id: "s",
            title: "Both",
            durationMs: 25_000,
            traffic: ["a", "b"].map((node) => ({
              id: node,
              node,
              shape: { kind: "constant", ratePerSec: 10, durationMs: 25_000 },
            })),
            timeline: faults.map(([atMs, fault]) => ({ atMs, action: { do: "fault", fault } })),
          },
        ],
      } as unknown as DiagramFile;
      expect(validateDiagram(d).ok).toBe(true);
      const state = played("s", d).getState();
      expect(state.run!.done).toBe(true);
      return plain(runEndResult(state, d));
    };
    const outage: [number, Fault][] = [
      [5000, { kind: "node", node: "billing", down: true }],
      [11_000, { kind: "node", node: "billing", down: false }],
    ];
    const canary: Fault = {
      ...{ kind: "deploy", node: "billing", strategy: "canary", rate: 0.9, rollbackAt: 5 },
      ...{ share: 50, startMs: 1000, watchMs: 3000 },
    };

    it("never blames a version that went well for an outage beside it", () => {
      expect(result([[4000, healthy], ...outage])).toMatch(/^Lost \d+ messages at (Users B|Billing)$/);
      // Nor one that is bad, for what nothing that waits for it lost.
      expect(result([[4000, { ...healthy, factor: 2 }], ...outage])).toMatch(/^Lost /);
    });
    it("names the deployment that failed requests, whichever comes first", () => {
      for (const at of [3000, 6000])
        expect(
          result([
            [at, healthy],
            [4000, canary],
          ]),
        ).toMatch(/^Rolled back after 4 s: \d+ requests? failed at Billing$/);
    });
    it("doesn't blame a version that went well for what the component it calls failed", () => {
      const shared = result([[4000, healthy], ...outage], { from: "orders" });
      expect(shared).toMatch(/^Lost /);
    });
    it("blames a slow version for the callers that gave up on it", () => {
      const slow = { kind: "deploy", node: "billing", strategy: "all-at-once", factor: 10, startMs: 0 } as const;
      const patience = { props: { caller: { wait: "blocking", deadlineMs: 200 } } };
      expect(result([[4000, slow]], patience)).toMatch(/^The new version stayed: \d+ requests failed at Users B$/);
    });
  });
  describe("with two components behind one caller", () => {
    const node = (id: string, label: string, props: Record<string, unknown> = { replicas: 4 }) => ({
      ...{ id, label, props, x: 0, y: 0 },
      stencil: id === "users" ? "client.browser" : "generic.service",
    });
    const waits = (deadlineMs: number, over = {}) => ({ caller: { wait: "blocking", deadlineMs, ...over } });
    const outage: [number, Fault][] = [
      [4000, { kind: "node", node: "billing", down: true }],
      [10_000, { kind: "node", node: "billing", down: false }],
    ];
    const slow = (over: Partial<DeployFault> = {}): [number, Fault] => [
      3000,
      { kind: "deploy", node: "orders", strategy: "rolling", factor: 10, ...over },
    ];
    /** Users → Gateway → Orders and Billing. */
    const together = (
      faults: [number, Fault][],
      { toGateway, toOrders, orders }: Record<string, Record<string, unknown>> = {},
    ) => {
      const d = {
        ...{ format: "diagrams/v2", title: "One caller", planning: { revision: "p3-w2" } },
        nodes: [node("users", "Users", {}), node("gateway", "Gateway"), node("orders", "Orders", orders)].concat(
          node("billing", "Billing"),
        ),
        edges: [
          { id: "ug", from: "users", to: "gateway", kind: "sync", props: toGateway },
          { id: "go", from: "gateway", to: "orders", kind: "sync", props: toOrders },
          { id: "gb", from: "gateway", to: "billing", kind: "sync" },
        ],
        simulations: [
          {
            ...{ id: "s", title: "Both", durationMs: 25_000 },
            traffic: [{ id: "u", node: "users", shape: { kind: "constant", ratePerSec: 10, durationMs: 25_000 } }],
            timeline: faults.map(([atMs, fault]) => ({ atMs, action: { do: "fault", fault } })),
          },
        ],
      } as unknown as DiagramFile;
      expect(validateDiagram(d).ok).toBe(true);
      const state = played("s", d).getState();
      expect(state.run!.done).toBe(true);
      const { deploy } = state.run!.drills!.find((w) => w.fault.kind === "deploy")!;
      const users = deploy!.elsewhere?.find((e) => e.node === "users");
      return { result: plain(runEndResult(state, d)), users, lost: Math.round(state.snapshot.nodes.users.dropped) };
    };

    it("names the bad deployment, not a slow one that made nobody give up", () => {
      const canary: Fault = {
        ...{ kind: "deploy", node: "billing", strategy: "canary", rate: 1, rollbackAt: 5 },
        ...{ share: 25, startMs: 1000, watchMs: 3000 },
      };
      expect(together([slow({ factor: 2 }), [4000, canary]]).result).toMatch(
        /^Rolled back after 4 s: \d+ requests failed at Billing$/,
      );
    });
    it("leaves an outage's losses to the outage", () => {
      const { result, users, lost } = together([slow({ factor: 2 }), ...outage]);
      expect(result).toBe(`Lost ${lost} messages at Users`);
      expect(users!.gaveUp).toBeUndefined();
      // Nor does a breaker that the outage opened on the way make them the version's.
      const breaker = together([slow({ factor: 2 }), ...outage], {
        toGateway: waits(5000, { breaker: { minimumCalls: 5 } }),
      });
      expect(breaker.users!.gaveUp).toBeUndefined();
    });
    it("counts only what timed out when an outage failed the rest", () => {
      const alone = together([slow()], { toOrders: waits(200) });
      expect(alone.users!.gaveUp).toBeCloseTo(alone.users!.lost, 6);
      const both = together([slow(), ...outage], { toOrders: waits(200) });
      const { gaveUp, lost } = both.users!;
      expect(gaveUp).toBeGreaterThan(lost / 2);
      expect(gaveUp).toBeLessThan(lost - 40);
      expect(both.result).toBe(`The new version stayed: ${Math.round(gaveUp!)} requests failed at Users`);
    });
    it.each([
      ["timed out further up", { toGateway: waits(300) }],
      ["were stopped by a breaker its timeouts opened", { toOrders: waits(200, { breaker: { minimumCalls: 5 } }) }],
      [
        "were stopped by a breaker its slow answers opened",
        { toOrders: waits(5000, { breaker: { minimumCalls: 5, slowCallMs: 200 } }) },
      ],
      [
        "were turned away from its full queue",
        { orders: { replicas: 1, concurrency: 1, latencyMs: 50, queue: { limit: 2, whenFull: "reject-new" } } },
      ],
      ["were over its concurrency limit", { orders: { replicas: 4, latencyMs: 50, api: { maxInFlight: 1 } } }],
    ])("blames a slow version for requests that %s", (_, setup) => {
      const { result, users } = together([slow()], setup);
      expect(users!.gaveUp).toBeCloseTo(users!.lost, 6);
      expect(result).toMatch(/^The new version stayed: \d+ requests failed at Users$/);
    });
  });
  it("weighs what failed while nothing ran as the deployment's own", () => {
    const window = (
      node: string,
      fault: Partial<DeployFault>,
      deploy: Partial<DrillWindow["deploy"]>,
    ): DrillWindow => ({
      fault: { kind: "deploy", node, strategy: "all-at-once", ...fault },
      ...{ startMs: 0, lost: 0, callers: [] },
      deploy: { served: 100, failed: 0, failedAll: 0, outMs: 5000, ...deploy },
    });
    const slow = window(
      "stock",
      { factor: 10 },
      { failedAll: 4, elsewhere: [{ node: "shoppers", lost: 161, gaveUp: 161 }] },
    );
    const gap = window("checkout", { rate: 0 }, { failedAll: 247 });
    for (const windows of [
      [slow, gap],
      [gap, slow],
    ])
      expect(plain(deployResult(windows, 247, diagram))).toBe(
        "New version out after 5 s: 247 requests failed at Checkout",
      );
    // A slow version isn't to blame for what its own dependency failed.
    expect(
      deployResult(
        [window("checkout", { strategy: "rolling", factor: 2 }, { failed: 50, failedAll: 61 })],
        61,
        diagram,
      ),
    ).toBeUndefined();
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

describe("a comparison that can't be shown", () => {
  afterEach(() => {
    vi.doUnmock("./compare");
    vi.resetModules();
  });
  const pressed = async (factory: () => object) => {
    vi.doMock("./compare", factory);
    const [window] = played("canary").getState().run!.drills!;
    const { get } = render(
      <DeployReport window={window} index={0} diagram={diagram} context={() => ({}) as VerificationContext} />,
    );
    act(() => get("live-deploy-report-0-compare")!.click());
    const status = () => get("live-deploy-report-0-status")!.textContent;
    await vi.waitFor(async () => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(status()).not.toMatch(/^Playing/);
    });
    // It can be asked for again.
    expect(get("live-deploy-report-0-compare")!.getAttribute("aria-disabled")).toBe("false");
    return status();
  };
  it("says whether its download failed or the run is too big", async () => {
    expect(
      await pressed(() => {
        throw new Error("offline");
      }),
    ).toMatch(/download/);
    expect(await pressed(() => ({ compareStrategies: () => Promise.resolve(undefined) }))).toMatch(/too big/);
  });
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
