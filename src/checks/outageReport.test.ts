import { describe, expect, it, vi } from "vitest";
import { whatBreaksNames, whatBreaksViews } from "../lab/whatBreaksFixture";
import type { DiagramFile } from "../model/types";
import { askOutages } from "./outageAsk";
import type { OutageEvents } from "./outageClient";
import type { OutageOutcome } from "./outagePlan";
import { OUTPUT_BUDGET, outageReport, outageSummary } from "./outageReport";
import { OutageRuns, type OutageView } from "./outageRuns";
import { endedEarly, noOutages, outageAssumption } from "./outageWords";

type Done = Extract<OutageView, { status: "done" }>;
const viewOf = (id: string) => whatBreaksViews.find((v) => v.id === id)!.view as Done;
const at = { x: 0, y: 0 };
const box = { ...at, width: 10, height: 10 };
const others = ["zone-a", "core", "saga-to-payments", "web-to-orders", "relay-to-events"];
const components = Object.entries(whatBreaksNames).filter(([id]) => !others.includes(id));
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  nodes: components.map(([id, label], i) => ({
    ...{ id, label, x: i * 200, y: 0 },
    stencil: id === "Web" ? "client.browser" : "service.node",
    ...(id === "Web" ? { props: { ratePerSec: 5 } } : {}),
  })),
  groups: [
    { id: "zone-a", label: "Zone A", ...box },
    { id: "core", label: "Payments core", ...box },
  ],
  edges: [
    { id: "saga-to-payments", from: "saga", to: "payments", kind: "sync" },
    { id: "web-to-orders", from: "Web", to: "orders" },
    { id: "relay-to-events", from: "relay", to: "events" },
  ],
  simulations: [{ id: "rush", title: "Rush hour", traffic: [] }],
};
/** Without the marks that keep names and numbers apart from right-to-left words. */
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, "");

describe("the ranking for agents", () => {
  it("marks the report incomplete when the sweep capped the eligible connections", () => {
    const whole = viewOf("whole");
    const plan = { ...whole.plan, beyond: { connections: 1, boundaries: 0 } };
    const report = outageReport(shop, { ...whole, plan }, null);
    expect(report.complete).toBe(false);
    expect(report.note).toContain("Not tried: 1");
  });

  it("lists each kind worst first, with ids to use in other tools", () => {
    const whole = viewOf("whole");
    const plan = { ...whole.plan, beyond: { connections: 0, boundaries: 0 } };
    const report = outageReport(shop, { ...whole, plan }, null);
    expect(report).toMatchObject({
      complete: true,
      summary: "Took down 8 components, one at a time. Also tried 5 boundaries and connections.",
      assumption: plain(outageAssumption(viewOf("whole").plan, null)),
      connections: [{ id: "saga-to-payments", from: "saga", to: "payments", missingPercent: 12, recoveredSec: 0.9 }],
      sameAsTarget: ["web-to-orders"],
    });
    expect(report.components![0]).toEqual({
      ...{ id: "orders", name: "Orders database", missingPercent: 100, lost: 720 },
      ...{ callersHit: ["saga"], recoveredSec: 0 },
    });
    expect(report.boundaries!.map((b) => b.id)).toEqual(["zone-a", "core"]);
    expect(report.noHarm).toEqual(expect.arrayContaining(["saga", "stock", "reviews"]));
  });

  it("notes both that messages pile up and that some are lost with nothing down", () => {
    const { note } = outageReport(shop, viewOf("piles-up"), null);
    expect(note).toContain("these percentages are rough");
    expect(note).toContain("loses messages even with nothing down");
  });

  it("says which of three things it knows of the recovery, and calls none harmless that it can't tell of", () => {
    const whole = viewOf("whole");
    const saga = (recoveredMs: OutageOutcome["recoveredMs"]) => {
      const outcomes = [{ ...whole.outcomes.find((o) => o.node === "saga")!, waiting: 4, recoveredMs }];
      const report = outageReport(shop, { ...whole, outcomes }, null);
      const row = report.components?.find((c) => c.id === "saga");
      return [row?.recoveredSec, row?.heldUp, !!report.noHarm?.includes("saga")];
    };
    expect(saga(5000)).toEqual([undefined, undefined, true]);
    expect(saga(null)).toEqual([null, 4, false]);
    expect(saga("unknown")).toEqual(["unknown", 4, false]);
  });

  it("says it isn't complete in the card's words, and names what wasn't tried", () => {
    for (const early of ["stop", "time", "tooBig"] as const)
      for (const id of ["stopped", "more-stopped"]) {
        const view = { ...viewOf(id), early };
        const report = outageReport(shop, view, null);
        expect(report.complete, `${early} ${id}`).toBe(false);
        expect(report.summary).toBe(plain(endedEarly(view)));
        expect(report.notTried!.length).toBeGreaterThan(0);
      }
    expect(outageSummary(viewOf("nothing"))).toBe(
      "Took down 2 components, one at a time: nothing was lost, and everything caught up.",
    );
    const only = viewOf("only");
    expect(outageReport(shop, only, null)).toMatchObject({ summary: "Only “Zone A” was tried.", complete: false });
    const extra = ["other", "another"].map((node) => ({ ...only.outcomes[0], node }));
    expect(plain(endedEarly({ ...only, outcomes: extra }))).toContain("2 of 15 tried");
    const nothing = { ...only, outcomes: [], nothing: { kind: "component", id: "replay" } } as Done;
    const name = () => "Replay tool";
    expect(outageReport(shop, nothing, null).summary).toBe(plain(endedEarly(nothing, name)));
    expect(endedEarly({ ...nothing, early: undefined }, name)).toBe(endedEarly(nothing, name));
  });

  it("is the same whichever worker was first", () => {
    const view = viewOf("whole");
    const text = JSON.stringify(outageReport(shop, view, null));
    expect(JSON.stringify(outageReport(shop, { ...view, outcomes: [...view.outcomes].reverse() }, null))).toBe(text);
  });

  it("stays within the size of a reply, whatever the diagram holds, and says how much it left out", () => {
    const view = viewOf("whole");
    const long = "A very long name, ".repeat(40);
    for (const [size, id] of [
      [300, (i: number) => `n${i}`],
      [300, (i: number) => `${i}-${"x".repeat(300)}`],
      [40, (i: number) => `${i}-${"y".repeat(95)}`],
    ] as const) {
      const ids = Array.from({ length: size }, (_, i) => id(i));
      const outcomes = ids.map((node, i): OutageOutcome => ({
        ...view.outcomes[0],
        ...{ node, missing: 100 - (i % 90), callers: ids.slice(0, 50), failed: [long, long, long] },
      }));
      const plan = { ...view.plan, candidates: [...ids, ...ids.map((id) => `z${id}`)] };
      const d = { ...shop, nodes: ids.map((id) => ({ id, stencil: "service.node", label: long, ...at })) };
      const report = outageReport(d, { ...view, plan, outcomes, early: "time" }, long);
      expect(JSON.stringify(report).length).toBeLessThanOrEqual(OUTPUT_BUDGET);
      expect(report.more).toMatch(/^Left out for size: /);
      expect(report.complete).toBe(false);
    }
    const report = outageReport(shop, view, null);
    expect(JSON.stringify(report).length).toBeLessThanOrEqual(OUTPUT_BUDGET);
  });
});

describe("asking for it", () => {
  function setup() {
    let on!: OutageEvents;
    const halt = vi.fn();
    const play = vi.fn((_d: DiagramFile, events: OutageEvents, _o?: unknown) => {
      on = events;
      return halt;
    });
    const runs = new OutageRuns(() => Promise.resolve({ playOutages: play } as never));
    return { runs, play, halt, on: () => on };
  }

  it("uses the diagram's own traffic, or the simulation that's named, and tries only what's asked for", async () => {
    const view = viewOf("whole");
    const ask = async (input: { simulation?: string; target?: string }, d = shop) => {
      const s = setup();
      const asked = askOutages(d, input, s.runs);
      await vi.waitFor(() => expect(s.play).toHaveBeenCalled());
      s.on().plan(view.plan);
      for (const o of view.outcomes) s.on().outcome(o);
      s.on().end("complete");
      return { options: s.play.mock.lastCall![2], ...(await asked) };
    };
    expect((await ask({})).options).toEqual({});
    const named = await ask({ simulation: "rush HOUR" });
    expect(named.options).toEqual({ simulation: "rush" });
    expect(named.reply).toMatchObject({ assumption: expect.stringContaining("5 s into “Rush hour”, without") });
    expect(named.isStale(shop)).toBe(false);
    expect(named.isStale({ ...shop, nodes: shop.nodes.slice(1) })).toBe(true);
    const silent = { ...shop, nodes: shop.nodes.map((n) => ({ ...n, props: {} })) };
    const quiet = { ...silent, nodes: silent.nodes.filter((n) => n.id !== "Web") };
    expect((await ask({}, quiet)).options).toEqual({ simulation: "rush" });
    for (const [target, only] of [
      ["Orders database", { kind: "component", id: "orders" }],
      ["zone-a", { kind: "boundary", id: "zone-a" }],
      ["web-to-orders", { kind: "connection", id: "web-to-orders" }],
    ] as const)
      expect((await ask({ target })).options).toEqual({ only });
  });

  it("refuses what it can't try before it plays anything", async () => {
    const { runs, play } = setup();
    await expect(askOutages(shop, { target: "Web" }, runs)).rejects.toThrow("isn't taken down");
    const d: DiagramFile = {
      ...shop,
      nodes: [...shop.nodes, { ...at, id: "watcher", label: "Monitor", stencil: "grafana" }],
      edges: [
        ...shop.edges,
        { id: "watch", from: "orders", to: "watcher", relation: "flow" },
        { id: "config", from: "orders", to: "payments", relation: "config" },
        { id: "blocked", from: "orders", to: "payments", props: { deny: true } },
        { id: "dead", from: "orders", to: "payments", props: { dlq: true } },
      ],
    };
    d.annotations = [{ ...box, id: "note", kind: "note", text: "Annotation" }];
    await expect(askOutages(d, { target: "note" }, runs)).rejects.toThrow("Choose a component");
    await expect(askOutages(d, { simulation: "Night", signal: AbortSignal.abort() }, runs)).rejects.toThrow(
      "cancelled",
    );
    for (const target of ["watcher", "watch", "config", "blocked", "dead"])
      await expect(askOutages(d, { target }, runs)).rejects.toThrow("isn't taken down");
    await expect(askOutages(shop, { target: "no such thing" }, runs)).rejects.toThrow("Unknown reference");
    await expect(askOutages(shop, { simulation: "Night" }, runs)).rejects.toThrow('Saved: "rush"');
    expect(play).not.toHaveBeenCalled();
  });

  it("stops at once when it's cancelled", async () => {
    const { runs, play, halt } = setup();
    const controller = new AbortController();
    const asked = askOutages(shop, { signal: controller.signal }, runs);
    await vi.waitFor(() => expect(play).toHaveBeenCalled());
    controller.abort();
    await expect(asked).rejects.toThrow("The call was cancelled.");
    expect(halt).toHaveBeenCalled();
    await expect(askOutages(shop, { signal: controller.signal }, setup().runs)).rejects.toThrow("cancelled");
  });

  it("says why there's nothing to rank, in the card's words", async () => {
    for (const [why, simulation] of [
      ["traffic"],
      ["traffic", "rush"],
      ["tooBig"],
      ["failed"],
      ["unsupported"],
    ] as const) {
      const s = setup();
      const asked = askOutages(shop, { simulation }, s.runs);
      await vi.waitFor(() => expect(s.play).toHaveBeenCalled());
      s.on().end(why);
      expect((await asked).reply).toEqual({ ok: false, error: noOutages(why, !!simulation) });
    }
  });
});
