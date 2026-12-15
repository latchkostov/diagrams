import { describe, expect, it } from "vitest";
import { routingFixture, sampleTrafficFixture, ROUTING_ROUTES } from "../lab/routingFixture";
import { validateDiagram } from "../interop/native";
import { createEngine } from "../sim/engine";
import { parseOpenApiOperations } from "./openApiOperations";
import { sampleTraffic, trafficSource, withSampleTraffic } from "./openApiTraffic";

const ops = parseOpenApiOperations(
  JSON.stringify({
    openapi: "3.1.0",
    paths: { "/orders": { post: {} }, "/search/{sku}": { get: {} } },
  }),
).operations;
const [order, search] = ops;
const inputs = new Map([
  [order.key, { amount: "10" }],
  [search.key, { path: "/search/blue", amount: "20" }],
]);

describe("OpenAPI source traffic", () => {
  it("reuses the shop's route, resolves the template and plays both through the real gateway", () => {
    const d = sampleTrafficFixture();
    const original = structuredClone(d);
    const { next, focusRow } = withSampleTraffic(d, "app", ops, inputs)!;
    expect(d).toStrictEqual(original);
    expect(focusRow).toBe("orders-post");
    expect(next.planning?.requestRoutes).toEqual([
      ...ROUTING_ROUTES,
      expect.objectContaining({ id: "get-search-blue", address: { method: "GET", path: "/search/blue" } }),
    ]);
    expect(next.nodes[0].props?.trafficMix).toEqual({
      mode: "rates",
      entries: [
        { routeId: "orders-post", ratePerSec: 10 },
        { routeId: "get-search-blue", ratePerSec: 20 },
      ],
    });
    expect(next.nodes.slice(1)).toEqual(d.nodes.slice(1));
    expect(next.edges).toEqual(d.edges);
    expect(validateDiagram(JSON.parse(JSON.stringify(next))).ok).toBe(true);
    const engine = createEngine({ seed: 3 });
    engine.load(next);
    engine.setTraffic(true);
    engine.step(10000);
    engine.setTraffic(false);
    engine.step(2000);
    const state = engine.snapshot();
    expect(state.nodes.search.processed).toBeCloseTo(200, -1);
    expect(state.nodes.orders.processed + state.nodes.canary.processed).toBeCloseTo(100, -1);
    expect(engine.frame().routes?.["get-search-blue"].rejected).toBe(0);
    expect(withSampleTraffic(next, "app", ops, inputs)).toBeUndefined();
  });
  it("requires a concrete path that matches the entire template and a positive amount", () => {
    const src = trafficSource(sampleTrafficFixture(), "app")!;
    for (const path of [
      undefined,
      "/search/{sku}",
      "/search/",
      "/Search/a",
      "/search/a/b",
      "/search/?id=1",
      "/search/a b",
      "/search/" + "x".repeat(200),
    ])
      expect(sampleTraffic(src, [search], new Map([[search.key, { amount: "1", path }]]))).toMatchObject({
        error: "path",
      });
    for (const amount of ["", "0", "-1", "NaN", "Infinity"])
      expect(sampleTraffic(src, [order], new Map([[order.key, { amount }]]))).toMatchObject({ error: "amount" });
  });
  it("preserves a share mix's proportions and rejects an allocation that consumes the whole source", () => {
    const d = routingFixture();
    const result = withSampleTraffic(d, "app", [search], inputs)!;
    expect(result.next.nodes[0].props?.trafficMix).toMatchObject({
      mode: "shares",
      entries: [
        { routeId: "orders-post", share: expect.closeTo(0.16) },
        { routeId: "search-get", share: expect.closeTo(0.64) },
        { routeId: "get-search-blue", share: 0.2 },
      ],
    });
    expect(result.next.nodes[0].props?.ratePerSec).toBe(100);
    expect(
      withSampleTraffic(d, "app", [search], new Map([[search.key, { path: "/search/1", amount: "100" }]])),
    ).toBeUndefined();
  });
  it("guards the rate sum, source, revision and saved mix budget", () => {
    const d = routingFixture({ mix: { mode: "rates", entries: [{ routeId: "search-get", ratePerSec: 9999991 }] } });
    expect(sampleTraffic(trafficSource(d, "app")!, [order], inputs)).toMatchObject({ error: "rates" });
    expect(trafficSource(d, "kong")).toBeUndefined();
    expect(trafficSource({ ...d, planning: { revision: "p3" } }, "app")).toBeUndefined();
    const entries = Array.from({ length: 64 }, (_, i) => ({ routeId: "r" + i, ratePerSec: 1 }));
    d.simulations = [
      {
        id: "run",
        title: "Run",
        traffic: [],
        timeline: Array.from({ length: 64 }, (_, atMs) => ({
          atMs,
          action: { do: "props" as const, node: "app", props: { trafficMix: { mode: "rates", entries } } },
        })),
      },
    ];
    expect(trafficSource(d, "app")?.remaining).toBe(0);
  });
  it("refuses ambiguous matches and reuses a unique route even at the document limit", () => {
    const d = sampleTrafficFixture();
    const routes = d.planning!.requestRoutes!;
    routes.push({ ...routes[0], id: "again" });
    expect(sampleTraffic(trafficSource(d, "app")!, [order], inputs)).toMatchObject({ error: "ambiguous" });
    routes[2].address = { ...routes[2].address, host: "example.test" };
    while (routes.length < 500)
      routes.push({ id: "r" + routes.length, address: { method: "GET", path: "/p" + routes.length } });
    expect(withSampleTraffic(d, "app", [order], inputs)?.focusRow).toBe("orders-post");
    expect(sampleTraffic(trafficSource(d, "app")!, ops, inputs)).toMatchObject({ error: "routes" });
  });
  it("detects collisions between a literal and a resolved sample in the same batch", () => {
    const both = parseOpenApiOperations(
      JSON.stringify({ openapi: "3.0.1", paths: { "/search/blue": { get: {} }, "/search/{id}": { get: {} } } }),
    ).operations;
    const samples = new Map(both.map((op) => [op.key, { amount: "2", path: "/search/blue" }]));
    expect(sampleTraffic(trafficSource(sampleTrafficFixture(), "app")!, both, samples)).toMatchObject({
      error: "duplicate",
    });
  });
});
