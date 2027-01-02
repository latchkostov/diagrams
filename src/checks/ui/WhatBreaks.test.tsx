// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { whatBreaksNames, whatBreaksOutcomes, whatBreaksViews } from "../../lab/whatBreaksFixture";
import type { DiagramFile } from "../../model/types";
import { paletteHost } from "../../palette/host";
import { useOutageMarks, type OutageMarks } from "../outageMarks";
import { checksPanel } from "../../canvas/checks/checksPanel";
import { outageRunsOf, type OutageView } from "../outageRuns";
import { setLocale } from "../../i18n/load";
import { catalogs } from "virtual:i18n/catalogs";
import { WhatBreaks, WhatBreaksView, type SweepSlot, type WhatBreaksViewProps } from "./WhatBreaks";
import type { RowHost } from "./FindingRow";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="checks-breaks${id && `-${id}`}"]`)!;
/** Its text, without the marks that keep names and numbers apart from right-to-left words. */
const text = (id: string) => at(id).textContent!.replace(/[\u2068\u2069]/g, "");
/** Async, so what a click starts (a sweep loads first) has settled too. */
const click = (id: string) => act(async () => at(id).click());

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
  vi.useRealTimers();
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
  expect(text("status")).toBe("Taking components down: 3 of 7 tried…");
  expect(rows()).toEqual([]);
  await click("stop");
  expect(p.onStop).toHaveBeenCalled();
});

it("names the boundary in the ranking when that helps, in the row and nowhere else", async () => {
  await show("complete", { within: (node) => (node === "payments" ? "EKS · payments core" : undefined) });
  expect(text("head-payments")).toContain("Payment service, in EKS · payments core");
  expect(text("head-orders")).not.toContain(", in");
  expect(text("rows").match(/, in /g)).toHaveLength(1);
});

it("lists the worst first, opens the worst, and says each harm in words", async () => {
  const p = await show("complete");
  expect(text("status")).toBe("Took down 8 components, one at a time.");
  expect(text("assumption")).toContain("Each one down for 10 s, at the traffic on the diagram.");
  expect(rows()).toEqual(["orders", "relay", "payments", "events", "email"]);
  expect(text("detail-orders")).toContain("100% of the traffic didn't arrive");
  expect(text("detail-orders")).toContain("720 messages lost");
  expect(text("detail-orders")).toContain("Callers hit: Checkout saga");
  expect(text("detail-orders")).toContain("Back to normal as soon as it came back");
  await click("head-relay");
  expect(p.onSelect).toHaveBeenCalledWith("relay", "component");
  expect(at("detail-orders")).toBeNull();
  expect(text("detail-relay")).toContain("Expectation no longer met: Every order is confirmed");
  await click("head-payments");
  expect(text("detail-payments")).toContain("180 messages still held up at the end");
  expect(text("detail-payments")).toContain("Answered from a fallback: Checkout saga, 60 requests");
  expect(text("detail-payments")).toContain("Not back to normal 15 s after it came back");
  await click("head-events");
  expect(text("share-events")).toBe("no percentage");
  expect(text("detail-events")).toContain("No percentage: in this diagram, its messages aren't on the way");
  expect(text("detail-events")).toContain("Batch import, and 2 more");
  await click("head-email");
  expect(text("detail-email")).toContain("7 messages turned away by a limit");
  expect(text("share-email")).toBe("under 1%");
  expect(text("detail-email")).toContain("Under 1% of the traffic didn't arrive");
  expect(text("detail-email")).toContain("12 messages went to a dead-letter queue");
  expect(text("detail-email")).toContain("Back to normal 2.5 s after it came back");
  await click("play-email");
  expect(p.onPlay).toHaveBeenCalledWith(expect.objectContaining({ node: "email" }));
  expect(text("safe")).toBe("Nothing lost, and caught up by the end:Checkout sagaInventory service");
  expect(text("fallback")).toBe("Nothing lost, but some answers came from a fallback:Reviews");
  expect(text("idle")).toBe("Not tried, as no messages reach them:Replay tool");
  expect(text("rare")).toBe("Not tried, as too few messages reach them to show up in this run:Archive job");
  expect(at("untried")).toBeNull();
  await click("safe-saga");
  expect(p.onSelect).toHaveBeenLastCalledWith("saga", "component");
});

it("says in plain sight when the traffic loses messages by itself", async () => {
  await show("too-big");
  const line = at("loses-anyway");
  expect(line.textContent).toBe(
    "This traffic loses messages even with nothing down. The outages below are on top of that.",
  );
  expect(line.closest("details")).toBeNull();
  expect(line.compareDocumentPosition(at("rows")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await show("complete");
  expect(at("loses-anyway")).toBeNull();
});

it("says that the percentages are rough when messages pile up by themselves, and that some are lost too", async () => {
  await show("piles-up");
  const line = at("piles-up");
  expect(line.textContent).toBe(
    "With nothing down, messages already come in faster than they're handled, so these percentages are rough.",
  );
  expect(line.closest("details")).toBeNull();
  expect(line.compareDocumentPosition(at("rows")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(at("loses-anyway").textContent).toContain("loses messages even with nothing down");
  // Without a ranking there are no percentages to speak of.
  const view = whatBreaksViews.find((v) => v.id === "piles-up")!.view as Extract<OutageView, { status: "done" }>;
  await show({ ...view, outcomes: whatBreaksOutcomes.slice(5, 7) });
  expect(at("piles-up")).toBeNull();
  expect(at("loses-anyway")).not.toBeNull();
  await show("complete");
  expect(at("piles-up")).toBeNull();
});

it("says why a row has no percentage, whatever else it has to say", async () => {
  const view = whatBreaksViews.find((v) => v.id === "complete")!.view as Extract<OutageView, { status: "done" }>;
  const only = { ...whatBreaksOutcomes[3], lost: 0, failed: ["Every order is confirmed"] };
  await show({ ...view, outcomes: [only] });
  expect(text("detail-events")).toContain("No percentage: in this diagram, its messages aren't on the way");
});

it("says 0% for exactly none, not under 1%", async () => {
  const view = whatBreaksViews.find((v) => v.id === "complete")!.view as Extract<OutageView, { status: "done" }>;
  await show({ ...view, outcomes: [{ ...whatBreaksOutcomes[4], missing: 0 }] });
  expect(text("share-email")).toBe("0%");
  expect(text("detail-email")).toContain("0% of the traffic didn't arrive");
});

it("says what a row's percentage is to a screen reader", async () => {
  await show("complete");
  const spoken = (id: string) => {
    const head = at(`head-${id}`).cloneNode(true) as HTMLElement;
    for (const el of head.querySelectorAll("[aria-hidden=true]")) el.remove();
    return head.textContent!.replace(/[\u2068\u2069]/g, "").replace(/\s+/g, " ");
  };
  expect(spoken("relay")).toBe("2Outbox relay 100% of the traffic didn't arrive");
  expect(spoken("email")).toBe("5Email provider Under 1% of the traffic didn't arrive");
});

it("never presents a partial ranking as complete, and names what wasn't tried", async () => {
  await show("stopped");
  expect(text("status")).toBe("Stopped after 3 of 8 components: this ranking isn't complete.");
  expect(text("untried")).toContain("Order eventsEmail providerCheckout sagaInventory service");
  const view = whatBreaksViews.find((v) => v.id === "stopped")!.view;
  await show({ ...view, early: "time" } as OutageView);
  expect(text("status")).toBe("Out of time after 3 of 8 components: this ranking isn't complete.");
  await show("too-big");
  expect(text("status")).toBe("This traffic got too big to play after 1 of 8 components: this ranking isn't complete.");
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

it("offers to send traffic when nothing does, and keeps the focus on the button that stays", async () => {
  const offers = [
    { kind: "into", id: "web", name: "Web app" },
    { kind: "into", id: "jobs", name: "Jobs", within: "Night" },
  ] as const;
  const onSend = vi.fn(() => false);
  const press = (id: string) =>
    act(() => container.querySelector<HTMLElement>(`[data-testid="send-traffic-${id}"]`)!.click());
  await show({ status: "none", why: "traffic" }, { offers, onSend });
  expect(text("status")).toBe("No messages to lose yet: nothing is sending traffic.");
  expect(text("")).toContain("Send traffic into Web app");
  expect(text("")).toContain("Send traffic into Jobs, in Night");
  // Refused (a boundary is collapsed): the focus stays on the button. Once it worked, the button goes, and it moves on.
  const button = container.querySelector<HTMLElement>('[data-testid="send-traffic-jobs"]')!;
  button.focus();
  await press("jobs");
  expect(onSend).toHaveBeenCalledExactlyOnceWith(offers[1]);
  expect(document.activeElement).toBe(button);
  onSend.mockReturnValue(true);
  await press("jobs");
  expect(document.activeElement).toBe(at("run"));
  // No offer: what to do in words. Nor for a simulation's traffic, which the offer wouldn't change.
  await show({ status: "none", why: "traffic" });
  expect(text("status")).toContain("Add a source");
  await show({ status: "none", why: "traffic" }, { offers, used: "s", traffic: "s" });
  expect(container.querySelector('[data-testid="traffic-offers"]')).toBeNull();
});

it("picks other traffic, and says the result isn't for it", async () => {
  const simulations = [
    { id: "s1", title: "Rush" },
    { id: "s2", title: "Night" },
  ];
  const p = await show("complete", { simulations });
  const select = at("traffic") as HTMLSelectElement;
  await act(() => {
    select.value = "sim:s1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(p.onTraffic).toHaveBeenCalledWith("s1");
  await show("complete", { simulations, traffic: "s1" });
  expect(text("status")).toBe("This result isn't for “Rush”. Run again with this traffic.");
  await show("complete", { simulations, traffic: "s2" });
  expect(text("status")).toBe("This result isn't for “Night”. Run again with this traffic.");
  await show("complete", { simulations, traffic: null, used: "s1" });
  expect(text("status")).toBe("This result isn't for “As on the diagram”. Run again with this traffic.");
  await show("complete", { simulations, traffic: "s1", used: "s1" });
  expect(text("status")).toBe("Took down 8 components, one at a time.");
  expect(text("assumption")).toContain("5 s into “Rush”, without that simulation's own outages");
});

it("asks for other traffic only until it's picked", async () => {
  const simulations = [{ id: "s1", title: "Rush" }];
  await show("no-traffic", { simulations, traffic: "s1", used: "s1" });
  expect(text("status")).toContain("Pick other traffic.");
  await show("no-traffic", { simulations, traffic: null, used: "s1" });
  expect(text("status")).toBe("This result isn't for “As on the diagram”. Run again with this traffic.");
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
  expect(await press("ArrowUp")).toBe("checks-breaks-head-events");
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

it("lists boundaries and connections beside the components, with their own words", async () => {
  await show("whole");
  expect(text("status")).toBe("Took down 8 components, one at a time. Also tried 5 boundaries and connections.");
  const kind = (id: string) => act(() => at(`kinds-${id}`).click());
  expect(rows()[0]).toBe("orders");
  await kind("boundary");
  expect(rows()).toEqual(["a", "core"]);
  expect(text("detail-zone-a")).toContain("1,430 messages lost");
  await click("head-core");
  expect(text("detail-core")).toContain("Kept going: Email provider");
  expect(at("idle")).toBeNull();
  await kind("connection");
  // What does the same as its target's outage isn't a row of its own.
  expect(text("head-saga-to-payments")).toContain("Checkout saga → Payment service");
  expect(rows()).toHaveLength(1);
  expect(text("same")).toContain("Web → Orders database");
  expect(text("safe")).toContain("Outbox relay → Order events: OrderPlaced");
  expect(text("beyond")).toContain("9 ");
  await kind("component");
  expect(at("detail-orders")).not.toBeNull();
});

it("goes on with the rest, and says what one alone doesn't", async () => {
  const p = await show("more-stopped");
  expect(text("status")).toBe("Stopped. Every component was tried, and 1 of 5 boundaries and connections.");
  expect(text("run")).toBe("Try the rest");
  await click("run");
  expect(p.onRun).toHaveBeenCalled();
  await show("stopped");
  expect(text("run")).toBe("Try the rest");
  // Out of reach, or about something else: from the start.
  await show("too-big");
  expect(text("run")).toBe("Run again");
  await show("stale");
  expect(text("run")).toBe("Run again");
  await show("only");
  expect(text("status")).toBe("Only “Zone A” was tried.");
  expect(at("untried")).toBeNull();
  expect(text("run")).toBe("Try the rest");
  const { view } = whatBreaksViews.find((v) => v.id === "only")!;
  await show({ ...view, outcomes: [], nothing: { kind: "component", id: "replay" } } as unknown as OutageView);
  expect(text("status")).toBe("No messages reach “Replay tool” in this run, so its outage shows nothing.");
});

it("connected: names the card a component is inside of, or its boundary when its name isn't enough", async () => {
  const node = (id: string, label: string, group?: string) => ({
    ...{ id, stencil: "service.node", label, x: 0, y: 0 },
    ...(group && { group }),
  });
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const diagram: DiagramFile = {
    format: "diagrams/v1",
    title: "D",
    groups: [
      { id: "eks", label: "EKS", ...box },
      { id: "core", label: "Core", group: "eks", ...box },
      { id: "mail", label: "Mail", ...box },
    ],
    nodes: [
      node("orders", "Worker", "mail"),
      node("relay", "Worker"),
      node("payments", "PSP router", "core"),
      node("events", "Events", "mail"),
    ],
    edges: [],
  };
  let card: string | undefined = "eks";
  const editor = {
    getDiagram: () => diagram,
    summary: { cardOf: (id: string) => (id === "payments" ? card : undefined) },
  } as unknown as RowHost["editor"];
  const state = { name: () => undefined, stale: false };
  const complete = whatBreaksViews.find((v) => v.id === "complete")!.view;
  Object.assign(outageRunsOf(editor), { get: () => complete, shownStale: () => false });
  const draw = () =>
    act(() => root.render(<WhatBreaks editor={editor} state={state} reveal={vi.fn()} sweepRef={{ current: null }} />));
  await draw();
  const name = (id: string) =>
    at(`head-${id}`)
      .querySelector("bdi")!
      .textContent!.replace(/[\u2068\u2069]/g, "");
  expect(["orders", "relay", "payments", "events"].map(name)).toEqual([
    ...["Worker, in Mail", "Worker", "PSP router, in EKS", "Events"],
  ]);
  // Opened, it can be seen on the canvas.
  card = undefined;
  await draw();
  expect(name("payments")).toBe("PSP router");
});

it("connected: a boundary without a name is called one in the page's language, also after that changes", async () => {
  const diagram: DiagramFile = {
    format: "diagrams/v1",
    title: "D",
    groups: [{ id: "core", label: "", x: 0, y: 0, width: 10, height: 10 }],
    nodes: [{ id: "payments", stencil: "service.node", label: "PSP router", x: 0, y: 0, group: "core" }],
    edges: [],
  };
  const editor = { getDiagram: () => diagram, summary: { cardOf: () => "core" } } as unknown as RowHost["editor"];
  const state = { name: () => undefined, stale: false };
  const complete = whatBreaksViews.find((v) => v.id === "complete")!.view;
  Object.assign(outageRunsOf(editor), { get: () => complete, shownStale: () => false });
  const draw = () =>
    act(() => root.render(<WhatBreaks editor={editor} state={state} reveal={vi.fn()} sweepRef={{ current: null }} />));
  await draw();
  expect(text("head-payments")).toContain("PSP router, in Untitled boundary");
  const arabic = (await catalogs.ar()).default as Parameters<typeof setLocale>[1];
  try {
    await act(async () => void (await setLocale("ar", arabic)));
    await draw();
    expect(text("head-payments")).toContain("PSP router");
    expect(text("head-payments")).not.toContain("Untitled boundary");
  } finally {
    await act(async () => void (await setLocale("en")));
  }
});

it("connected: every edit counts, Undo brings the result back, and Play leaves the file alone", async () => {
  const original: DiagramFile = {
    format: "diagrams/v1",
    title: "D",
    nodes: [
      { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0, props: { ratePerSec: 5 } },
      { id: "orders", stencil: "service.node", label: "Orders", x: 200, y: 0 },
    ],
    edges: [],
  };
  const withReplicas = (replicas: number): DiagramFile => ({
    ...original,
    nodes: [original.nodes[0], { ...original.nodes[1], props: { replicas } }],
  });
  let diagram = original;
  const editor = { getDiagram: () => diagram } as RowHost["editor"];
  const sweepRef: SweepSlot = { current: null };
  const reveal = vi.fn();
  // The checks' state, as the card has it: the same object until a check of the diagram has finished.
  const state = { name: () => undefined, stale: false };
  await act(() => root.render(<WhatBreaks editor={editor} state={state} reveal={reveal} sweepRef={sweepRef} />));
  vi.useFakeTimers();
  /** An edit: the canvas says that something changed, and the card isn't rendered again for it. */
  const edit = (to: DiagramFile) =>
    act(() => {
      diagram = to;
      sweepRef.current!.changed();
      vi.advanceTimersByTime(200);
    });
  const runs = outageRunsOf(editor);
  const complete = whatBreaksViews.find((v) => v.id === "complete")!.view as Extract<OutageView, { status: "done" }>;
  let halt = vi.fn();
  // The sweep itself, without a worker: it's left running, or ended by the test.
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
  await edit(withReplicas(2));
  expect(halt).toHaveBeenCalled();
  expect(text("status")).toBe("Stopped: the diagram changed.");

  // Two more edits before the checks have caught up, then Run: it's about the last one, and goes on.
  await edit(withReplicas(3));
  await edit(withReplicas(4));
  await click("run");
  await act(() => void vi.advanceTimersByTime(1000));
  expect(text("status")).toBe("Taking components down: 0 of 1 tried…");
  // An edit during that sweep stops it too.
  await edit(withReplicas(5));
  expect(text("status")).toBe("Stopped: the diagram changed.");

  await click("run");
  await act(() => expect(sweepRef.current!.stop()).toBe(true));
  expect(sweepRef.current!.stop()).toBe(false);
  await click("run");
  await act(() => end());
  expect(rows()).toEqual(["orders"]);
  await click("head-orders");
  expect(reveal).toHaveBeenCalledWith(["orders"]);
  const edited = diagram;
  await edit(original);
  expect(text("status")).toBe("This result is from before your last edit.");
  await edit(edited);
  expect(text("status")).toBe("Took down 1 component.");

  const run = vi.spyOn(paletteHost, "runSimulation").mockReturnValue(true);
  await click("play-orders");
  const draft = run.mock.calls[0][2]!;
  expect(run.mock.calls[0][0]).toBe("outage-orders");
  expect(draft).toMatchObject({ id: "outage-orders", title: "Orders down for 10 s" });
  expect(draft.timeline).toMatchObject([
    { atMs: 5000, action: { fault: { node: "orders", down: true } } },
    { atMs: 15_000, action: { fault: { node: "orders", down: false } } },
  ]);
  expect(diagram).toBe(edited);
  // Kept from Live, it isn't replaced by the next one played.
  await edit({ ...edited, simulations: [draft] });
  expect(text("status")).toBe("Took down 1 component.");
  await click("play-orders");
  expect(run.mock.calls[1][2]).toMatchObject({ id: "outage-orders-2" });

  // Closing the card stops what plays, by itself.
  await click("run");
  await act(() => root.render(null));
  expect(halt).toHaveBeenCalled();
  expect(sweepRef.current).toBeNull();
});

it("connected: a menu's question opens its row, the canvas gets the open list, and a pick there opens the row", async () => {
  const diagram: DiagramFile = { format: "diagrams/v1", title: "D", nodes: [], edges: [] };
  const editor = { getDiagram: () => diagram } as RowHost["editor"];
  const state = { name: () => undefined, stale: false };
  const { view } = whatBreaksViews.find((v) => v.id === "whole")! as { view: Extract<OutageView, { status: "done" }> };
  const runs = outageRunsOf(editor);
  const played: unknown[] = [];
  Object.assign(runs, {
    load: () =>
      Promise.resolve({
        playOutages: (_d: DiagramFile, on: import("../outageClient").OutageEvents, options: unknown) => {
          played.push(options);
          on.plan(view.plan);
          for (const o of view.outcomes) on.outcome(o);
          on.end("complete");
          return () => {};
        },
      }),
  });
  let marks: OutageMarks | null = null;
  function Canvas() {
    marks = useOutageMarks();
    return null;
  }
  const draw = (card: boolean) =>
    act(async () =>
      root.render(
        <>
          <Canvas />
          {card && <WhatBreaks editor={editor} state={state} reveal={vi.fn()} sweepRef={{ current: null }} />}
        </>,
      ),
    );
  checksPanel.setAvailable(true);
  await act(async () => checksPanel.ask("all"));
  await draw(true);
  expect(played).toHaveLength(1);
  expect(checksPanel.asked()).toBeNull();
  expect(marks).toMatchObject({ kind: "component", open: "orders" });
  expect(marks!.marks.map((m) => [m.id, m.number, m.share.replace(/[\u2068\u2069]/g, ""), m.level])).toEqual([
    ["orders", 1, "100%", 4],
    ["relay", 2, "100%", 4],
    ["payments", 3, "40%", 2],
    ["events", 4, "", 1],
    ["email", 5, "under 1%", 1],
  ]);
  await act(() => marks!.pick("payments"));
  expect(at("head-payments").getAttribute("aria-expanded")).toBe("true");
  expect(marks!.open).toBe("payments");
  // Known already: it only shows.
  await act(async () => checksPanel.ask({ kind: "boundary", id: "core" }));
  expect(played).toHaveLength(1);
  expect(at("head-core").getAttribute("aria-expanded")).toBe("true");
  expect(marks).toMatchObject({ kind: "boundary", open: "core" });
  // A cut that costs what its target's outage does isn't in the ranking, unless it's the one that was asked about.
  await act(async () => checksPanel.ask({ kind: "connection", id: "saga-to-payments" }));
  expect(container.querySelector('[data-testid="checks-breaks-head-web-to-orders"]')).toBeNull();
  await act(async () => checksPanel.ask({ kind: "connection", id: "web-to-orders" }));
  expect(at("head-web-to-orders").getAttribute("aria-expanded")).toBe("true");
  expect(marks!.marks.map((m) => m.id)).toContain("web-to-orders");
  await act(async () => checksPanel.ask({ kind: "boundary", id: "core" }));
  // Gone with the card, and there again with it.
  await draw(false);
  expect(marks).toBeNull();
  await draw(true);
  expect(marks).toMatchObject({ kind: "boundary", open: "core" });
  checksPanel.setAvailable(false);
});
