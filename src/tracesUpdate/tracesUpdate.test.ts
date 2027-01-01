import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { estimateCardSize } from "../canvas/nodes/size";
import { LIMITS, parseNative, serializeNative } from "../interop/native";
import { importTraces } from "../interop/traces/import";
import { readTraces } from "../interop/traces/graph";
import { SHOP, systemTraces, type Call, type TracedSystem } from "../lab/systemTraces";
import { otlp } from "../test/traceFixtures";
import { prng } from "../lab/generators";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { matchParts, overlap, type Choice } from "./match";
import { applyComparison, applyRows, pickedOf, picksOf, planUpdate, tick, touch, type Plan, type Row } from "./plan";

// Newer traces of made-up systems on diagrams that exist (docs/research/traces-update.md).

const text = (o: Partial<TracedSystem> = {}) => [{ name: "traces.json", text: systemTraces({ entry: SHOP, ...o }) }];
/** Each file is made and read once. */
const once = <A, R>(make: (a: A) => R) => {
  const made = new Map<string, R>();
  return (a: A): R => {
    const key = JSON.stringify(a);
    if (!made.has(key)) made.set(key, make(a));
    return made.get(key)!;
  };
};
const readOnce = once((o: Partial<TracedSystem>) => readTraces(text(o)));
const graphOf = (o: Partial<TracedSystem> = {}) => readOnce(o);
const imported = (files: { name: string; text: string }[]): DiagramFile => {
  const outcome = importTraces(files);
  if (outcome.ok !== true) throw new Error("not imported");
  return outcome.diagram;
};
const drawnOnce = once(() => imported(text()));
const drawn = () => structuredClone(drawnOnce(0));
const changedShop = (change: (shop: Call, call: (to: string) => Call) => void): Call => {
  const shop = structuredClone(SHOP);
  const find = (c: Call, to: string): Call | undefined =>
    c.to === to ? c : c.calls?.map((x) => find(x, to)).find((x) => x);
  change(shop, (to) => find(shop, to)!);
  return shop;
};
const compare = (d: DiagramFile, o: Partial<TracedSystem> = {}, choices?: Map<string, Choice>) => {
  const graph = graphOf(o);
  const matching = matchParts(d, graph, choices);
  const plan = planUpdate(d, graph, matching);
  const take = (rows: readonly Row[]) => applyRows(d, graph, rows);
  const picked = picksOf(plan.rows);
  return { graph, matching, plan, take, usual: () => take(plan.rows.filter((r) => picked.has(r.key))) };
};
const keys = (plan: Plan, group?: string) => plan.rows.filter((r) => !group || r.group === group).map((r) => r.key);
const row = (plan: Plan, key: string) => plan.rows.find((r) => r.key === key)!;
const words = (r: Row) => r.entry.lines.map((l) => `${l.setting}: ${l.before ?? ""} > ${l.after ?? ""}`);
const node = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id)!;
const matchedTo = (m: ReturnType<typeof matchParts>, label: string) => {
  const found = m.parts.filter((p) => p.label === label).map((p) => m.of.get(p.key)!);
  return found.map((x) => (x.is === "matched" ? x.node : x.is));
};
const boxOf = (n: DiagramNode) => ({ x: n.x, y: n.y, ...estimateCardSize(n.label, n.sublabel) });
const overlaps = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The shop as someone would draw it, without having seen a trace. */
const byHand = (): DiagramFile => {
  const at = (id: string, stencil: string, label: string, x: number, y: number, props?: DiagramNode["props"]) => ({
    id,
    stencil,
    label,
    x,
    y,
    ...(props ? { props } : {}),
  });
  const flow = (id: string, from: string, to: string): DiagramEdge => ({ id, from, to, kind: "sync" });
  return {
    format: "diagrams/v1",
    title: "Our shop",
    nodes: [
      at("n1", "client.user", "Shoppers", 0, 200, { ratePerSec: 5 }),
      at("n2", "generic.service", "Storefront", 300, 200, { latencyMs: 100 }),
      at("n3", "generic.service", "Catalog Service", 600, 100),
      at("n4", "generic.service", "orders_v2", 600, 300),
      at("n5", "generic.service", "PaymentsService", 900, 300),
      at("n6", "redis.cache", "Redis", 900, 0),
      at("n7", "postgres", "Orders DB", 900, 450),
      at("n8", "generic.external-api", "Stripe", 1200, 300),
      at("n9", "generic.service", "Warehouse", 600, 600),
    ],
    edges: [
      flow("a", "n1", "n2"),
      flow("b", "n2", "n3"),
      flow("c", "n2", "n4"),
      flow("d", "n4", "n5"),
      flow("e", "n3", "n6"),
      flow("f", "n4", "n7"),
      flow("g", "n5", "n8"),
      flow("h", "n4", "n9"),
    ],
  };
};

describe("the same system", () => {
  const FIXTURES = join(process.cwd(), "tests", "fixtures", "imports", "traces");
  it.each(["collector.jsonl", "shop.jaeger.json", "shop.otlp.json", "shop.tempo.json", "shop.zipkin.json"])(
    "%s again changes nothing",
    (name) => {
      const files = [{ name, text: readFileSync(join(FIXTURES, name), "utf8") }];
      const d = imported(files);
      const graph = readTraces(files);
      const matching = matchParts(d, graph);
      expect(matching.parts.every((p) => matching.of.get(p.key)!.is === "matched")).toBe(true);
      expect(planUpdate(d, graph, matching).rows).toEqual([]);
      expect(applyRows(d, graph, [])).toEqual(d);
    },
  );

  it("another sample of it differs only by chance, and nothing is ticked", () => {
    const { plan } = compare(drawn(), { seed: 2 });
    expect(new Set(plan.rows.map((r) => r.group))).toEqual(new Set(["close"]));
    expect(picksOf(plan.rows).size).toBe(0);
  });

  it("too few requests change nothing, however far apart, and say so by their count", () => {
    const entry = changedShop((_, call) => (call("catalog").ms = 200));
    const { plan } = compare(drawn(), { seed: 3, entry, requests: 30 });
    const catalog = row(plan, "close:nodes:catalog");
    expect(catalog).toMatchObject({ group: "close", on: false, calls: 30, before: 1200 });
    expect(keys(plan, "measured")).toEqual([]);
  });

  it("what was taken over isn't offered again", () => {
    const entry = changedShop((shop, call) => {
      call("catalog").ms = 60;
      shop.calls!.push({ to: "reviews", ms: 9, calls: [{ to: "mongodb", db: "reviews", ms: 3 }] });
    });
    const o = { seed: 3, entry };
    const first = compare(drawn(), o);
    const next = first.take(first.plan.rows);
    expect(keys(compare(next, o).plan)).toEqual([]);
  });
});

describe("a changed system", () => {
  const entry = changedShop((shop, call) => {
    call("catalog").ms = 60;
    call("catalog").calls!.shift();
    call("orders").fails = 0.2;
    shop.calls!.push({ to: "reviews", ms: 9, calls: [{ to: "mongodb", db: "reviews", ms: 3 }] });
  });
  const found = compare(drawn(), { seed: 3, entry, requests: 2400 });

  it("lists what's new, what moved and what the file doesn't mention", () => {
    expect(keys(found.plan, "new").sort()).toEqual([
      "new:edges:reviews-reviews-database",
      "new:edges:storefront-reviews",
      "new:nodes:reviews",
      "new:nodes:reviews-database",
    ]);
    expect(words(row(found.plan, "measured:nodes:catalog"))).toContain("Latency: 20.6 ms > 60 ms");
    expect(words(row(found.plan, "measured:nodes:users"))).toEqual(["Rate: 20/s > 40/s"]);
    expect(row(found.plan, "measured:nodes:users")).toMatchObject({ calls: 2400, before: 1200, on: true });
    expect(keys(found.plan, "unseen")).toEqual(["unseen:nodes:stock"]);
    expect(row(found.plan, "unseen:nodes:stock")).toMatchObject({ on: false, entry: { status: "unseen" } });
  });

  it("takes over by default all but the removal, and moves and covers nothing", () => {
    const before = drawn();
    const after = found.usual();
    for (const n of before.nodes) expect(node(after, n.id)).toMatchObject({ x: n.x, y: n.y, label: n.label });
    expect(after.nodes).toHaveLength(before.nodes.length + 2);
    const boxes = after.nodes.map(boxOf);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    expect(node(after, "reviews").x).toBeGreaterThan(node(after, "storefront").x);
    expect(node(after, "catalog").props).toMatchObject({
      latencyMs: 60,
      // Its jitter still rests on the first file.
      traced: { calls: 1200, set: { latencyMs: 60, jitter: 0.2 } },
    });
    expect(after.description).toMatch(
      /^Updated from 2,400 traces .* covering 60 seconds\. Rates allow for sampling\.$/,
    );
    expect(parseNative(serializeNative(after))).toMatchObject({ ok: true });
  });

  it("removes only what's ticked, with its connections", () => {
    const after = found.take([row(found.plan, "unseen:nodes:stock")]);
    const before = drawn();
    expect(after.nodes).toHaveLength(before.nodes.length - 1);
    expect(after.edges.filter((e) => e.to === "stock")).toEqual([]);
    // Nothing was measured: the numbers are still the first file's.
    expect(after.description).toBe(before.description);
  });

  it("ticks a connection's ends with it, and unticks it with them", () => {
    const { rows } = found.plan;
    const one = tick(rows, new Set(), ["new:edges:reviews-reviews-database"], true);
    expect([...one].sort()).toEqual([
      "new:edges:reviews-reviews-database",
      "new:nodes:reviews",
      "new:nodes:reviews-database",
    ]);
    expect([...tick(rows, one, ["new:nodes:reviews"], false)]).toEqual(["new:nodes:reviews-database"]);
  });

  it("refuses stale selections if a collaborator claims a new id or edits a measured value", () => {
    const original = drawn();
    const apply = (current: DiagramFile) => applyComparison(original, current, found.graph, found.plan.rows);
    expect(apply(drawn())).toBeDefined();
    const collision = drawn();
    collision.nodes.push({ ...node(collision, "catalog"), id: "reviews", label: "Unrelated" });
    expect(apply(collision)).toBeUndefined();
    const revised = drawn();
    node(revised, "catalog").props!.latencyMs = 432;
    expect(apply(revised)).toBeUndefined();
  });

  it("applies to the diagram as it is by then", () => {
    const now = drawn();
    now.nodes = now.nodes.filter((n) => n.id !== "catalog");
    now.edges = now.edges.filter((e) => e.from !== "catalog" && e.to !== "catalog");
    node(now, "orders").label = "Renamed meanwhile";
    const after = applyRows(now, found.graph, found.plan.rows);
    expect(node(after, "orders").label).toBe("Renamed meanwhile");
    expect(after.nodes.some((n) => n.id === "catalog")).toBe(false);
    expect(parseNative(serializeNative(after))).toMatchObject({ ok: true });
  });
});

describe("whose value it is", () => {
  const entry = changedShop((_, call) => (call("catalog").ms = 60));
  it("a setting changed since the last traces isn't replaced unasked", () => {
    const d = drawn();
    node(d, "catalog").props!.latencyMs = 5;
    const { plan, usual, take } = compare(d, { seed: 3, entry });
    expect(row(plan, "hand:nodes:catalog")).toMatchObject({ group: "hand", on: false });
    expect(words(row(plan, "hand:nodes:catalog"))).toEqual(["Latency: 5 ms > 60.6 ms"]);
    expect(node(usual(), "catalog").props!.latencyMs).toBe(5);
    expect(node(take([row(plan, "hand:nodes:catalog")]), "catalog").props!.latencyMs).toBe(60.6);
  });

  it("over a rate nobody measured, a file that may hold a part of the traffic asks first", () => {
    const { plan } = compare(byHand(), { traceState: "" });
    expect(row(plan, "measured:nodes:n1")).toMatchObject({ on: false, partial: true });
    const first = compare(byHand(), { traceState: "" }).usual();
    expect(first.description).toContain("Updated from");
    const again = compare(first, { traceState: "" });
    expect(row(again.plan, "measured:nodes:n1")).toMatchObject({ on: false, partial: true });
    expect(node(again.usual(), "n1").props?.ratePerSec).toBe(5);
    // One that says nothing was left out doesn't.
    expect(row(compare(byHand()).plan, "measured:nodes:n1")).toMatchObject({ on: true });
  });
});

describe("matching a diagram drawn by hand", () => {
  it("by name whatever its case, spaces, ending and version, and by connections what has no name", () => {
    const { matching, plan } = compare(byHand());
    expect(Object.fromEntries(matching.parts.map((p) => [p.label, matchedTo(matching, p.label)[0]]))).toEqual({
      storefront: "n2",
      catalog: "n3",
      orders: "n4",
      payments: "n5",
      stock: "n6",
      "orders database": "n7",
      "api.stripe.com": "n8",
      "catalog database": "new",
      Users: "n1",
    });
    expect(keys(plan, "unseen")).toEqual(["unseen:nodes:n9"]);
    // A label isn't a measurement.
    expect(node(compare(byHand()).usual(), "n3").label).toBe("Catalog Service");
  });

  it("asks only when the file is likely the same system", () => {
    expect(overlap(byHand(), graphOf())).toEqual({ matched: 4, services: 4, likely: true });
    const other = graphOf({
      entry: { to: "gateway", calls: [{ to: "ledger" }, { to: "fraud", calls: [{ to: "postgresql", db: "ledger" }] }] },
    });
    expect(overlap(byHand(), other)).toEqual({ matched: 0, services: 3, likely: false });
    const oneOfMany = graphOf({
      entry: { to: "gateway", calls: [{ to: "ledger" }, { to: "fraud" }, { to: "orders" }] },
    });
    expect(overlap(byHand(), oneOfMany).likely).toBe(false);
  });

  it("never takes a store for a service of its name", () => {
    const d = byHand();
    node(d, "n4").stencil = "postgres";
    expect(matchedTo(matchParts(d, graphOf()), "orders")).toEqual(["new"]);
  });

  it("leaves a name that fits two components alone until a person chooses", () => {
    const d = byHand();
    d.nodes.push({ ...node(d, "n9"), id: "n10", label: "Orders", y: 800 });
    node(d, "n4").label = "Orders";
    d.edges = d.edges.filter((e) => e.from !== "n4" && e.to !== "n4");
    const graph = graphOf();
    const matching = matchParts(d, graph);
    expect(matchedTo(matching, "orders")).toEqual(["unsure"]);
    const { rows } = planUpdate(d, graph, matching);
    expect(rows.filter((r) => /n4|n10/.test(r.key))).toEqual([]);
    const key = matching.parts.find((p) => p.label === "orders")!.key;
    const chosen = matchParts(d, graph, new Map([[key, { node: "n10" }]]));
    expect(chosen.of.get(key)).toEqual({ is: "matched", node: "n10", by: "you" });
    expect(matchParts(d, graph, new Map([[key, "out"]])).of.get(key)).toEqual({ is: "out" });
  });

  it("tells stores of one name apart by their product, and a service from the callers of its name", () => {
    const entry: Call = {
      to: "users",
      calls: [
        { to: "redis", db: "main", ms: 2 },
        { to: "postgresql", db: "main", ms: 9 },
      ],
    };
    const matching = matchParts(imported(text({ entry })), graphOf({ entry }));
    expect(matching.parts.map((p) => matching.of.get(p.key)!.is)).toEqual(matching.parts.map(() => "matched"));
  });

  it("tells two of one name apart by the boundary named like their namespace, collapsed or nested", () => {
    const d = byHand();
    d.groups = [
      { id: "g0", label: "Cluster", x: 500, y: 0, width: 800, height: 900 },
      { id: "g1", label: "Shop", x: 580, y: 280, width: 300, height: 200, parent: "g0", collapsed: true },
      { id: "g2", label: "Partners", x: 580, y: 700, width: 300, height: 200, parent: "g0" },
    ] as DiagramFile["groups"];
    node(d, "n4").group = "g1";
    d.nodes.push({ ...node(d, "n4"), id: "n10", y: 750, group: "g2" });
    d.edges = d.edges.filter((e) => e.from !== "n4" && e.to !== "n4");
    expect(matchedTo(matchParts(d, graphOf({ namespaces: { orders: "partners" } })), "orders")).toEqual(["n10"]);
    const shop = compare(d, { namespaces: { orders: "shop" } });
    expect(matchedTo(shop.matching, "orders")).toEqual(["n4"]);
    const updated = shop.usual();
    expect(node(updated, "n4").props?.traced).toMatchObject({ as: "shop/orders" });
    const partners = graphOf({ namespaces: { orders: "partners" } });
    expect(matchedTo(matchParts(updated, partners), "orders")).toEqual(["n10"]);
    updated.nodes = updated.nodes.filter((n) => n.id !== "n10");
    expect(matchedTo(matchParts(updated, partners), "orders")).toEqual(["new"]);
  });

  it("sees through a gateway the traces don't show", () => {
    const d = byHand();
    d.nodes.push({ id: "lb", stencil: "load-balancer", label: "Load balancer", x: 450, y: 100 });
    d.edges = d.edges.filter((e) => e.id !== "b");
    d.edges.push({ id: "b1", from: "n2", to: "lb", kind: "sync" }, { id: "b2", from: "lb", to: "n3", kind: "sync" });
    const { plan } = compare(d);
    expect(keys(plan, "new").filter((k) => k.startsWith("new:edges:"))).toEqual(["new:edges:n3-catalog-database"]);
    expect(keys(plan, "unseen")).toEqual(["unseen:nodes:n9"]);
  });
});

describe("a renamed or a split service", () => {
  const renamed = changedShop((_, call) => (call("payments").to = "billing"));
  it("is new, with a suggestion when its connections are the same", () => {
    const { matching, plan } = compare(drawn(), { seed: 3, entry: renamed });
    expect(matchedTo(matching, "billing")).toEqual(["new"]);
    expect(matching.hints).toEqual([{ key: matching.parts.find((p) => p.label === "billing")!.key, node: "payments" }]);
    expect(keys(plan, "unseen")).toContain("unseen:nodes:payments");
  });

  it("keeps its name, place and history when a person says it's the same, and is known by it from then on", () => {
    const d = drawn();
    const graph = graphOf({ seed: 3, entry: renamed });
    const key = matchParts(d, graph).parts.find((p) => p.label === "billing")!.key;
    const o = { seed: 3, entry: changedShop((_, call) => Object.assign(call("payments"), { to: "billing", ms: 90 })) };
    const { usual } = compare(d, o, new Map([[key, { node: "payments" }]]));
    const after = usual();
    expect(node(after, "payments")).toMatchObject({ label: "payments", props: { traced: { as: "billing" } } });
    expect(matchedTo(matchParts(after, graph), "billing")).toEqual(["payments"]);
  });

  it("split in two, both halves are new and one can take the old one's place", () => {
    const entry = changedShop((shop, call) => {
      call("orders").to = "orders-write";
      shop.calls!.push({ to: "orders-read", ms: 8, calls: [{ to: "postgresql", db: "orders", ms: 5 }] });
    });
    const { matching } = compare(drawn(), { seed: 3, entry });
    expect(matchedTo(matching, "orders-write")).toEqual(["new"]);
    expect(matchedTo(matching, "orders-read")).toEqual(["new"]);
    expect(matching.hints.filter((h) => h.node === "orders")).toHaveLength(1);
  });
});

describe("saved simulations", () => {
  const withSimulations = (): DiagramFile => {
    const d = drawn();
    d.simulations = [
      {
        id: "sale",
        name: "Sale",
        duration: 60_000,
        traffic: [
          {
            node: "users",
            shape: {
              kind: "ramp",
              startRate: 10,
              stages: [
                { targetRate: 200, durationMs: 1000 },
                { targetRate: 0, durationMs: 1000 },
              ],
            },
          },
        ],
        timeline: [{ at: 1000, action: { kind: "status", node: "stock", status: "down" } }],
        expectations: [{ metric: { kind: "maxQueued", node: "payments" }, op: "<", value: 5 }],
      },
    ] as unknown as DiagramFile["simulations"];
    return d;
  };
  const o = { seed: 3, requests: 2400 };

  it("offers to scale their own traffic, and leaves it alone unasked", () => {
    const d = withSimulations();
    const { plan, usual, take } = compare(d, o);
    expect(row(plan, "hand:simulations:sale")).toMatchObject({ on: false, needs: ["measured:nodes:users"] });
    expect(usual().simulations).toEqual(d.simulations);
    const [sale] = take([row(plan, "measured:nodes:users"), row(plan, "hand:simulations:sale")]).simulations!;
    expect(sale.traffic[0].shape).toMatchObject({ startRate: 20, stages: [{ targetRate: 400 }, { targetRate: 0 }] });
    expect({ ...sale, traffic: 0 }).toEqual({ ...d.simulations![0], traffic: 0 });
  });

  it("says when one uses what would be removed", () => {
    const entry = changedShop((_, call) => call("catalog").calls!.shift());
    expect(row(compare(withSimulations(), { ...o, entry }).plan, "unseen:nodes:stock").simulations).toBe(1);
  });
});

describe("a tick is for one action on one thing", () => {
  const o = { seed: 3, entry: changedShop((_, call) => (call("catalog").ms = 60)) };
  const at = (choices?: Map<string, Choice>) => compare(drawn(), o, choices);
  const key = at().matching.parts.find((p) => p.label === "catalog")!.key;

  it("a measurement ticked by hand isn't a removal once its component is left out", () => {
    const first = at();
    let touched = touch(first.plan, new Map(), ["measured:nodes:catalog"], false);
    touched = touch(first.plan, touched, ["measured:nodes:catalog"], true);
    const { plan } = at(new Map([[key, "out"]]));
    expect(row(plan, "unseen:nodes:catalog").on).toBe(false);
    expect(pickedOf(plan, touched).has("unseen:nodes:catalog")).toBe(false);
  });

  it("nor is a removal a measurement, and nothing carries over to another service's numbers", () => {
    const out = at(new Map([[key, "out"]])).plan;
    const removal = touch(out, new Map(), ["unseen:nodes:catalog"], true);
    expect(pickedOf(out, removal).has("unseen:nodes:catalog")).toBe(true);
    // Matched again, the measurement is as it was before anyone ticked anything.
    expect(pickedOf(at().plan, removal)).toEqual(pickedOf(at().plan, new Map()));
    const unticked = touch(at().plan, new Map(), ["measured:nodes:catalog"], false);
    expect(pickedOf(at().plan, unticked).has("measured:nodes:catalog")).toBe(false);
    const payments = at().matching.parts.find((p) => p.label === "payments")!.key;
    const other = at(
      new Map<string, Choice>([
        [key, "out"],
        [payments, { node: "catalog" }],
      ]),
    ).plan;
    expect(pickedOf(other, unticked).has("measured:nodes:catalog")).toBe(true);
  });
});

describe("a match a person made", () => {
  const billing = (ms: number) =>
    changedShop((shop, call) => {
      Object.assign(call("payments"), { to: "billing", ms });
      shop.calls!.push({ to: "reviews", ms: 9 });
    });

  it("is kept when nothing was measured that differs", () => {
    const o = { seed: 1, entry: billing(SHOP.calls!.find((c) => c.to === "orders")!.calls![0].ms!) };
    const key = compare(drawn(), o).matching.parts.find((p) => p.label === "billing")!.key;
    const { plan, take, graph } = compare(drawn(), o, new Map([[key, { node: "payments" }]]));
    const name = row(plan, "name:nodes:payments");
    expect(name).toMatchObject({ on: true, group: "new", entry: { name: "payments", lines: [] } });
    const after = take([name]);
    expect(node(after, "payments").props!.traced).toEqual({
      as: "billing",
      ...(node(drawn(), "payments").props!.traced as object),
    });
    // Only a name: the numbers are still the earlier file's.
    expect(after.description).toBe(drawn().description);
    expect(matchedTo(matchParts(after, graph), "billing")).toEqual(["payments"]);
    expect(keys(compare(after, o).plan)).not.toContain("name:nodes:payments");
  });

  it.each([undefined, "bad", [1]])("remembers a manual match by id with previous note %j", (traced) => {
    const d = byHand();
    d.nodes.push({ id: "events", stencil: "kafka.topic", label: "Checkout", x: 2000, y: 0, props: { traced } });
    const graph = structuredClone(graphOf());
    graph.components.push({ key: "topic", label: "events", hint: { name: "events" }, stencil: "kafka.topic" });
    const choices = new Map<string, Choice>([["topic", { node: "events" }]]);
    const { rows } = planUpdate(d, graph, matchParts(d, graph, choices));
    const name = rows.find((r) => r.key === "name:nodes:events")!;
    expect(name).toMatchObject({ on: true });
    const after = applyRows(d, graph, [name]);
    expect(node(after, "events").props?.traced).toEqual({ as: "events" });
    expect(matchParts(after, graph).of.get("topic")).toEqual({ is: "matched", node: "events", by: "import" });
  });

  it("is kept for a queue, which has nothing measured, and says nothing of values set by hand", () => {
    const d = drawn();
    d.nodes.push({ id: "q", stencil: "kafka.topic", label: "Events", x: 2000, y: 0 });
    delete node(d, "catalog").props!.traced;
    const graph = structuredClone(graphOf());
    graph.components.push({
      key: "topic",
      label: "shop.events",
      hint: { name: "shop.events" },
      stencil: "kafka.topic",
      sample: { calls: 500 },
    });
    const choices = new Map<string, Choice>([["topic", { node: "q" }]]);
    const { rows } = planUpdate(d, graph, matchParts(d, graph, choices));
    const after = applyRows(d, graph, [rows.find((r) => r.key === "name:nodes:q")!]);
    expect(node(after, "q").props).toEqual({ traced: { as: "shop.events" } });
    expect(matchParts(after, graph).of.get("topic")).toMatchObject({ is: "matched", node: "q", by: "import" });
    node(d, "catalog").props = { latencyMs: 500, traced: { as: "catalog" } };
    expect(row(compare(d).plan, "measured:nodes:catalog").on).toBe(true);
  });
});

describe("what a file may hold", () => {
  const thin = { requests: 60, seconds: 300 };
  const valid = (d: DiagramFile) => expect(parseNative(serializeNative(d))).toMatchObject({ ok: true, warnings: [] });

  it("selecting all measurements cannot pull in an edited source through its simulation", () => {
    const d = imported(text(thin));
    node(d, "users").props!.ratePerSec = 50;
    const traffic = d.simulations![0].traffic[0];
    traffic.shape = { kind: "constant", ratePerSec: 50, durationMs: 60000 };
    const { plan } = compare(d, { entry: changedShop((_, call) => (call("catalog").ms = 80)) });
    expect(row(plan, "hand:simulations:imported-traffic")).toMatchObject({ on: false, needs: ["hand:nodes:users"] });
    const selected = tick(plan.rows, new Set(), keys(plan, "measured"), true);
    expect(selected.has("measured:nodes:catalog")).toBe(true);
    expect(selected.has("hand:nodes:users")).toBe(false);
  });

  it("a simulation following a partially sampled rate also asks first", () => {
    const d = imported(text(thin));
    delete node(d, "users").props!.traced;
    delete d.simulations![0].multipliers;
    const { plan } = compare(d, { traceState: "" });
    expect(row(plan, "measured:nodes:users")).toMatchObject({ partial: true, on: false });
    expect(row(plan, "measured:simulations:imported-traffic")).toMatchObject({ on: false });
  });

  it("a simulation that follows a much higher rate gets more messages to a dot", () => {
    const d = imported(text(thin));
    expect(d.simulations![0].scale).toBeUndefined();
    // One in a hundred kept: 2,000 a second.
    const { plan, usual, graph } = compare(d, {
      seed: 2,
      requests: 1200,
      seconds: 60,
      traceState: "ot=th:fd70a3d70a3d7",
    });
    const follow = row(plan, "measured:simulations:imported-traffic");
    expect(follow.on).toBe(false);
    expect(usual().simulations).toEqual(d.simulations);
    const picked = tick(plan.rows, picksOf(plan.rows), [follow.key], true);
    const applied = applyRows(
      d,
      graph,
      plan.rows.filter((r) => picked.has(r.key)),
    );
    const [s] = applied.simulations!;
    expect(s.traffic[0].shape).toMatchObject({ ratePerSec: 2000 });
    expect(s.scale).toBe(2);
    valid(applied);
  });

  it("keeps an edited traffic multiplier when the base rate still matches", () => {
    const d = imported(text(thin));
    d.simulations![0].multipliers!.traffic = 7;
    expect(compare(d).usual().simulations).toEqual(d.simulations);
  });

  it("so do others that are scaled, and only those", () => {
    const d = drawn();
    const steady = (id: string, ratePerSec: number, scale?: number) => ({
      id,
      title: id,
      traffic: [
        {
          id: "t",
          node: id === "quiet" ? "orders" : "users",
          shape: { kind: "constant" as const, ratePerSec, durationMs: 60_000 },
        },
      ],
      ...(scale ? { scale } : {}),
    });
    const burst = { id: "t", node: "users", shape: { kind: "burst" as const, count: 70_000 } };
    d.simulations = [
      steady("quiet", 100),
      steady("sale", 1000),
      steady("scaled", 5000, 10),
      { id: "burst", title: "Burst", traffic: [burst], scale: 10 },
    ];
    valid(d);
    const { plan, take } = compare(d, { seed: 2, requests: 6000, seconds: 60 });
    const after = take(plan.rows);
    expect(after.simulations!.map((s) => s.scale)).toEqual([undefined, 5, 50, 50]);
    expect(after.simulations![3].traffic[0].shape).toMatchObject({ count: 100_000 });
    valid(after);
  });

  it("no more instances than a diagram can have, and the same file again changes nothing", () => {
    const big = JSON.parse(text({ requests: 60 })[0].text) as {
      resourceSpans: {
        resource: { attributes: { key: string; value: { stringValue: string } }[] };
        scopeSpans: { spans: object[] }[];
      }[];
    };
    const [first] = big.resourceSpans;
    const [span] = first.scopeSpans[0].spans;
    for (let i = 0; i < 10_050; i++) {
      const id = (i + 1_000_000).toString(16);
      big.resourceSpans.push({
        resource: {
          attributes: first.resource.attributes.map((a) =>
            a.key === "service.instance.id" ? { ...a, value: { stringValue: `pod-${i}` } } : a,
          ),
        },
        scopeSpans: [{ spans: [{ ...span, traceId: id.padStart(32, "a"), spanId: id.padStart(16, "a") }] }],
      });
    }
    const files = [{ name: "big.json", text: JSON.stringify(big) }];
    const d = imported(files);
    const graph = readTraces(files);
    expect(node(d, "storefront").props!.replicas).toBe(10_000);
    expect(planUpdate(d, graph, matchParts(d, graph)).rows).toEqual([]);
    const { rows } = planUpdate(byHand(), graph, matchParts(byHand(), graph));
    valid(
      applyRows(
        byHand(),
        graph,
        rows.filter((r) => r.group !== "unseen"),
      ),
    );
  });
});

describe("messages whose sender isn't in the file", () => {
  /** A service that reads a topic, and nothing that writes to it. */
  const taken = (requests: number, seed: number) => {
    const spans = Array.from({ length: requests }, (_, i) => {
      const start = 1_790_000_000_000 + (i * 20_000) / requests;
      return {
        traceId: (seed * 100_000 + i).toString(16).padStart(32, "0"),
        spanId: (seed * 100_000 + i).toString(16).padStart(16, "0"),
        name: "orders process",
        kind: 5,
        startTimeUnixNano: `${Math.round(start * 1000)}000`,
        endTimeUnixNano: `${Math.round((start + 10) * 1000)}000`,
        traceState: "ot=th:0",
        attributes: [
          { key: "messaging.system", value: { stringValue: "kafka" } },
          { key: "messaging.destination.name", value: { stringValue: "orders" } },
          { key: "messaging.operation.type", value: { stringValue: "process" } },
        ],
      };
    });
    const resource = { attributes: [{ key: "service.name", value: { stringValue: "billing" } }] };
    return [{ name: "k.json", text: JSON.stringify({ resourceSpans: [{ resource, scopeSpans: [{ spans }] }] }) }];
  };

  it("count for the rate of who sends them", () => {
    const d = imported(taken(100, 1));
    const source = d.nodes.find((n) => n.label === "Untraced callers")!;
    expect(source.props).toMatchObject({ ratePerSec: 5, traced: { calls: 100 } });
    const graph = readTraces(taken(600, 2));
    const { rows } = planUpdate(d, graph, matchParts(d, graph));
    expect(rows.find((r) => r.key === `measured:nodes:${source.id}`)).toMatchObject({ on: true, calls: 600 });
  });
});

describe("a way that a request's address decides", () => {
  it("has no share to measure", () => {
    const d = drawn();
    const changes = { seed: 3, entry: changedShop((_, call) => (call("catalog").share = 0.4)) };
    const edge = d.edges.find((e) => e.to === "catalog")!;
    const shares = (x: DiagramFile) =>
      compare(x, changes)
        .plan.rows.filter((r) => r.key.endsWith(`edges:${edge.id}`))
        .flatMap(words)
        .filter((w) => /^Share/.test(w));
    expect(shares(d).length).toBeGreaterThan(0);
    const filtered = structuredClone(d);
    filtered.edges.find((e) => e.id === edge.id)!.props = { requestFilter: { methods: ["GET"] } };
    expect(shares(filtered)).toEqual([]);
    const routed = structuredClone(d);
    Object.assign(node(routed, "storefront").props!, { routeTable: { rules: [] } });
    expect(shares(routed)).toEqual([]);
  });
});

describe("files as they come", () => {
  it("an unrelated file adds beside the diagram and ticks everything only when it's small", () => {
    const many: Call = { to: "hub", calls: Array.from({ length: 30 }, (_, i) => ({ to: `team-${i}`, ms: 2 })) };
    const { plan, take } = compare(byHand(), { entry: many, requests: 60 });
    expect(keys(plan, "new").length).toBeGreaterThan(30);
    expect(picksOf(plan.rows).size).toBe(0);
    const after = take(plan.rows.filter((r) => r.group === "new"));
    const boxes = after.nodes.map(boxOf);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
  });

  it("a part of the system: the rest isn't in the file, and stays", () => {
    const entry: Call = { to: "catalog", ms: 20, calls: [{ to: "redis", db: "stock", ms: 1 }] };
    const { plan, usual } = compare(drawn(), { entry, seed: 5 });
    expect(keys(plan, "unseen")).toEqual(expect.arrayContaining(["unseen:nodes:storefront", "unseen:nodes:orders"]));
    const after = usual();
    expect(after.nodes.length).toBeGreaterThanOrEqual(drawn().nodes.length);
    expect(after.edges.length).toBeGreaterThanOrEqual(drawn().edges.length);
  });

  it("a file at the size limit is compared in good time", () => {
    const big = text({ requests: 2700 });
    expect(big[0].text.length).toBeLessThan(LIMITS.maxTextChars);
    expect(big[0].text.length).toBeGreaterThan(LIMITS.maxTextChars * 0.8);
    const graph = readTraces(big);
    const d = drawn();
    const start = performance.now();
    planUpdate(d, graph, matchParts(d, graph));
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("knows a diagram imported before it kept a note, by its description", () => {
    const d = drawn();
    for (const x of [...d.nodes, ...d.edges]) delete x.props?.traced;
    node(d, "catalog").label = "Something else";
    expect(matchedTo(matchParts(d, graphOf()), "catalog")).toEqual(["catalog"]);
    delete d.description;
    expect(matchedTo(matchParts(d, graphOf()), "catalog")).toEqual(["new"]);
  });

  it("keeps what a person wrote in the description", () => {
    const d = drawn();
    d.description = `Ask the shop team.\n\n${d.description}\n\nSee the runbook.`;
    const entry = changedShop((_, call) => (call("catalog").ms = 60));
    const after = compare(d, { seed: 3, entry }).usual();
    expect(after.description).toMatch(/^Ask the shop team\.\n\nUpdated from [^\n]*\n\nSee the runbook\.$/);
  });

  it("survives a note that isn't one", () => {
    for (const traced of [null, 5, "x", [], { as: 7, calls: -1, set: { latencyMs: "x", __proto__: 1 } }, { set: 4 }]) {
      const d = drawn();
      for (const n of d.nodes) n.props = { ...n.props, traced };
      expect(() => compare(d, { seed: 2 }).usual()).not.toThrow();
    }
  });
});

describe("any system, any choice", () => {
  /** A made-up system, and what became of it: calls dropped, renamed, slower, failing, new. */
  const systems = (random: () => number): [Call, Call] => {
    const names = ["Order API", "order-api-v2", "orders", "cart", "users", "imported", "constructor", "db", "a/b"];
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const grow = (depth: number): Call => ({
      to: pick(names),
      ms: 1 + Math.floor(random() * 50),
      fails: random() < 0.3 ? 0.2 : 0,
      share: random() < 0.3 ? 0.5 : 1,
      calls: depth
        ? Array.from({ length: Math.floor(random() * 4) }, () =>
            random() < 0.3
              ? { to: pick(["redis", "postgresql"]), db: pick(["main", "orders"]), ms: 2 }
              : grow(depth - 1),
          )
        : [],
    });
    const change = (c: Call): Call => ({
      ...c,
      ...(random() < 0.2 && !c.db ? { to: pick(names) } : {}),
      ...(random() < 0.3 ? { ms: 90 } : {}),
      calls: [
        ...(c.calls ?? []).filter(() => random() > 0.2).map(change),
        ...(random() < 0.2 && !c.db ? [grow(1)] : []),
      ],
    });
    const before = grow(3);
    return [before, change(before)];
  };

  it.each(Array.from({ length: 60 }, (_, i) => i + 1))(
    "system %i keeps what's there and stays a valid file",
    (seed) => {
      const random = prng(seed);
      const [before, after] = systems(random);
      const d = imported(text({ entry: before, requests: 70, seconds: 30, seed }));
      for (const n of d.nodes) if (random() < 0.2) n.props = { ...n.props, latencyMs: 1234 };
      const graph = readTraces(text({ entry: after, requests: 90, seconds: 30, seed: seed + 100 }));
      const matching = matchParts(d, graph);
      // One part, one component.
      const taken = [...matching.of.values()].flatMap((m) => (m.is === "matched" ? [m.node] : []));
      expect(new Set(taken).size).toBe(taken.length);
      const { rows } = planUpdate(d, graph, matching);
      expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
      let picked: ReadonlySet<string> = picksOf(rows);
      for (const r of rows) if (random() < 0.4) picked = tick(rows, picked, [r.key], random() < 0.5);
      const chosen = rows.filter((r) => picked.has(r.key));
      for (const r of chosen) for (const need of r.needs) expect(picked.has(need)).toBe(true);
      const next = applyRows(d, graph, chosen);
      const read = parseNative(serializeNative(next));
      expect(read).toMatchObject({ ok: true, warnings: [] });
      const gone = new Set(chosen.flatMap((r) => (r.change.do === "remove" ? [r.change.id] : [])));
      for (const n of d.nodes)
        if (gone.has(n.id)) expect(node(next, n.id)).toBeUndefined();
        else expect(node(next, n.id)).toMatchObject({ x: n.x, y: n.y, label: n.label, stencil: n.stencil });
      const added = next.nodes.filter((n) => !d.nodes.some((old) => old.id === n.id));
      for (const a of added) for (const b of next.nodes) if (a !== b) expect(overlaps(boxOf(a), boxOf(b))).toBe(false);
      if (chosen.length === rows.length) return;
      // Nothing else changed than what was ticked.
      const again = planUpdate(next, graph, matchParts(next, graph)).rows.map((r) => r.key);
      for (const r of chosen) if (r.group === "measured") expect(again).not.toContain(r.key);
    },
  );
});

it("writes nothing of the file to the console, nor into the diagram what the import leaves out", () => {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
  const secret = "jane.doe@example.org";
  const entry = changedShop((shop, call) => {
    call("payments").to = secret;
    shop.calls!.push({ to: "203.0.113.7", ms: 5 });
  });
  const { usual, plan, matching } = compare(drawn(), { seed: 3, entry });
  const said = JSON.stringify([usual(), plan.rows, matching.parts.map((p) => p.label)]);
  expect(said).not.toContain("jane.doe");
  expect(said).not.toContain("203.0.113.7");
  for (const spy of spies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
});

it("marks a new relationship as inferred, as an import does", () => {
  const api = { id: "a", service: "api", at: [0, 100] as [number, number] };
  const graph = readTraces([
    {
      name: "traces.json",
      text: otlp([
        api,
        {
          id: "b",
          parent: "a",
          service: "api",
          kind: "client",
          at: [10, 40],
          values: { "server.address": "legacy-vault", "http.request.method": "GET" },
        },
      ]),
    },
  ]);
  const d = imported([{ name: "traces.json", text: otlp([api]) }]);
  const after = applyRows(d, graph, planUpdate(d, graph, matchParts(d, graph)).rows);
  expect(after.edges.find((e) => e.to === "legacy-vault")).toMatchObject({
    kind: "sync",
    relation: "secret",
    relationOrigin: "inferred",
  });
});
