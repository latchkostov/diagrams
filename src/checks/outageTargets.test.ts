import { describe, expect, it } from "vitest";
import type { DiagramFile, DiagramNode } from "../model/types";
import { edge, fast, node, sweep } from "../test/outages";
import { MOST, outageSimulation, targetKey, targetOf, targetsOf } from "./outagePlan";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import { watch } from "./outageDamage";
import { STEP } from "../sim/timing";
import type { SweepOptions } from "./outageSweep";

// What breaks first, for whole boundaries and single connections: which are tried, what goes down with them, and that
// what's measured is what Play opens. The numbers are checked against ordinary runs in outageTargets.heavy.test.ts.

const inside = (group: string, n: DiagramNode): DiagramNode => ({ ...n, group });
const box = (id: string, group?: string) => ({
  id,
  label: id,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  ...(group && { group }),
});
const all = (d: DiagramFile, opts: SweepOptions = {}) => sweep(d, { componentsOnly: false, ...opts });
const file = (d: Partial<DiagramFile>): DiagramFile => ({
  format: "diagrams/v1",
  title: "Shop",
  nodes: [],
  edges: [],
  ...d,
});

/** A small shop: a payment part that has its own service, store and scheduler, and calls somebody else's API. */
const shop = () =>
  file({
    nodes: [
      node("web", "client.browser", { ratePerSec: 20 }),
      node("api", "service.node", fast),
      inside("pay", node("payments", "service.node", fast)),
      inside("pay", node("ledger", "postgres")),
      inside("pay", node("psp", "stripe")),
      inside("pay", node("nightly", "client.browser", { ratePerSec: 2 })),
      node("orders", "postgres"),
    ],
    edges: [
      edge("web", "api"),
      edge("api", "payments"),
      edge("payments", "ledger"),
      edge("payments", "psp"),
      edge("nightly", "payments"),
      edge("api", "orders"),
    ],
    groups: [box("pay")],
  });

describe("what a sweep tries besides components", () => {
  it("takes a boundary down with what is yours in it, and says what keeps going", () => {
    const s = all(shop());
    expect(s.plan.boundaries).toEqual(["pay"]);
    expect(s.by("pay").boundary).toEqual({ down: ["payments", "ledger"], keeps: ["psp", "nightly"] });
    expect(targetOf(s.by("pay"))).toEqual({ kind: "boundary", id: "pay" });
    // Its scheduler still sends, so what it sends is lost too: all of its own traffic and all of the shop's.
    expect(s.by("pay").callers.sort()).toEqual(["api", "nightly"]);
    expect(s.by("pay").missing).toBeGreaterThan(s.by("ledger").missing!);
  });

  it("goes down by the boundary's own fault, unless something in it keeps going", () => {
    const s = all(shop());
    const faults = (id: string) =>
      outageSimulation(s.plan, s.by(id)).timeline!.map(({ atMs, action }) => [
        atMs - s.plan.startMs,
        action.do === "fault" && action.fault,
      ]);
    expect(faults("pay")).toEqual([
      [0, { kind: "node", node: "payments", down: true }],
      [0, { kind: "node", node: "ledger", down: true }],
      [10_000, { kind: "node", node: "payments", down: false }],
      [10_000, { kind: "node", node: "ledger", down: false }],
    ]);
    const own = shop();
    own.nodes = own.nodes.filter((n) => !["psp", "nightly"].includes(n.id));
    own.edges = own.edges.filter((e) => own.nodes.some((n) => n.id === e.from) && own.nodes.some((n) => n.id === e.to));
    const { plan, by } = all(own);
    expect(outageSimulation(plan, by("pay")).timeline!.map((x) => x.action)).toEqual([
      { do: "fault", fault: { kind: "boundary", boundary: "pay", down: true }, drill: "zone-outage" },
      { do: "fault", fault: { kind: "boundary", boundary: "pay", down: false }, drill: "zone-outage" },
    ]);
  });

  it("asks what happens without somebody else's services when a boundary holds nothing else", () => {
    const d = shop();
    d.nodes = d.nodes.map((n) => ({ ...n, group: n.id === "psp" ? "out" : undefined }));
    d.nodes.push(inside("out", node("mail", "sendgrid")));
    d.edges.push(edge("api", "mail"));
    d.groups = [box("out")];
    const s = all(d);
    expect(s.by("out").boundary).toEqual({ down: ["psp", "mail"], keeps: [] });
  });

  it("a monitor in a boundary does not protect the only service in it", () => {
    const d = shop();
    d.nodes.push(inside("out", node("monitor", "grafana")));
    d.nodes.find((n) => n.id === "psp")!.group = "out";
    d.groups!.push(box("out"));
    const only = { kind: "boundary", id: "out" } as const;
    expect(all(d, { only }).by("out").boundary).toEqual({ down: ["psp"], keeps: ["monitor"] });
  });

  it("leaves out boundaries that say nothing new", () => {
    const d = shop();
    d.nodes = d.nodes.map((n) =>
      n.id === "orders" ? inside("one", n) : n.id === "web" ? n : inside(n.group ?? "all", n),
    );
    // "outer" holds what "pay" does, "one" has a single component, "all" has everything.
    d.groups = [box("all"), box("outer", "all"), box("pay", "outer"), box("one", "all"), box("empty")];
    const s = all(d);
    expect(s.plan.boundaries).toEqual(["pay"]);
    // Asked for by name, each can still be tried.
    expect(all(d, { only: { kind: "boundary", id: "one" } }).outcomes).toMatchObject([
      { node: "one", missing: s.by("orders").missing, lost: s.by("orders").lost },
    ]);
    expect(all(d, { only: { kind: "boundary", id: "all" } }).outcomes[0].missing).toBe(100);
    expect(all(d, { only: { kind: "boundary", id: "empty" } })).toMatchObject({ outcomes: [], end: "complete" });
  });

  it("cuts a connection where that isn't simply its target's outage", () => {
    // Two ways into the store; one way into everything else, and nobody waits.
    const d = shop();
    d.edges.push(edge("payments", "orders"));
    const s = all(d);
    expect(s.plan.connections.sort()).toEqual(["api-orders", "api-payments", "nightly-payments", "payments-orders"]);
    expect(s.by("payments-orders")).toMatchObject({
      connection: { from: "payments", to: "orders" },
      callers: ["payments"],
    });
    expect(outageSimulation(s.plan, s.by("api-orders")).timeline!.map((x) => x.action)).toEqual([
      { do: "fault", fault: { kind: "link", edge: "api-orders", cut: true } },
      { do: "fault", fault: { kind: "link", edge: "api-orders", cut: false } },
    ]);
    // Cut, a part of the store's traffic; down, all of it.
    expect(s.by("api-orders").lost).toBeLessThan(s.by("orders").lost);
  });

  it("cuts the only way in when a caller waits: no answer is worse than being refused", () => {
    const d = shop();
    d.planning = { revision: "p4-w3" };
    d.nodes = d.nodes.filter((n) => n.id !== "nightly");
    d.edges = d.edges.filter((e) => e.from !== "nightly");
    d.nodes = d.nodes.map((n) => (n.id === "api" ? { ...n, props: { latencyMs: 10, concurrency: 4 } } : n));
    const s = all(d);
    expect(s.plan.connections).toContain("api-orders");
    // Refused at once, the callers carry on when the store is back. Waiting without a limit, they never do.
    expect(s.by("orders").recoveredMs).toBe(0);
    expect(s.by("api-orders").recoveredMs).toBeNull();
    expect(s.by("api-orders").waiting).toBeGreaterThan(100);
  });

  it("counts a request sent before a cut if the answer would cross during it", () => {
    const d = file({
      planning: { revision: "p4-w3" },
      nodes: [
        node("web", "client.browser"),
        node("api", "service.node", fast),
        node("db", "postgres", { latencyMs: 3000, jitter: 0 }),
      ],
      edges: [edge("web", "api", "async"), edge("api", "db", "sync")],
    });
    const ctx = buildContext(d);
    const traffic = [{ id: "burst", node: "web", shape: { kind: "burst" as const, count: 1, atMs: 4000 } }];
    const sim = { id: "s", title: "Before the cut", durationMs: 30000, traffic };
    const observe = (cut: number) => {
      const watched = watch(ctx, arrivalsOf(ctx, sim), sim, cut, ctx.topology.edges);
      for (let ms = STEP; ms <= 10000; ms += STEP) {
        watched.run.step(STEP);
        watched.read(ms);
      }
      return watched.account().ways.get("api-db")!.met[0];
    };
    expect(observe(5000)).toBe(3); // Already waiting for an answer when the cut started.
    expect(observe(9000)).toBe(2);
  });

  it("can probe a slow component or its boundary before the first request finishes", () => {
    const slow = inside("zone", node("db", "postgres", { latencyMs: 45000, jitter: 0 }));
    const d = file({
      nodes: [node("web", "client.browser", { ratePerSec: 10 }), slow],
      groups: [box("zone")],
      edges: [edge("web", "db", "async")],
    });
    for (const only of [
      { kind: "component", id: "db" },
      { kind: "boundary", id: "zone" },
      { kind: "connection", id: "web-db" },
    ] as const) {
      const result = all(d, { only });
      expect(result.end).toBe("complete");
      expect(result.outcomes.map(targetOf)).toEqual([only]);
    }
    d.nodes.push(node("api", "service.node", fast));
    d.edges = [edge("web", "api", "async"), edge("api", "db", "async")];
    expect(all(d, { only: { kind: "component", id: "db" } }).outcomes).toMatchObject([{ node: "db" }]);
  });

  it("never cuts what carries no message, nor what only feeds monitoring", () => {
    const d = shop();
    d.nodes.push(node("grafana", "grafana"), node("unused", "service.node"));
    d.edges.push(
      edge("api", "grafana", "async"),
      edge("payments", "grafana", "async"),
      { ...edge("api", "ledger"), relation: "config" },
      { ...edge("unused", "orders") },
    );
    const { plan } = all(d);
    expect(plan.connections).not.toContain("api-grafana");
    expect(plan.connections).not.toContain("api-ledger");
    expect(plan.connections).not.toContain("unused-orders");
    expect(all(d, { only: { kind: "connection", id: "unused-orders" } }).outcomes).toEqual([]);
  });

  it("tries the busiest, and says how many it left out", () => {
    const d = shop();
    for (let i = 0; i < MOST; i++) {
      d.nodes.push(node(`s${i}`, "service.node", fast));
      d.edges.push(edge("api", `s${i}`), edge(`s${i}`, "orders"));
    }
    const { plan } = all(d, { only: { kind: "component", id: "api" } });
    expect(plan.connections).toHaveLength(MOST);
    // Fourteen ways into two shared targets, and one into the payments beside the scheduler's.
    expect(plan.beyond).toEqual({ boundaries: 0, connections: MOST + 3 - MOST });
  });
});

describe("a part of a sweep", () => {
  it("tries only what is asked for, with the same numbers", () => {
    const d = shop();
    const whole = all(d);
    for (const target of [
      { kind: "component", id: "api" },
      { kind: "boundary", id: "pay" },
      { kind: "connection", id: "api-payments" },
    ] as const) {
      const one = all(d, { only: target });
      expect(one.plan).toEqual(whole.plan);
      expect(one.outcomes).toEqual([whole.by(target.id)]);
    }
  });

  it("goes on where another stopped, however the rest is shared out", () => {
    const d = shop();
    const whole = all(d);
    const done = targetsOf(whole.plan).slice(0, 2).map(targetKey);
    const rest = [0, 1].flatMap((part) => all(d, { done, part, of: 2 }).outcomes);
    const by = (a: { node: string }, b: { node: string }) => (a.node < b.node ? -1 : 1);
    expect(rest.sort(by)).toEqual(whole.outcomes.slice(2).sort(by));
  });

  it("is the same for components with and without the rest", () => {
    const d = shop();
    const { candidates } = all(d).plan;
    expect(sweep(d).outcomes).toEqual(all(d).outcomes.slice(0, candidates.length));
  });
});

describe("a call that a limit turned away", () => {
  /** Two regions; without one, the other gets all the calls, more than its limit lets in. */
  const limited = (fallback: boolean) =>
    file({
      planning: { revision: "p4-w3" },
      nodes: [
        node("web", "client.browser", { ratePerSec: 40 }),
        node("page", "service.node", { latencyMs: 10, concurrency: 100 }),
        node("lb", "haproxy", { healthChecks: true }),
        ...["one", "two"].map((id) =>
          node(id, "service.node", { latencyMs: 100, concurrency: 3, queue: { limit: 1 }, jitter: 0 }),
        ),
      ],
      edges: [
        edge("web", "page"),
        edge("page", "lb", "sync", { caller: { deadlineMs: 2000, ...(fallback && { fallback }) } }),
        edge("lb", "one"),
        edge("lb", "two"),
      ],
    });

  it("is harm when nobody answered for it, and none when the caller's fallback did", () => {
    const [without, answered] = [false, true].map((fallback) => sweep(limited(fallback)).by("one"));
    expect(without.refused).toBeGreaterThan(20);
    expect(answered).toMatchObject({ refused: 0, lost: 0, missing: 0 });
    expect(answered.fallback).toEqual([{ node: "page", requests: expect.any(Number) }]);
    expect(answered.fallback[0].requests).toBeGreaterThan(20);
  });
});
