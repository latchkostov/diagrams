// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { snapshotContinuity } from "../../live/snapshotContinuity";
import { currentHealth } from "../../live/healthWindow";
import { LiveController } from "../../live/controller";
import type { SlowFrame } from "../../live/slowmo/script";
import type { DiagramFile } from "../../model/types";
import { isDependency } from "../../model/relations";
import { loadScaling } from "../../sim/scalingBridge";
import type { SimSnapshot } from "../../sim/types";
import { realSnapshot } from "../../sim/units";
import { toFlow } from "../convert";
import { describe as describeBy } from "./describe";
import { drawnKey, liveSummary, summaryRun, SummaryRun } from "./live";
import { collapseAll, createProjection } from "./project";
import { insides } from "./trouble";

const example = (id: string) => JSON.parse(readFileSync(`src/examples/${id}.json`, "utf8")) as DiagramFile;
const EXAMPLES = ["black-friday-commerce", "payments-ledger", "delivery-dispatch", "aws-serverless-orders"];

const summarize = (d: DiagramFile, collapsed?: string[]) => {
  const { nodes, edges } = toFlow(d);
  const summary = createProjection()(nodes, edges, new Set(collapsed ?? collapseAll(nodes)))!;
  const seen = new SummaryRun();
  seen.show(nodes, edges);
  const live = liveSummary(summary, seen);
  return { nodes, edges, summary, seen, live };
};
const draw = (live: ReturnType<typeof liveSummary>, snap: SimSnapshot) =>
  live.run(snap, realSnapshot(snap), currentHealth, snapshotContinuity);

/** A shop: orders come in, a part of its own takes the payments, and mail goes out twice. */
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", x: 300, y: 0, width: 1700, height: 500 },
    { id: "pay", label: "Payments", group: "orders", x: 800, y: 80, width: 1100, height: 300 },
    { id: "mail", label: "Mail", x: 2300, y: 0, width: 700, height: 500 },
  ],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200, props: { ratePerSec: 20 } },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "bank", stencil: "service.node", label: "Bank", x: 900, y: 200, group: "pay" },
    { id: "books", stencil: "postgres", label: "Books", x: 1500, y: 200, group: "pay" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "Log", x: 2400, y: 300, group: "mail" },
  ],
  edges: [
    { id: "w-a", from: "web", to: "api" },
    { id: "a-b", from: "api", to: "bank" },
    { id: "b-b", from: "bank", to: "books" },
    { id: "a-s", from: "api", to: "sender" },
    { id: "b-l", from: "bank", to: "log" },
  ],
};
const LINE = "rolled:group:orders>group:mail:async";

const run = (d: DiagramFile, ms: number, each?: (c: LiveController) => void) => {
  const c = new LiveController(d, { seed: 7 });
  c.setTraffic(true);
  c.setPlaying(true);
  for (let t = 0; t < ms; t += 50) {
    c.advance(50);
    c.publish();
    each?.(c);
  }
  return c;
};

describe("the run as drawn", () => {
  it.each(EXAMPLES)("%s: messages ride drawn lines only, the way the line points", (id) => {
    const d = example(id);
    const { summary, live } = summarize(d);
    const lines = new Map(summary.edges.map((e) => [e.id, e]));
    let moving = 0;
    const c = run(d, 6_000, (c) => {
      const from = c.snapshot();
      const drawn = draw(live, from);
      for (const p of drawn.particles) expect(lines.has(p.edgeId), p.edgeId).toBe(true);
      const outside = from.particles.filter((p) => summary.drawnAs.has(p.edgeId));
      expect(drawn.particles.map((p) => p.id)).toEqual(outside.map((p) => p.id));
      moving += outside.length;
    });
    c.dispose();
    expect(moving).toBeGreaterThan(0);
    // A line that points both ways would need its messages turned round: only dependencies do, and they carry none.
    const place = (id: string) => live.at([id])[0];
    for (const e of d.edges) {
      const line = lines.get(summary.drawnAs.get(e.id) ?? "");
      if (!line || isDependency(e)) continue;
      expect([line.source, line.target], e.id).toEqual([place(e.from), place(e.to)]);
      expect(line.data?.mutual).toBeUndefined();
    }
  });

  it("says nothing of a card's trouble while hushed, and the same as before afterwards", () => {
    const { live, seen } = summarize(shop, ["orders", "mail"]);
    const c = run(shop, 1_000);
    draw(live, c.snapshot());
    const trouble = { text: "Bank is down" } as NonNullable<ReturnType<typeof live.trouble>>;
    seen.trouble = new Map([["orders", trouble]]);
    const told = vi.fn();
    live.subscribe(told);
    live.hush(true);
    expect(live.trouble("orders")).toBeUndefined();
    live.hush(false);
    expect(live.trouble("orders")).toBe(trouble);
    expect(told).toHaveBeenCalledTimes(2);
    // Live that ends during a picture doesn't leave the next one hushed.
    live.hush(true);
    seen.clear();
    seen.trouble = new Map([["orders", trouble]]);
    expect(live.trouble("orders")).toBe(trouble);
    c.dispose();
  });

  it("adds up a line's deliveries, and leaves the run itself alone", () => {
    const { live } = summarize(shop, ["orders", "mail"]);
    const c = run(shop, 5_000);
    const snap = c.snapshot();
    const before = JSON.stringify(snap);
    const drawn = draw(live, snap);
    expect(drawn.edges[LINE].delivered).toBe(snap.edges["a-s"].delivered + snap.edges["b-l"].delivered);
    expect(drawn.edges[LINE].delivered).toBeGreaterThan(0);
    expect(Object.keys(drawn.edges).sort()).toEqual([LINE, "w-a"].sort());
    expect(drawn.edges["w-a"]).toBe(snap.edges["w-a"]);
    // The card has its parts' losses. They aren't drawn, so they aren't in what is drawn.
    expect(drawn.nodes["group:orders"].failed).toBe(snap.nodes.api.failed + snap.nodes.bank.failed);
    expect(Object.keys(drawn.nodes).sort()).toEqual(["group:mail", "group:orders", "web"]);
    expect(drawn.nodes.web).toBe(snap.nodes.web);
    expect(JSON.stringify(snap)).toBe(before);
    expect(draw(live, snap)).toBe(drawn);
  });

  it("draws nothing of a deployment inside a collapsed boundary but the losses on its card", async () => {
    await loadScaling();
    const { live } = summarize(shop, ["orders", "mail"]);
    const c = new LiveController(shop, { seed: 7 });
    c.setTraffic(true);
    c.setPlaying(true);
    c.setFault({ kind: "deploy", node: "bank", strategy: "all-at-once", rate: 1, startMs: 1000 });
    let gap = false;
    for (let t = 0; t < 4_000; t += 50) {
      c.advance(50);
      const snap = c.snapshot();
      gap ||= snap.nodes.bank.status === "down";
      const drawn = draw(live, snap);
      expect(Object.keys(drawn.nodes).sort()).toEqual(["group:mail", "group:orders", "web"]);
      expect(drawn.nodes["group:orders"]).toMatchObject({ role: "none", status: "up" });
      expect(drawn.nodes["group:orders"].rollout).toBeUndefined();
    }
    expect(gap).toBe(true);
    const snap = c.snapshot();
    expect(snap.nodes.bank.rollout).toBeDefined();
    expect(draw(live, snap).nodes["group:orders"].failed).toBe(snap.nodes.api.failed + snap.nodes.bank.failed);
    expect(snap.nodes.bank.failed).toBeGreaterThan(0);
    c.dispose();
  });

  it("tells one stretch of a run from the next, as the run does", () => {
    const { live } = summarize(shop, ["orders", "mail"]);
    const c = run(shop, 1_000);
    const one = draw(live, c.snapshot());
    c.advance(50);
    const two = draw(live, c.snapshot());
    expect(snapshotContinuity.get(two)).toBe(snapshotContinuity.get(one));
    c.restart();
    expect(snapshotContinuity.get(draw(live, c.snapshot()))).not.toBe(snapshotContinuity.get(one));
  });

  it("keeps what Live has when nothing is drawn differently", () => {
    const { nodes, edges } = toFlow(shop);
    const project = createProjection();
    const key = (n: typeof nodes, ids: string[]) => drawnKey(project(n, edges, new Set(ids))!);
    const renamed = nodes.map((n) => (n.id === "api" ? { ...n, data: { ...n.data, label: "Front" } } : n));
    expect(key(renamed as typeof nodes, ["orders", "mail"])).toBe(key(nodes, ["orders", "mail"]));
    expect(key(nodes, ["orders"])).not.toBe(key(nodes, ["orders", "mail"]));
  });

  it("shows a line as cut when everything on it is", () => {
    const { live } = summarize(shop, ["orders", "mail"]);
    const at = (...edges: string[]) => {
      const snap = {
        ...run(shop, 100).snapshot(),
        faults: edges.map((edge) => ({ kind: "link" as const, edge, cut: true })),
      };
      return draw(live, snap).faults;
    };
    expect(at("a-s")).toEqual([]);
    expect(at("a-s", "b-l")).toEqual([{ kind: "link", edge: LINE, cut: true }]);
    expect(at("w-a")).toEqual([{ kind: "link", edge: "w-a", cut: true }]);
  });

  it("puts what Live points at on the card, once", () => {
    const { live } = summarize(shop, ["orders", "mail"]);
    expect(live.at(["web", "api", "bank", "log"])).toEqual(["web", "group:orders", "group:mail"]);
    expect(live.at(live.at(["api"]))).toEqual(["group:orders"]);
    const spot = live.spot({ nodes: new Set(["api", "bank"]), edges: new Set(["a-b", "a-s"]), kind: "trace" });
    expect([...spot!.nodes]).toEqual(["group:orders"]);
    expect([...spot!.edges]).toEqual([LINE]);
    expect(live.spot(null)).toBeNull();
  });

  it("draws a slow-motion hop inside a card as words and work on the card", () => {
    const { live } = summarize(shop, ["orders", "mail"]);
    const dot = { msg: 1, kind: "message" as const, color: "#123456", scale: 1, alpha: 1, trail: true };
    const frame: SlowFrame = {
      ...{ t: 0, real: 0, activeRows: [], moving: 1, travelling: true, beat: 0, done: false },
      dots: [
        { ...dot, key: "in", edge: "a-b", progress: 0.5 },
        { ...dot, key: "out", edge: "b-l", progress: 0.5 },
        { ...dot, key: "waits", anchor: { edge: "b-l", end: 0 } },
        { ...dot, key: "waits in", anchor: { edge: "a-b", end: 1 } },
      ],
      rings: [{ node: "bank", progress: 1, color: "#123456", tone: "plain", alpha: 1 } as never],
      flashes: [{ node: "books", color: "#123456", age: 0, kind: "write" }],
      queues: [{ anchor: { edge: "a-b", end: 1 }, color: "#123456", alpha: 1 }],
      lit: [
        { edge: "a-b", color: "#123456", alpha: 1 },
        { edge: "b-l", color: "#123456", alpha: 1 },
      ],
      landings: [{ edge: "a-b", end: 1, color: "#123456", age: 0 }],
      captions: [
        {
          key: "1",
          text: "OrderPlaced",
          tone: "plain",
          priority: 1,
          color: "#123456",
          edge: "a-b",
          progress: 0.5,
        } as never,
        { key: "2", text: "Log · 3 ms", tone: "plain", priority: 1, color: "#123456", node: "log" } as never,
      ],
      visited: [
        { node: "api", real: 1 },
        { node: "bank", real: 9 },
      ],
      frontier: ["bank", "log"],
    };
    const drawn = live.slow(frame)!;
    expect(drawn.dots.map((d) => [d.key, d.edge ?? d.anchor?.edge])).toEqual([
      ["out", LINE],
      ["waits", LINE],
    ]);
    expect(drawn.rings[0].node).toBe("group:orders");
    expect(drawn.flashes[0].node).toBe("group:orders");
    expect([drawn.queues, drawn.landings]).toEqual([[], []]);
    expect(drawn.lit.map((l) => l.edge)).toEqual([LINE]);
    expect(drawn.captions.map((c) => [c.text, c.node, c.edge])).toEqual([
      ["OrderPlaced", "group:orders", undefined],
      ["Log · 3 ms", "group:mail", undefined],
    ]);
    expect(drawn.visited).toEqual([{ node: "group:orders", real: 9 }]);
    expect(drawn.frontier).toEqual(["group:orders", "group:mail"]);
    // The same frame again is the same drawing: a paused replay paints nothing.
    expect(live.slow(frame)).toBe(drawn);
    expect(live.slow(null)).toBeNull();
  });
});

describe("what a run has shown", () => {
  const at = (time: number, bank: object = {}) =>
    ({
      ...{ units: "real", time, edges: {} },
      nodes: Object.fromEntries(shop.nodes.map((n) => [n.id, { status: "up", ...(n.id === "bank" ? bank : {}) }])),
    }) as never;
  const down = { status: "down" };
  const inside = (d: ReturnType<typeof summarize>) => insides(d.nodes, d.summary);

  it("gives a card the same trouble while it reads the same, so it isn't drawn again", () => {
    const shown = summarize(shop, ["orders", "mail"]);
    const cards = inside(shown);
    const { seen } = shown;
    const heard = vi.fn();
    seen.subscribe(heard);
    seen.observe(at(100, down), currentHealth, "run", () => cards);
    const first = seen.trouble.get("orders");
    expect(first?.text).toBe("Bank is down");
    seen.observe(at(200, down), currentHealth, "run", () => cards);
    expect(seen.trouble.get("orders")).toBe(first);
    expect(heard).toHaveBeenCalledOnce();
    seen.observe(at(300), currentHealth, "run", () => cards);
    expect(seen.trouble.get("orders")?.text).toBe("Bank is recovering");
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("reads a paused run again for a boundary that is collapsed now", () => {
    const [mail, both] = [summarize(shop, ["mail"]), summarize(shop, ["orders", "mail"])].map(inside);
    const seen = new SummaryRun();
    const paused = at(100, down);
    seen.observe(paused, currentHealth, "run", () => mail);
    expect(seen.trouble.size).toBe(0);
    seen.observe(paused, currentHealth, "run", () => both);
    expect(seen.trouble.get("orders")?.text).toBe("Bank is down");
  });

  it("belongs to its canvas, so opening the last card doesn't forget an outage", () => {
    const [one, two] = [{}, {}];
    expect(summaryRun(one)).toBe(summaryRun(one));
    expect(summaryRun(one)).not.toBe(summaryRun(two));
  });
});

it("describes an element next to what others say of it", () => {
  const el = document.createElement("div");
  el.setAttribute("aria-describedby", "flow");
  const quiet = describeBy(el, "trouble");
  expect(el.getAttribute("aria-describedby")).toBe("trouble flow");
  // Someone else's comes while ours is there, and stays when ours goes.
  el.setAttribute("aria-describedby", "trouble flow tip");
  quiet();
  expect(el.getAttribute("aria-describedby")).toBe("flow tip");
  const again = describeBy(el, "trouble");
  el.setAttribute("aria-describedby", "trouble");
  again();
  expect(el.hasAttribute("aria-describedby")).toBe(false);
});

describe("a line's rate", () => {
  it("counts every attempt on its connections over the last ten seconds, in real messages", () => {
    const { seen } = summarize(shop, ["orders", "mail"]);
    const none = { parts: [], names: new Map(), within: () => false };
    const inside = () => none;
    const at = (time: number, a: number, b: number) =>
      seen.observe(
        { units: "real", time, nodes: {}, edges: { "a-s": { delivered: a }, "b-l": { delivered: b } } } as never,
        currentHealth,
        "run",
        inside,
      );
    at(0, 0, 0);
    expect(seen.rate(["a-s", "b-l"])).toBeUndefined();
    at(2_000, 20, 10);
    expect(seen.rate(["a-s", "b-l"])).toBe(15);
    for (let s = 3; s <= 20; s++) at(s * 1000, 20 + s, 10);
    // The burst is older than ten seconds by now.
    expect(seen.rate(["a-s", "b-l"])).toBe(1);
    const heard = vi.fn();
    seen.subscribe(heard);
    seen.clear();
    expect(heard).toHaveBeenCalled();
    expect(seen.rate(["a-s", "b-l"])).toBeUndefined();
  });

  it("is what the connections carried, in a real run", () => {
    const { live } = summarize(shop, ["orders", "mail"]);
    const c = run(shop, 12_000, (c) =>
      live.run(c.snapshot(), c.getState().snapshot, currentHealth, snapshotContinuity),
    );
    const real = c.getState().snapshot;
    const sinceStart = ((real.edges["a-s"].delivered + real.edges["b-l"].delivered) * 1000) / real.time;
    expect(live.rate(LINE)! / sinceStart).toBeGreaterThan(0.8);
    expect(live.rate(LINE)! / sinceStart).toBeLessThan(1.3);
  });
});
