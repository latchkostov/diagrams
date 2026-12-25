import { describe, expect, it } from "vitest";
import { validateDiagram } from "../interop/native";
import { runChecks } from "../checks";
import { buildContext } from "../checks/context";
import { requestFindings } from "../checks/requestFindings";
import { createEngine } from "../sim/engine";
import type { DiagramFile } from "../model/types";
import { PATTERNS, patternDiagram, type PatternId, type PatternShape } from "./catalog";

// What each pattern promises (docs/research/patterns.md), played and measured. The text in the drawer says no more
// than this: a pattern whose point can't be measured here isn't offered.

const SECOND = 1000;
const shape = (id: PatternId): PatternShape => PATTERNS[id];

type Act = [second: number, node: string, what: "down" | "up" | { ratePerSec: number }];

/** Plays `traffic` seconds of traffic, then a minute without any, so that what waits can finish. */
function play(d: DiagramFile, acts: Act[] = [], traffic = 50, look?: (e: ReturnType<typeof createEngine>) => void) {
  const e = createEngine({ seed: 3 });
  e.load(d);
  e.setTraffic(true);
  for (let second = 0; second < traffic + 60; second++) {
    for (const [at, node, what] of acts)
      if (at === second) {
        if (typeof what === "string") e.setNodeStatus(node, what);
        else e.setNodeProps(node, what);
      }
    if (second === traffic) e.setTraffic(false);
    e.step(SECOND);
    look?.(e);
  }
  const { nodes, inSystem } = e.snapshot();
  // Nothing is still on its way: what a node didn't handle by now, it never will.
  expect(inSystem).toBe(0);
  return nodes;
}

/** `node` is out of order from second 10 to 30. */
const outage = (node: string): Act[] => [
  [10, node, "down"],
  [30, node, "up"],
];
const spike = (node: string, from: number, to: number): Act[] => [
  [10, node, { ratePerSec: to }],
  [20, node, { ratePerSec: from }],
];

const POINTS: Record<PatternId, (d: DiagramFile) => void> = {
  "load-levelling": (d) => {
    let waiting = 0;
    let busiest = 0;
    const n = play(d, spike("shoppers", 6, 30), 50, (e) => {
      const { nodes } = e.snapshot();
      waiting = Math.max(waiting, nodes.orders.backlog);
      busiest = Math.max(busiest, nodes.provider.inFlight ?? 0);
    });
    // Five times the orders for ten seconds: they wait, the provider never has more than its two at a time, and
    // every one gets there.
    expect(n.shoppers.processed).toBeGreaterThan(500);
    expect(waiting).toBeGreaterThan(100);
    expect(busiest).toBeLessThanOrEqual(2);
    expect(n.provider.processed).toBe(n.shoppers.processed);
  },
  "dead-letter-queue": (d) => {
    const n = play(d, [
      [10, "mail", "down"],
      [20, "mail", "up"],
    ]);
    expect(n.queue.deadLettered).toBeGreaterThan(10);
    expect(n.failed.processed).toBe(n.queue.deadLettered);
    // Set aside, replayed and sent: every one, in the end.
    expect(n.mail.processed).toBe(n.shop.processed);
    expect(n.queue.dropped).toBe(0);
  },
  outbox: (d) => {
    for (const node of ["events", "relay", "billing"]) {
      const n = play(d, outage(node));
      expect(n.shoppers.failed, `orders with ${node} down`).toBe(0);
      expect(n.shoppers.latency!.p95).toBeLessThan(150);
      expect(n.billing.processed, `events with ${node} down`).toBe(n.shoppers.processed);
    }
  },
  "publish-subscribe": (d) => {
    const n = play(d, outage("email"));
    expect(n.billing.processed).toBe(n.shop.processed);
    expect(n.billing.latency!.p95).toBeLessThan(200);
    expect(n.email.processed).toBe(n.shop.processed);
    expect(n.email.latency!.p95).toBeGreaterThan(5000);
  },
  saga: (d) => {
    const n = play(d);
    expect(n.refunds.processed).toBeGreaterThan(20);
    expect(n.shipping.processed).toBeGreaterThan(100);
    expect(n.shipping.processed + n.refunds.processed).toBe(n.payments.processed);
  },
  "cache-aside": (d) => {
    const n = play(d);
    expect(n.catalog.processed).toBe(n.readers.processed);
    expect(n.database.processed).toBeLessThan(n.readers.processed / 5);
  },
  "circuit-breaker": (d) => {
    const well = play(d);
    expect(well.visitors.degraded ?? 0).toBe(0);
    const n = play(d, outage("reviews"));
    expect(n.visitors.failed).toBe(0);
    expect(n.visitors.processed).toBe(well.visitors.processed);
    expect(n.visitors.degraded).toBeGreaterThan(300);
    // Open, it doesn't even try: far fewer failed calls than pages without reviews.
    expect(n.reviews.failed).toBeLessThan(n.visitors.degraded! / 4);
    expect(n.visitors.latency!.p95).toBeLessThan(well.visitors.latency!.p95 * 1.2);
  },
  "rate-limiter": (d) => {
    const n = play(d, spike("partners", 15, 60));
    const refused = n.partners.failed;
    expect(refused).toBeGreaterThan(200);
    expect(n.api.failed).toBe(0);
    expect(n.api.processed).toBe(n.partners.processed);
    expect(n.partners.latency!.p95).toBeLessThan(800);
  },
  "autoscaled-workers": (d) => {
    const copies: number[] = [];
    const waiting: number[] = [];
    const usual = PATTERNS["autoscaled-workers"].parts.uploads.props.ratePerSec;
    const n = play(d, spike("uploads", usual, 40), 60, (e) => {
      const { nodes } = e.snapshot();
      copies.push(nodes.workers.replicas ?? 0);
      waiting.push(nodes.queue.backlog);
    });
    // One copy is enough for the traffic it starts with.
    expect(new Set(copies.slice(0, 10))).toEqual(new Set([1]));
    expect(Math.max(...waiting.slice(0, 10))).toBeLessThan(5);
    // Eight times as much: more are started, and what waited is done.
    expect(Math.max(...copies)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...waiting)).toBeGreaterThan(50);
    expect(waiting[45]).toBe(0);
    // With the usual traffic still coming in, the spare ones go again, down to one.
    expect(copies[59]).toBe(1);
    expect(n.thumbnails.processed).toBe(n.uploads.processed);
  },
  cqrs: (d) => {
    const n = play(d, outage("projection"));
    expect(n.customers.failed).toBe(0);
    expect(n.customers.latency!.p95).toBeLessThan(100);
    expect(n.projection.processed).toBe(n.shoppers.processed);
  },
  strangler: (d) => {
    const n = play(d);
    const share = n.new.processed / n.users.processed;
    expect(share).toBeGreaterThan(0.06);
    expect(share).toBeLessThan(0.14);
    expect(n.old.processed + n.new.processed).toBe(n.users.processed);
  },
  failover: (d) => {
    const n = play(d, outage("first"));
    // Only what server A was working on fails.
    expect(n.users.failed).toBeLessThan(5);
    expect(n.users.processed).toBeGreaterThan(990);
    expect(n.second.processed).toBeGreaterThan(n.first.processed * 2);
  },
};

describe.each(Object.keys(PATTERNS) as PatternId[])("%s", (id) => {
  it("is a valid diagram of three to eight parts, all of them connected", () => {
    const d = patternDiagram(id);
    expect(validateDiagram(d)).toMatchObject({ ok: true });
    expect(d.nodes.length).toBeGreaterThanOrEqual(3);
    expect(d.nodes.length).toBeLessThanOrEqual(8);
    const { starter, ender, links } = shape(id);
    const reached = new Set([starter]);
    for (let i = 0; i < d.nodes.length; i++)
      for (const l of Object.values(links)) {
        if (reached.has(l.from)) reached.add(l.to);
        if (reached.has(l.to)) reached.add(l.from);
      }
    expect(reached.size).toBe(d.nodes.length);
    // Yours takes these places: nothing goes into the caller, and nothing leaves the destination.
    expect(Object.values(links).some((l) => l.to === starter)).toBe(false);
    expect(Object.values(links).some((l) => l.from === ender)).toBe(false);
  });

  it("has nothing for Checks to say", () => {
    const d = patternDiagram(id);
    const { findings } = runChecks(d, { local: true, requests: requestFindings(buildContext(d)) });
    expect(findings.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
  });

  it("shows its point in the simulation, also in the oldest diagram it can go into", () => {
    POINTS[id](patternDiagram(id));
    POINTS[id]({ ...patternDiagram(id), planning: { revision: shape(id).since, requestRoutes: [] } });
  });
});
