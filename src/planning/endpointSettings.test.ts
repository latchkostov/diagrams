import { describe, expect, it } from "vitest";
import { endpointFixture } from "../lab/endpointFixture";
import { localRateQuota } from "../model/admissionPresets";
import { createEngine } from "../sim/engine";
import { analyzeCapacity } from "../sim/capacity";
import { readFileSync } from "node:fs";
import { endpointChoice, endpointChoicePatch } from "../editor/endpointChoice";
import { sampleTrafficFixture } from "../lab/routingFixture";
import { appendOpenApiEndpoints, endpointImportTarget } from "./openApiEndpoints";
import { parseOpenApiYaml } from "./openApiYaml";
import { withSampleTraffic } from "./openApiTraffic";
import {
  canEditRate,
  endpointDraft,
  endpointProblem,
  referenceCount,
  removeEndpoint,
  saveEndpoint,
} from "./endpointSettings";

describe("managed endpoint settings", () => {
  function fixture() {
    const d = endpointFixture();
    d.edges[0].props = { endpointId: "read", travelMs: 0 };
    const endpoints = endpointImportTarget(d, "catalog")!;
    return { d, endpoints, read: endpoints[0], draft: endpointDraft(endpoints[0]) };
  }
  it("keeps opaque IDs, unrelated quotas, costs and connections intact after changing an address", () => {
    const { d, read, endpoints } = fixture();
    const custom = { ...localRateQuota(5), id: "account", sharedGroup: "primary" };
    read.id = "__proto__";
    d.edges[0].props!.endpointId = read.id;
    read.behaviour = { quotas: [custom], costPerRequest: { tokens: 2 }, sharedConcurrency: "pool", errorRate: 1 / 3 };
    const before = structuredClone(d);
    const next = saveEndpoint(d, "catalog", read.id, {
      ...endpointDraft(read),
      method: "PATCH",
      path: "/orders/{id}",
      rate: "8",
      concurrency: "0",
      latency: "0",
    });
    expect(d).toEqual(before);
    expect(next).toEqual([
      {
        ...read,
        method: "PATCH",
        path: "/orders/{id}",
        behaviour: { ...read.behaviour, quotas: [custom, localRateQuota(8)], maxInFlight: 0, latencyMs: 0 },
      },
      endpoints[1],
    ]);
    expect(referenceCount(d, "catalog", read.id)).toBe(1);
    expect(removeEndpoint(d, "catalog", read.id)).toBeUndefined();
    expect(removeEndpoint(d, "catalog", "write")).toEqual([read]);
    expect(removeEndpoint(d, "catalog", "gone")).toBeUndefined();
  });
  it("distinguishes blank overrides from zero and preserves a custom burst", () => {
    const { d, read } = fixture();
    read.behaviour = { maxInFlight: 2, latencyMs: 10, errorRate: 0.005, quotas: [{ ...localRateQuota(7), burst: 16 }] };
    expect(endpointDraft(read).errors).toBe("0.5");
    const next = saveEndpoint(d, "catalog", "read", {
      ...endpointDraft(read),
      errors: "0",
      latency: "",
      concurrency: "",
      rate: "9",
    })!;
    expect(next[0].behaviour).toEqual({ errorRate: 0, quotas: [{ ...localRateQuota(9), burst: 16 }] });
    d.nodes[1].props!.endpoints = next;
    expect(
      saveEndpoint(d, "catalog", "read", { ...endpointDraft(next[0]), errors: "", rate: "" })![0].behaviour,
    ).toEqual({ quotas: [] });
  });
  it("adds without claiming missing request IDs and checks equivalent templates and the 500 endpoint cap", () => {
    const { d } = fixture();
    d.edges[0].props!.endpointId = "endpoint-1";
    const draft = { ...endpointDraft(), path: "/items/{sku}" };
    const next = saveEndpoint(d, "catalog", undefined, draft)!;
    expect(next[2]).toEqual({ method: "GET", path: "/items/{sku}", id: "endpoint-2" });
    d.nodes[1].props!.endpoints = next;
    expect(saveEndpoint(d, "catalog", "write", { ...draft, path: "/items/{product}" })).toBeUndefined();
    expect(saveEndpoint(d, "catalog", undefined, { ...draft, method: "POST" })).toHaveLength(4);
    d.nodes[1].props!.endpoints = Array.from({ length: 500 }, (_, i) => ({
      method: "GET",
      path: "/" + i,
      id: String(i),
    }));
    expect(saveEndpoint(d, "catalog", undefined, draft)).toBeUndefined();
    expect(saveEndpoint(d, "catalog", "499", draft)).toHaveLength(500);
  });
  it("preserves implicit Stripe quotas and refuses changed or overridden lists", () => {
    const { d, draft, read } = fixture();
    d.nodes[1].stencil = "stripe";
    expect(canEditRate("stripe", read)).toBe(false);
    expect(saveEndpoint(d, "catalog", "read", { ...draft, rate: "1" })).toBeUndefined();
    expect(saveEndpoint(d, "catalog", "read", { ...draft, latency: "1" })![0].behaviour).toEqual({ latencyMs: 1 });
    expect(saveEndpoint(d, "catalog", "gone", draft)).toBeUndefined();
    d.simulations = [{ id: "run", title: "Run", traffic: [], setup: { props: { catalog: { endpoints: [] } } } }];
    expect(saveEndpoint(d, "catalog", "read", draft)).toBeUndefined();
    expect(removeEndpoint(d, "catalog", "write")).toBeUndefined();
  });
  it.each([
    ["latency", "600001"],
    ["concurrency", "-1"],
    ["errors", "100.1"],
    ["errors", " "],
    ["errors", "NaN"],
    ["rate", "0"],
    ["rate", "1e20"],
    ["path", "relative"],
    ["path", "/items?q=x"],
    ["path", "/{id}x"],
  ])("rejects invalid %s %s", (key, value) => {
    const { d, read, draft, endpoints } = fixture();
    const changed = { ...draft, [key]: value };
    expect(endpointProblem(endpoints, read, changed)).toBe(key);
    expect(saveEndpoint(d, "catalog", "read", changed)).toBeUndefined();
  });
  it("plays the edited duration, admission limit and failure rate on targeted requests", () => {
    const { d, draft } = fixture();
    d.nodes[0].props = { ratePerSec: 0 };
    const run = (errors: string) => {
      d.nodes[1].props!.endpoints = saveEndpoint(d, "catalog", "read", {
        ...draft,
        errors,
        latency: "200",
        concurrency: "1",
      });
      const engine = createEngine({ seed: 3 });
      engine.load(d);
      engine.inject("client", 2);
      engine.step(100);
      expect(engine.snapshot().nodes.catalog).toMatchObject({ processed: 0, inFlight: 1, rejected: 1 });
      engine.step(200);
      return engine.snapshot().nodes.catalog;
    };
    expect(run("0")).toMatchObject({ processed: 1, failed: 0 });
    expect(run("100")).toMatchObject({ processed: 0, failed: 1 });
  });
  it("plays a sample from the walkthrough YAML against an explicitly targeted, edited gateway endpoint", () => {
    const ops = parseOpenApiYaml(readFileSync("docs/tutorials/sample-traffic.yaml", "utf8")).operations;
    const search = ops.find((op) => op.path === "/search/{sku}")!;
    const { next } = withSampleTraffic(
      sampleTrafficFixture(),
      "app",
      [search],
      new Map([[search.key, { path: "/search/blue", amount: "20" }]]),
    )!;
    const gateway = next.nodes.find((n) => n.id === "kong")!.props!;
    const [endpoint] = appendOpenApiEndpoints(next, "kong", [search])!;
    gateway.endpoints = [endpoint];
    const edge = next.edges.find((e) => e.id === "app-kong")!;
    const choice = endpointChoice(next, edge.id)!;
    expect(choice.endpointId).toBeUndefined();
    edge.props = { ...edge.props, ...endpointChoicePatch(next, choice, endpoint.id) };
    const play = (concurrency: string) => {
      gateway.endpoints = saveEndpoint(next, "kong", endpoint.id, {
        ...endpointDraft(endpoint),
        latency: "50",
        concurrency,
      });
      const engine = createEngine({ seed: 3 });
      engine.load(next);
      engine.setTraffic(true);
      engine.step(5000);
      engine.setTraffic(false);
      engine.step(1000);
      return engine.snapshot().nodes;
    };
    const closed = play("0");
    expect(closed.kong.rejected).toBeCloseTo(100, -1);
    expect(closed.search.processed).toBe(0);
    const open = play("2");
    expect(open.kong.rejected).toBe(0);
    expect(open.search.processed).toBeCloseTo(100, -1);
    expect(open.orders.processed).toBe(0);
  });
  it("shows the new endpoint rate in the capacity plan", () => {
    const { d, draft } = fixture();
    d.nodes[1].props!.endpoints = saveEndpoint(d, "catalog", "read", { ...draft, rate: "3" });
    expect(analyzeCapacity(d).nodes.catalog.capacity).toBe(3);
  });
});
