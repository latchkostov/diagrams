import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estimateCardSize } from "../canvas/nodes/size";
import { LIMITS, parseNative, serializeNative } from "../interop/native";
import { importTraces } from "../interop/traces/import";
import { readTraces } from "../interop/traces/graph";
import { SHOP, systemTraces, type Call, type TracedSystem } from "../lab/systemTraces";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { matchParts, overlap, type Choice } from "./match";
import { applyRows, firstPicks, planUpdate, tick, type Plan, type Row } from "./plan";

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
  const picked = firstPicks(plan.rows);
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
    format: 1,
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
  } as DiagramFile;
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
    expect(firstPicks(plan.rows).size).toBe(0);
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
      "edges:reviews-reviews-database",
      "edges:storefront-reviews",
      "nodes:reviews",
      "nodes:reviews-database",
    ]);
    expect(words(row(found.plan, "nodes:catalog"))).toContain("Latency: 20.6 ms > 60 ms");
    expect(words(row(found.plan, "nodes:users"))).toEqual(["Rate: 20/s > 40/s"]);
    expect(row(found.plan, "nodes:users")).toMatchObject({ calls: 2400, before: 1200, on: true });
    expect(keys(found.plan, "unseen")).toEqual(["nodes:stock"]);
    expect(row(found.plan, "nodes:stock")).toMatchObject({ on: false, entry: { status: "unseen" } });
  });

  it("takes over by default all but the removal, and moves and covers nothing", () => {
    const before = drawn();
    const after = found.usual();
    for (const n of before.nodes) expect(node(after, n.id)).toMatchObject({ x: n.x, y: n.y, label: n.label });
    expect(after.nodes).toHaveLength(before.nodes.length + 2);
    const boxes = after.nodes.map(boxOf);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    expect(node(after, "reviews").x).toBeGreaterThan(node(after, "storefront").x);
    expect(node(after, "catalog").props).toMatchObject({ latencyMs: 60, traced: { calls: 2400 } });
    expect(after.description).toMatch(
      /^Updated from 2,400 traces .* covering 60 seconds\. Rates allow for sampling\.$/,
    );
    expect(parseNative(serializeNative(after))).toMatchObject({ ok: true });
  });

  it("removes only what's ticked, with its connections", () => {
    const after = found.take([row(found.plan, "nodes:stock")]);
    const before = drawn();
    expect(after.nodes).toHaveLength(before.nodes.length - 1);
    expect(after.edges.filter((e) => e.to === "stock")).toEqual([]);
    // Nothing was measured: the numbers are still the first file's.
    expect(after.description).toBe(before.description);
  });

  it("ticks a connection's ends with it, and unticks it with them", () => {
    const { rows } = found.plan;
    const one = tick(rows, new Set(), ["edges:reviews-reviews-database"], true);
    expect([...one].sort()).toEqual(["edges:reviews-reviews-database", "nodes:reviews", "nodes:reviews-database"]);
    expect([...tick(rows, one, ["nodes:reviews"], false)]).toEqual(["nodes:reviews-database"]);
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
    expect(row(plan, "nodes:n1")).toMatchObject({ on: false, partial: true });
    // One that says nothing was left out doesn't.
    expect(row(compare(byHand()).plan, "nodes:n1")).toMatchObject({ on: true });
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
    expect(keys(plan, "unseen")).toEqual(["nodes:n9"]);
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
    expect(matchedTo(matchParts(d, graphOf({ namespaces: { orders: "shop" } })), "orders")).toEqual(["n4"]);
  });

  it("sees through a gateway the traces don't show", () => {
    const d = byHand();
    d.nodes.push({ id: "lb", stencil: "load-balancer", label: "Load balancer", x: 450, y: 100 });
    d.edges = d.edges.filter((e) => e.id !== "b");
    d.edges.push({ id: "b1", from: "n2", to: "lb", kind: "sync" }, { id: "b2", from: "lb", to: "n3", kind: "sync" });
    const { plan } = compare(d);
    expect(keys(plan, "new").filter((k) => k.startsWith("edges:"))).toEqual(["edges:n3-catalog-database"]);
    expect(keys(plan, "unseen")).toEqual(["nodes:n9"]);
  });
});

describe("a renamed or a split service", () => {
  const renamed = changedShop((_, call) => (call("payments").to = "billing"));
  it("is new, with a suggestion when its connections are the same", () => {
    const { matching, plan } = compare(drawn(), { seed: 3, entry: renamed });
    expect(matchedTo(matching, "billing")).toEqual(["new"]);
    expect(matching.hints).toEqual([{ key: matching.parts.find((p) => p.label === "billing")!.key, node: "payments" }]);
    expect(keys(plan, "unseen")).toContain("nodes:payments");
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
    expect(row(plan, "hand:simulations:sale")).toMatchObject({ on: false, needs: ["nodes:users"] });
    expect(usual().simulations).toEqual(d.simulations);
    const [sale] = take([row(plan, "nodes:users"), row(plan, "hand:simulations:sale")]).simulations!;
    expect(sale.traffic[0].shape).toMatchObject({ startRate: 20, stages: [{ targetRate: 400 }, { targetRate: 0 }] });
    expect({ ...sale, traffic: 0 }).toEqual({ ...d.simulations![0], traffic: 0 });
  });

  it("says when one uses what would be removed", () => {
    const entry = changedShop((_, call) => call("catalog").calls!.shift());
    expect(row(compare(withSimulations(), { ...o, entry }).plan, "nodes:stock").simulations).toBe(1);
  });
});

describe("files as they come", () => {
  it("an unrelated file adds beside the diagram and ticks everything only when it's small", () => {
    const many: Call = { to: "hub", calls: Array.from({ length: 30 }, (_, i) => ({ to: `team-${i}`, ms: 2 })) };
    const { plan, take } = compare(byHand(), { entry: many, requests: 60 });
    expect(keys(plan, "new").length).toBeGreaterThan(30);
    expect(firstPicks(plan.rows).size).toBe(0);
    const after = take(plan.rows.filter((r) => r.group === "new"));
    const boxes = after.nodes.map(boxOf);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
  });

  it("a part of the system: the rest isn't in the file, and stays", () => {
    const entry: Call = { to: "catalog", ms: 20, calls: [{ to: "redis", db: "stock", ms: 1 }] };
    const { plan, usual } = compare(drawn(), { entry, seed: 5 });
    expect(keys(plan, "unseen")).toEqual(expect.arrayContaining(["nodes:storefront", "nodes:orders"]));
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
