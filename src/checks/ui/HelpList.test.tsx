// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import { commentsPanel } from "../../canvas/comments/panel";
import { whatHelpsViews } from "../../lab/whatHelpsFixture";
import type { DiagramFile } from "../../model/types";
import { edge, node } from "../../test/outages";
import type { HelpBefore } from "../helpPlan";
import type { HelpEvents } from "../helpClient";
import type { OutageOutcome } from "../outagePlan";
import { HelpList, HelpListView, type HelpListProps, type HelpListViewProps } from "./HelpList";
import { WhatHelps } from "./WhatHelps";

const asked = vi.hoisted(() => ({ on: [] as unknown[], stop: vi.fn(), edited: vi.fn() }));
vi.mock("../helpClient", () => ({
  askHelp: (_diagram: unknown, on: unknown) => {
    asked.on.push(on);
    return asked.stop;
  },
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const at = (id: string) => find(`checks-help-${id}`)!;
const text = (id: string) => at(id).textContent!.replace(/[\u2066-\u2069]/g, "");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  asked.on.length = 0;
  asked.stop.mockClear();
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  commentsPanel.sync(false);
  vi.unstubAllGlobals();
});

const show = async (state: string, over: Partial<HelpListViewProps> = {}) => {
  const { view, trouble, stale = false } = whatHelpsViews[state];
  const p: HelpListViewProps = {
    view,
    trouble,
    stale,
    onTry: vi.fn(),
    onRun: vi.fn(),
    onStop: vi.fn(),
    ...over,
  };
  await act(() => root.render(<HelpListView {...p} />));
  return p;
};

it("shows every result in the fixed order, the ones that made it worse too, with what each gives up", async () => {
  await show("complete");
  const order = [...at("rows").children].map((li) => li.getAttribute("data-testid")!.split("-").at(-1));
  expect(order).toEqual(["timeout", "retry", "breaker", "fallback", "replicas"]);
  expect(text("result-timeout")).toBe("no clear difference");
  expect(text("result-retry")).toBe("33% → 20%");
  expect(text("result-breaker")).toBe("33% → 36%");
  expect(text("result-replicas")).toBe("too big to play");
  expect(text("back-breaker")).toBe("Back to normal: at once → after 5 s");
  expect(text("runs-retry")).toBe("8 runs: 31% to 33% without it, 15% to 20% with it");
  for (const kind of order) expect(text(`gives-${kind}`)).not.toBe("");
  expect(text("gives-retry")).toContain("the same one can arrive twice");
  expect(text("left-set-retry")).toBe("Not on the calls from Admin: set already");
  // The same component's other call gets them, so its name alone would say the opposite of what was done.
  expect(text("left-unsafe-retry")).toBe(
    "Not on the calls from Admin (POST /orders): these requests aren't safe to repeat",
  );
  // On all of them, which the row above names.
  expect(find("checks-help-left-set-breaker")).toBeNull();
  expect(text("untried")).toContain("Queue limit: set already");
});

it("always says apart how many answers were stand-ins", async () => {
  await show("complete");
  expect(text("result-fallback")).toBe("33% → 0%");
  expect(text("stand-ins-fallback")).toBe("240 answers were stand-ins");
  expect(text("met-0-fallback")).toBe("Expectation met with this change: Every order is confirmed");
  expect(find("checks-help-stand-ins-retry")).toBeNull();
});

it("says a result as a sentence to a screen reader, and names the change on its button", async () => {
  await show("complete");
  const row = at("row-breaker");
  expect(at("result-breaker").getAttribute("aria-hidden")).toBe("true");
  expect(row.querySelector(".sr-only")!.textContent!.replace(/[\u2066-\u2069]/g, "")).toBe(
    ": 36% of the traffic didn't arrive, up from 33%",
  );
  expect(at("try-breaker").getAttribute("aria-label")).toBe("Try it: Circuit breaker");
});

it("stays readable without Try it for somebody who may only look", async () => {
  await show("complete", { onTry: undefined });
  expect(text("result-retry")).toBe("33% → 20%");
  expect(container.querySelector('[data-testid^="checks-help-try-"]')).toBeNull();
});

it("out of date, Try it does nothing and keeps the focus", async () => {
  const p = await show("stale");
  const button = at("try-retry") as HTMLButtonElement;
  button.focus();
  await act(async () => button.click());
  expect(p.onTry).not.toHaveBeenCalled();
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(button);
  expect(text("status")).toContain("From before your last edit");
});

it("says how far it got, with Stop and Try the rest, and names what wasn't tried", async () => {
  const p = await show("running");
  expect(text("status")).toBe("Trying one change at a time: 2 of 5…");
  await act(async () => at("stop").click());
  expect(p.onStop).toHaveBeenCalled();
  const q = await show("time");
  expect(text("status")).toBe("Out of time after 2 of 5 changes.");
  expect(text("untried")).toContain("Circuit breaker");
  await act(async () => at("rest").click());
  expect(q.onRun).toHaveBeenCalled();
  await show("tooBig");
  expect(text("status")).toBe("This traffic is too big to play here.");
  expect(find("checks-help-rest")).toBeNull();
  await show("nothing");
  expect(text("status")).toContain("There is nothing to try");
});

it("hands the focus on when Stop goes because everything was tried", async () => {
  await show("running");
  at("stop").focus();
  await show("complete");
  expect(document.activeElement).toBe(at("status"));
});

const row = (over: Partial<OutageOutcome> = {}) =>
  ({ node: "db", missing: 33, fallback: [], failed: [], recoveredMs: 0, ...over }) as unknown as OutageOutcome;
const measured: HelpBefore = { share: 33, there: 200, recoveredMs: 0, standIns: {}, places: {}, expectations: [] };
const diagram: DiagramFile = {
  format: "diagrams/v2",
  title: "T",
  planning: { revision: "p4-w4" },
  nodes: [node("api", "service.node"), node("db", "postgres")],
  edges: [edge("api", "db")],
} as never;
const editor = {
  getDiagram: () => diagram,
  applyDiagram: (...args: unknown[]) => (asked.edited(...args), { hasChanges: true }),
} as unknown as EditorApi;
const host = (over: Partial<HelpListProps> = {}): HelpListProps => ({
  editor,
  outcome: row(),
  traffic: null,
  stale: false,
  isStale: () => false,
  stopRef: { current: null },
  ...over,
});

it("starts when it opens, stops when it closes, and goes on when it opens again", async () => {
  const p = host();
  const render = (open: boolean) => act(() => root.render(open ? <HelpList {...p} /> : null));
  await render(true);
  expect(asked.on).toHaveLength(1);
  await render(false);
  expect(asked.stop).toHaveBeenCalledTimes(1);
  await render(true);
  expect(asked.on).toHaveLength(2);
  // Stopped on purpose, it waits to be asked.
  await act(async () => void p.stopRef.current!());
  await render(false);
  await render(true);
  expect(asked.on).toHaveLength(2);
  expect(text("status")).toBe("Stopped before anything was tried.");
});

it("an edit stops it, and only somebody who may edit gets Try it", async () => {
  const p = host();
  await act(() => root.render(<HelpList {...p} />));
  const change = { kind: "breaker" as const, edits: [{ id: "api-db", props: { caller: { breaker: {} } } }] };
  const on = asked.on[0] as HelpEvents;
  await act(() => {
    on.step({ kind: "choice", choice: { changes: [change], skipped: [] }, watchedMs: 15_000 });
    for (const run of [0, 1]) on.step({ kind: "before", run, outcome: measured });
    for (const run of [0, 1]) on.step({ kind: "after", change: "breaker", run, outcome: measured });
  });
  expect(find("checks-help-try-breaker")).toBeNull();
  await act(() => commentsPanel.sync(true, "d", true));
  await act(async () => at("try-breaker").click());
  expect(asked.edited.mock.calls[0][0].edges[0].props).toEqual({ caller: { breaker: {} } });
  await act(() => root.render(<HelpList {...p} stale />));
  expect(asked.stop).toHaveBeenCalled();
});

it("keeps the names of the calls it played, and doesn't read the diagram again to show them", async () => {
  const ids = Array.from({ length: 101 }, (_, i) => `c${i}`);
  let now = {
    ...diagram,
    nodes: [...ids.map((id) => node(id, "service.node")), node("db", "postgres")],
    edges: ids.map((id) => edge(id, "db")),
  } as DiagramFile;
  const getDiagram = vi.fn(() => now);
  const p = host({ editor: { ...editor, getDiagram } });
  await act(() => root.render(<HelpList {...p} />));
  const change = {
    kind: "breaker" as const,
    edits: [{ id: "c100-db", props: {} }],
    left: [{ why: "set" as const, edges: ids.slice(0, 100).map((id) => `${id}-db`) }],
  };
  const on = asked.on[0] as HelpEvents;
  await act(() => {
    on.step({ kind: "choice", choice: { changes: [change], skipped: [] }, watchedMs: 15_000 });
    for (const run of [0, 1]) on.step({ kind: "before", run, outcome: measured });
    for (const run of [0, 1]) on.step({ kind: "after", change: "breaker", run, outcome: measured });
    on.end("complete");
  });
  const said = "Not on the calls from c0, c1, c2, c3, c4, c5, and 94 more: set already";
  expect(text("left-set-breaker")).toBe(said);
  now = { ...now, nodes: now.nodes.slice(-1), edges: [] };
  getDiagram.mockClear();
  await act(() => root.render(<HelpList {...p} stale isStale={() => true} />));
  expect(text("left-set-breaker")).toBe(said);
  expect(getDiagram).not.toHaveBeenCalled();
});

it("opened while the ranking is out of date, it starts once an Undo makes that current again", async () => {
  const p = host({ stale: true, isStale: () => true });
  await act(() => root.render(<HelpList {...p} />));
  expect(asked.on).toHaveLength(0);
  expect(text("status")).toContain("From before your last edit");
  expect(find("checks-help-stop")).toBeNull();
  await act(() => root.render(<HelpList {...p} stale={false} isStale={() => false} />));
  expect(asked.on).toHaveLength(1);
  expect(text("status")).toBe("Replaying this outage…");
  await act(async () => at("stop").click());
  expect(asked.stop).toHaveBeenCalledTimes(1);
  expect(text("status")).toBe("Stopped before anything was tried.");
});

it("opened just after an edit, before the ranking knows, it doesn't say it's playing, and can be started", async () => {
  let edited = true;
  const p = host({ isStale: () => edited });
  await act(() => root.render(<HelpList {...p} />));
  expect(asked.on).toHaveLength(0);
  expect(at("status").textContent).not.toContain("Replaying");
  edited = false;
  await act(async () => at("rest").click());
  expect(asked.on).toHaveLength(1);
  expect(text("status")).toBe("Replaying this outage…");
});

it("says that a share couldn't be measured, and what runs when the simulation has another capacity", async () => {
  await show("unmeasured");
  expect(text("result-fallback")).toBe("the share couldn't be measured");
  expect(at("row-fallback").querySelector(".sr-only")!.textContent).toBe(": the share couldn't be measured");
  expect(text("stand-ins-fallback")).toBe("240 answers were stand-ins");
  expect(text("row-replicas")).toContain("Replicas set to 3 (2 run in this simulation)");
});

it("is offered for a component or a call with a share of the traffic to win back, and for nothing else", async () => {
  const offered = async (o: OutageOutcome, stale = false, id = "db", on = editor) => {
    await act(() => root.render(<WhatHelps {...host({ outcome: o, stale, editor: on })} />));
    return find(`checks-breaks-help-${id}`) as HTMLButtonElement | null;
  };
  expect((await offered(row()))!.disabled).toBe(false);
  expect((await offered(row(), true))!.disabled).toBe(true);
  for (const o of [
    row({ missing: 0 }),
    row({ missing: 0.4 }),
    row({ missing: null }),
    row({ boundary: { down: ["db"], keeps: [] } }),
    row({ missing: 0, node: "api-db", connection: { from: "api", to: "db" } }),
  ])
    expect(await offered(o)).toBeNull();
  const cut = row({ node: "api-db", connection: { from: "api", to: "db" } });
  expect(await offered(cut, false, "api-db")).not.toBeNull();
  // Nobody waits for an answer there, so there is no call to change.
  const passedOn = { ...diagram, edges: [edge("api", "db", "async")] };
  const edited = { ...editor, getDiagram: () => passedOn };
  expect(await offered(cut, false, "api-db", edited)).toBeNull();
  // Results that are open stay to read when the connection becomes one.
  const button = (await offered(cut, false, "api-db"))!;
  await act(async () => button.click());
  expect((await offered(cut, true, "api-db", edited))!.getAttribute("aria-expanded")).toBe("true");
  await act(async () => find("checks-breaks-help-api-db")!.click());
  expect(await offered(cut, true, "api-db", edited)).toBeNull();
});

it("plays a slowdown of the same component when asked, and keeps both results", async () => {
  const p = host();
  await act(() => root.render(<HelpList {...p} />));
  const change = { kind: "breaker" as const, edits: [{ id: "api-db", props: {} }] };
  const choice = { kind: "choice" as const, choice: { changes: [change], skipped: [] }, watchedMs: 15_000 };
  await act(() => (asked.on[0] as HelpEvents).step(choice));
  await act(async () => at("trouble-slow").click());
  expect(asked.stop).toHaveBeenCalledTimes(1);
  expect(asked.on).toHaveLength(2);
  const on = asked.on[1] as HelpEvents;
  const slow = { ...measured, share: 44, recoveredMs: null };
  await act(() => {
    on.step(choice);
    on.step({ kind: "before", run: 0, outcome: slow });
    // The first run leaves no room for a difference, so it's the only one.
    on.step({ kind: "after", change: "breaker", run: 0, outcome: slow });
    on.end("complete");
  });
  expect(text("status")).toBe("Tried 1 change.");
  expect(text("did")).toContain(
    "44% of the traffic hadn't arrived by the end of the run. Back to normal: not within 15 s.",
  );
  expect(text("result-breaker")).toBe("no clear difference");
  // The outage was stopped by the switch, so it goes on by itself.
  await act(async () => at("trouble-down").click());
  expect(asked.on).toHaveLength(3);
  expect(find("checks-help-did")).toBeNull();
  await act(async () => at("trouble-slow").click());
  expect(asked.on).toHaveLength(3);
  expect(text("result-breaker")).toBe("no clear difference");
});

it("has no such choice for a cut connection", async () => {
  await act(() =>
    root.render(<HelpList {...host({ outcome: row({ node: "api-db", connection: { from: "api", to: "db" } }) })} />),
  );
  expect(asked.on).toHaveLength(1);
  expect(find("checks-help-trouble-slow")).toBeNull();
  expect(container.textContent).toContain("on this one connection");
});

it("says between which percentages the runs of a slowdown were, and what each change gives up there", async () => {
  await show("slow");
  expect(text("result-replicas")).toBe("44% → 13%");
  expect(text("runs-replicas")).toBe("8 runs: 43% to 45% without it, 12% to 14% with it");
  expect(text("result-timeout")).toBe("no clear difference");
  expect(text("runs-timeout")).toBe("2 runs: 44% to 45% without it, 41% to 52% with it");
  expect(text("gives-replicas")).toContain("slows all replicas");
  expect(text("gives-timeout")).not.toContain("refuses calls");
});
