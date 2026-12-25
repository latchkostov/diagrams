import { describe, expect, it } from "vitest";
import { fromFlow, toFlow } from "../canvas/convert";
import { runChecks } from "../checks";
import { buildContext } from "../checks/context";
import { requestFindings } from "../checks/requestFindings";
import { validateDiagram } from "../interop/native";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { createEngine } from "../sim/engine";
import type { PatternId } from "./catalog";
import { placePattern, type PatternTarget } from "./place";

// What a person does: a small diagram of their own with traffic, and a pattern joined to it. Each one has the problem
// first, then doesn't. The patterns by themselves are played in ./patterns.play.test.ts.

const node = (id: string, x: number, stencil: string, props: Record<string, unknown> = {}): DiagramNode => ({
  ...{ id, stencil, label: id, x, y: 0, props },
});
const people = (ratePerSec: number) => node("People", 0, "client.browser", { ratePerSec });
const service = (id: string, x: number, props: Record<string, unknown> = {}) =>
  node(id, x, "generic.service", { concurrency: 40, latencyMs: 30, jitter: 0, ...props });
const link = (from: string, to: string, kind: "sync" | "async", over: Partial<DiagramEdge> = {}): DiagramEdge => ({
  ...{ id: `${from}-${to}`, from, to, kind, ...over },
});
const diagram = (nodes: DiagramNode[], edges: DiagramEdge[]): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p4-w3", requestRoutes: [] },
  title: "Yours",
  nodes,
  edges,
});

function join(d: DiagramFile, id: PatternId, to: PatternTarget) {
  const { nodes, edges, meta } = toFlow(d);
  const placed = placePattern(
    id,
    {
      ...{ nodes, edges, meta, nodeSize: { width: 220, height: 72 }, obstacles: [] },
      viewCenter: () => ({ x: 0, y: 0 }),
      allocateId: (base, taken) => {
        let i = 1;
        while (taken.has(`${base}-${i}`)) i++;
        return `${base}-${i}`;
      },
    },
    to,
  );
  const after = fromFlow(placed.meta ?? meta, placed.nodes, placed.edges);
  expect(validateDiagram(after)).toMatchObject({ ok: true });
  expect(placed.join, "joined").toBeDefined();
  // What's yours has the settings it had.
  for (const n of d.nodes) expect(after.nodes.find((x) => x.id === n.id)).toEqual(n);
  // And Checks has nothing to say that it didn't say before.
  const found = (x: DiagramFile) =>
    runChecks(x, { local: true, requests: requestFindings(buildContext(x)) }).findings.map((f) => f.rule);
  const before = found(d);
  expect(found(after).filter((rule) => !before.includes(rule))).toEqual([]);
  return { d: after, part: (name: string) => placed.parts.get(name)! };
}

/** Fifty seconds of traffic, with `down` out of order from second 10 to 30, then a minute without. */
function play(d: DiagramFile, down?: string) {
  const e = createEngine({ seed: 3 });
  e.load(d);
  e.setTraffic(true);
  e.step(10_000);
  if (down) e.setNodeStatus(down, "down");
  e.step(20_000);
  if (down) e.setNodeStatus(down, "up");
  e.step(20_000);
  e.setTraffic(false);
  e.step(60_000);
  const { nodes, inSystem } = e.snapshot();
  expect(inSystem).toBe(0);
  return nodes;
}

describe("circuit breaker", () => {
  const shop = (billing: Record<string, unknown> = {}, call: Partial<DiagramEdge> = {}) =>
    diagram(
      [people(20), service("Checkout", 400), service("Billing", 800, billing)],
      [link("People", "Checkout", "sync"), link("Checkout", "Billing", "sync", { label: "Charge", ...call })],
    );

  it.each([
    ["", {}],
    [", with a timeout of its own", { props: { caller: { wait: "blocking", deadlineMs: 800 } } }],
  ])("on Checkout → Billing: Checkout goes on while Billing is down%s", (_name, call) => {
    const before = shop({}, call as Partial<DiagramEdge>);
    expect(play(before, "Billing").People.failed).toBeGreaterThan(300);
    const { d } = join(before, "circuit-breaker", { into: "Checkout-Billing" });
    expect(d.nodes).toHaveLength(3);
    expect(d.edges).toHaveLength(2);
    const n = play(d, "Billing");
    expect(n.People.failed).toBe(0);
    expect(n.People.degraded).toBeGreaterThan(300);
    // It stops calling: far fewer failed calls than answers from the fallback.
    expect(n.Billing.failed).toBeLessThan(n.People.degraded! / 4);
    // And calls again afterwards.
    expect(n.Billing.processed).toBeGreaterThan(400);
  });

  it("doesn't cut off an answer that takes long and always has", () => {
    const { d } = join(shop({ latencyMs: 900 }), "circuit-breaker", { into: "Checkout-Billing" });
    const n = play(d);
    expect(n.People.degraded ?? 0).toBe(0);
    expect(n.Billing.processed).toBe(n.People.processed);
  });

  it("on a gateway's own call, too", () => {
    const d = shop();
    d.nodes[1] = node("Checkout", 400, "generic.adc", { latencyMs: 5 });
    const joined = join(d, "circuit-breaker", { into: "Checkout-Billing" }).d;
    expect(joined.nodes).toHaveLength(3);
    expect(play(d, "Billing").People.failed).toBeGreaterThan(300);
    expect(play(joined, "Billing").People.failed).toBe(0);
  });

  it("on Checkout: it can do without what is added", () => {
    const { d, part } = join(shop(), "circuit-breaker", { after: "Checkout" });
    expect(d.nodes).toHaveLength(4);
    const n = play(d, part("reviews"));
    expect(n.People.failed).toBe(0);
    expect(n.People.degraded).toBeGreaterThan(300);
  });
});

describe("cache-aside", () => {
  const shop = () =>
    diagram(
      [people(100), service("Orders", 400), node("Orders database", 800, "generic.database", { latencyMs: 60 })],
      [link("People", "Orders", "sync"), link("Orders", "Orders database", "sync")],
    );

  it("on Orders → Orders database: fewer than one read in five gets to it", () => {
    const well = play(shop());
    expect(well["Orders database"].processed).toBe(well.People.processed);
    const { d, part } = join(shop(), "cache-aside", { into: "Orders-Orders database" });
    expect(d.nodes).toHaveLength(4);
    expect(d.edges).toHaveLength(3);
    const n = play(d);
    expect(n.People.failed).toBe(0);
    expect(n.Orders.processed).toBe(n.People.processed);
    expect(n[part("cache")].processed).toBe(n.People.processed);
    expect(n["Orders database"].processed).toBeLessThan(n.People.processed / 5);
  });

  it("on Orders: the cache and a database are its own", () => {
    const d = shop();
    d.nodes.pop();
    d.edges.pop();
    const { d: joined, part } = join(d, "cache-aside", { after: "Orders" });
    const n = play(joined);
    expect(n[part("database")].processed).toBeLessThan(n.People.processed / 5);
  });
});

describe("outbox", () => {
  const shop = (kind: "sync" | "async") =>
    diagram(
      [people(5), service("Orders", 400), service("Billing", 800)],
      [link("People", "Orders", "sync"), link("Orders", "Billing", kind, { label: "Order placed" })],
    );

  it.each(["async", "sync"] as const)("on Orders → Billing (%s): the broker is down, every event arrives", (kind) => {
    const { d, part } = join(shop(kind), "outbox", { into: "Orders-Billing" });
    expect(d.nodes).toHaveLength(7);
    for (const down of [part("events"), part("relay"), "Billing"]) {
      const n = play(d, down);
      expect(n.People.failed, `orders with ${down} down`).toBe(0);
      expect(n.Billing.processed, `events with ${down} down`).toBe(n.People.processed);
      expect(n.People.processed).toBeGreaterThan(240);
    }
  });

  it("on Orders → your own topic: it loses events, and then it doesn't", () => {
    const before = diagram(
      [people(5), service("Orders", 400), node("Order events", 800, "generic.topic"), service("Billing", 1200)],
      [
        link("People", "Orders", "sync"),
        link("Orders", "Order events", "async", { label: "Order placed" }),
        link("Order events", "Billing", "async"),
      ],
    );
    const lost = play(before, "Order events");
    expect(lost.Billing.processed).toBeLessThan(lost.People.processed - 50);
    const { d, part } = join(before, "outbox", { into: "Orders-Order events" });
    // A database, the outbox and the relay: one topic is enough, and Billing hears of it from yours.
    expect(d.nodes).toHaveLength(7);
    expect(d.edges.find((e) => e.id === "Orders-Order events")).toMatchObject({ from: part("relay"), kind: "sync" });
    const n = play(d, "Order events");
    expect(n.People.failed).toBe(0);
    expect(n.Billing.processed).toBe(n.People.processed);
  });

  it("on Orders → its database: that is where the outbox is", () => {
    const before = diagram(
      [people(5), service("Orders", 400), node("Orders database", 800, "generic.database")],
      [link("People", "Orders", "sync"), link("Orders", "Orders database", "sync")],
    );
    const { d, part } = join(before, "outbox", { into: "Orders-Orders database" });
    expect(d.edges.filter((e) => e.from === "Orders")).toEqual(before.edges.slice(1));
    const n = play(d, part("events"));
    expect(n.People.failed).toBe(0);
    expect(n[part("billing")].processed).toBe(n.People.processed);
  });
});

it("separate read model on Orders → its database: reading goes on while the view's builder is down", () => {
  const before = diagram(
    [people(5), service("Orders", 400), node("Orders database", 800, "generic.database")],
    [link("People", "Orders", "sync"), link("Orders", "Orders database", "sync")],
  );
  for (const to of [{ into: "Orders-Orders database" }, { after: "Orders" }]) {
    const { d, part } = join(before, "cqrs", to);
    const n = play(d, part("projection"));
    expect(n[part("customers")].failed).toBe(0);
    expect(n[part("projection")].processed).toBe(n.People.processed);
  }
});
