// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { whatBreaksNames, whatBreaksOutcomes, whatBreaksViews } from "../../lab/whatBreaksFixture";
import type { DiagramFile } from "../../model/types";
import { paletteHost } from "../../palette/host";
import { outageRunsOf, type OutageView } from "../outageRuns";
import { WhatBreaks, WhatBreaksView, type WhatBreaksViewProps } from "./WhatBreaks";
import type { RowHost } from "./FindingRow";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="checks-breaks${id && `-${id}`}"]`)!;
/** Its text, without the marks that keep names and numbers apart from right-to-left words. */
const text = (id: string) => at(id).textContent!.replace(/[\u2068\u2069]/g, "");
const click = (id: string) => act(() => at(id).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  paletteHost.reset();
  vi.unstubAllGlobals();
});

const show = async (id: string | OutageView, over: Partial<WhatBreaksViewProps> = {}) => {
  const state = typeof id === "string" ? whatBreaksViews.find((v) => v.id === id)! : { view: id };
  const props: WhatBreaksViewProps = {
    view: state.view,
    stale: "stale" in state && !!state.stale,
    simulations: [],
    traffic: null,
    used: null,
    name: (node) => whatBreaksNames[node],
    rank: (node) => whatBreaksOutcomes.findIndex((o) => o.node === node),
    onTraffic: vi.fn(),
    onRun: vi.fn(),
    onStop: vi.fn(),
    onSelect: vi.fn(),
    onPlay: vi.fn(),
    ...over,
  };
  await act(() => root.render(<WhatBreaksView {...props} />));
  return props;
};
const rows = () =>
  [...container.querySelectorAll<HTMLElement>("[data-breaks-head]")].map((h) => h.dataset.testid!.split("-").at(-1));

it("offers itself in one quiet link", async () => {
  const p = await show({ status: "idle" });
  expect(text("")).toBe("What breaks first?");
  await click("run");
  expect(p.onRun).toHaveBeenCalled();
});

it("says how far it is, with Stop, and shows no ranking yet", async () => {
  const p = await show("running");
  expect(text("status")).toBe("Taking components down: 3 of 6 tried…");
  expect(rows()).toEqual([]);
  await click("stop");
  expect(p.onStop).toHaveBeenCalled();
});

it("lists the worst first, opens the worst, and says each harm in words", async () => {
  const p = await show("complete");
  expect(text("status")).toBe("Took down 6 components, one at a time.");
  expect(text("assumption")).toContain("Each one down for 10 s, at the traffic on the diagram.");
  expect(rows()).toEqual(["orders", "relay", "payments", "email"]);
  expect(text("detail-orders")).toContain("100% of the traffic didn't arrive");
  expect(text("detail-orders")).toContain("720 messages lost");
  expect(text("detail-orders")).toContain("Callers hit: Checkout saga");
  expect(text("detail-orders")).toContain("Back to normal as soon as it came back");
  await click("head-relay");
  expect(p.onSelect).toHaveBeenCalledWith("relay");
  expect(at("detail-orders")).toBeNull();
  expect(text("detail-relay")).toContain("Expectation no longer met: Every order is confirmed");
  await click("head-payments");
  expect(text("detail-payments")).toContain("180 messages still held up at the end");
  expect(text("detail-payments")).toContain("Not back to normal 15 s after it came back");
  await click("head-email");
  expect(text("share-email")).toBe("under 5%");
  expect(text("detail-email")).toContain("Under 5% of the traffic didn't arrive");
  expect(text("detail-email")).toContain("12 messages went to a dead-letter queue");
  expect(text("detail-email")).toContain("Back to normal 2.5 s after it came back");
  await click("play-email");
  expect(p.onPlay).toHaveBeenCalledWith("email");
  expect(text("safe")).toContain("Nothing lost, and caught up by the end:Checkout sagaInventory service");
  expect(text("idle")).toContain("Replay tool");
  expect(at("untried")).toBeNull();
  await click("safe-saga");
  expect(p.onSelect).toHaveBeenLastCalledWith("saga");
});

it("never presents a partial ranking as complete, and names what wasn't tried", async () => {
  await show("stopped");
  expect(text("status")).toBe("Stopped after 3 of 6 components: this ranking isn't complete.");
  expect(text("untried")).toContain("Email providerCheckout sagaInventory service");
  const view = whatBreaksViews.find((v) => v.id === "stopped")!.view;
  await show({ ...view, early: "time" } as OutageView);
  expect(text("status")).toBe("Out of time after 3 of 6 components: this ranking isn't complete.");
});

it("marks a result from before an edit, and doesn't play it", async () => {
  const p = await show("stale");
  expect(text("status")).toBe("This result is from before your last edit.");
  expect(at("").dataset.stale).toBe("true");
  expect((at("play-orders") as HTMLButtonElement).disabled).toBe(true);
  expect(text("run")).toBe("Run again");
  await click("run");
  expect(p.onRun).toHaveBeenCalled();
});

it("says so when nothing breaks, and when there's nothing to try", async () => {
  await show("nothing");
  expect(text("status")).toBe("Took down 2 components, one at a time: nothing was lost, and everything caught up.");
  expect(at("rows")).toBeNull();
  await show("no-traffic");
  expect(text("status")).toContain("Add a source that sends to a component");
});

it("picks other traffic, and says the result isn't for it", async () => {
  const simulations = [{ id: "s1", title: "Rush" }];
  const p = await show("complete", { simulations });
  const select = at("traffic") as HTMLSelectElement;
  await act(() => {
    select.value = "sim:s1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(p.onTraffic).toHaveBeenCalledWith("s1");
  await show("complete", { simulations, traffic: "s1" });
  expect(text("status")).toContain("This result is for other traffic");
  await show("complete", { simulations, traffic: "s1", used: "s1" });
  expect(text("status")).toBe("Took down 6 components, one at a time.");
  expect(text("assumption")).toContain("5 s into “Rush”, without that simulation's own outages");
});

it("moves between rows with the arrow keys, Home and End", async () => {
  await show("complete");
  at("head-orders").focus();
  const press = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      return document.activeElement!.getAttribute("data-testid");
    });
  expect(await press("ArrowDown")).toBe("checks-breaks-head-relay");
  expect(await press("End")).toBe("checks-breaks-head-email");
  expect(await press("ArrowDown")).toBe("checks-breaks-head-email");
  expect(await press("ArrowUp")).toBe("checks-breaks-head-payments");
  expect(await press("Home")).toBe("checks-breaks-head-orders");
});

it("shows a long ranking a page at a time", async () => {
  const outcomes = Array.from({ length: 11 }, (_, i) => ({ ...whatBreaksOutcomes[0], node: `n${i}` }));
  const complete = whatBreaksViews.find((v) => v.id === "complete")!.view as Extract<OutageView, { status: "done" }>;
  const view = { ...complete, outcomes, plan: { ...complete.plan, candidates: outcomes.map((o) => o.node) } };
  await show(view, { name: (id) => id, rank: (id) => Number(id.slice(1)) });
  expect(rows()).toHaveLength(8);
  expect(text("more")).toBe("Show 3 more");
  await click("more");
  expect(rows()).toHaveLength(11);
});

it("connected: an edit stops a sweep or marks its result, Undo brings it back, and Play leaves the file alone", async () => {
  let diagram: DiagramFile = {
    format: "diagrams/v1",
    title: "D",
    nodes: [
      { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0, props: { ratePerSec: 5 } },
      { id: "orders", stencil: "service.node", label: "Orders", x: 200, y: 0 },
    ],
    edges: [],
  };
  const original = diagram;
  const editor = { getDiagram: () => diagram } as RowHost["editor"];
  const stopRef: { current: (() => boolean) | null } = { current: null };
  const reveal = vi.fn();
  const render = () =>
    act(() =>
      root.render(
        <WhatBreaks
          editor={editor}
          state={{ name: () => undefined, stale: false }}
          reveal={reveal}
          stopRef={stopRef}
        />,
      ),
    );
  await render();
  const runs = outageRunsOf(editor);
  const complete = whatBreaksViews.find((v) => v.id === "complete")!.view as Extract<OutageView, { status: "done" }>;
  let halt = vi.fn();
  // The sweep itself, without a worker: one outcome, then it's left running or ended by the test.
  let end = () => {};
  Object.assign(runs, {
    load: () =>
      Promise.resolve({
        playOutages: (_d: DiagramFile, on: import("../outageClient").OutageEvents) => {
          on.plan({ ...complete.plan, candidates: ["orders"] });
          end = () => {
            on.outcome(complete.outcomes[0]);
            on.end("complete");
          };
          return (halt = vi.fn());
        },
      }),
  });
  await click("run");
  expect(text("status")).toBe("Taking components down: 0 of 1 tried…");
  diagram = { ...original, nodes: [original.nodes[0], { ...original.nodes[1], props: { replicas: 2 } }] };
  await render();
  expect(halt).toHaveBeenCalled();
  expect(text("status")).toBe("Stopped: the diagram changed.");

  await click("run");
  expect(stopRef.current!()).toBe(true);
  expect(stopRef.current!()).toBe(false);
  await act(() => {});
  await click("run");
  await act(() => end());
  expect(rows()).toEqual(["orders"]);
  await click("head-orders");
  expect(reveal).toHaveBeenCalledWith(["orders"]);
  const edited = diagram;
  diagram = original;
  await render();
  expect(text("status")).toBe("This result is from before your last edit.");
  diagram = edited;
  await render();
  expect(text("status")).toBe("Took down 1 component.");

  const run = vi.spyOn(paletteHost, "runSimulation").mockReturnValue(true);
  await click("play-orders");
  const draft = run.mock.calls[0][2]!;
  expect(run.mock.calls[0][0]).toBe(draft.id);
  expect(draft.title.replace(/[\u2068\u2069]/g, "")).toBe("Orders down for 10 s");
  expect(draft.timeline).toMatchObject([
    { atMs: 5000, action: { fault: { node: "orders", down: true } } },
    { atMs: 15_000, action: { fault: { node: "orders", down: false } } },
  ]);
  expect(diagram).toBe(edited);
});
