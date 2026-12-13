import { describe, expect, it } from "vitest";
import { endpointFixture } from "../lab/endpointFixture";
import { endpointChoice } from "../editor/endpointChoice";
import { appendOpenApiEndpoints, endpointImportTarget } from "./openApiEndpoints";

const hold = { method: "POST", path: "/items/{id}/hold" } as const;
const get = { ...hold, method: "GET" } as const;

describe("OpenAPI endpoint import", () => {
  it("preserves measured records and leaves missing references unresolved", () => {
    const d = endpointFixture();
    const current = endpointImportTarget(d, "catalog")!;
    current[1].id = "endpoint-2";
    d.edges[0].props = { endpointId: "endpoint-1" };
    const before = structuredClone(d);
    const operation = { ...hold, operationId: "read", behaviour: { latencyMs: 400 } };
    const next = appendOpenApiEndpoints(d, "catalog", [operation, get]);
    expect(d).toEqual(before);
    expect(next).toEqual([...current, { ...hold, id: "endpoint-3" }, { ...get, id: "endpoint-4" }]);
    d.nodes[1].props!.endpoints = next;
    expect(endpointChoice(d, "lookup")?.stale).toBe(true);
  });

  it("rejects the whole batch on equivalent paths or invalid records", () => {
    const d = endpointFixture();
    const renamed = { ...hold, path: "/items/{sku}/hold" };
    expect(appendOpenApiEndpoints(d, "catalog", [hold, renamed])).toBeUndefined();
    expect(appendOpenApiEndpoints(d, "catalog", [hold, { ...get, path: "/items" }])).toBeUndefined();
    expect(appendOpenApiEndpoints(d, "catalog", [{ ...get, path: "invalid" }])).toBeUndefined();
    expect(appendOpenApiEndpoints(d, "catalog", [])).toBeUndefined();
    d.nodes[1].props!.endpoints = appendOpenApiEndpoints(d, "catalog", [hold]);
    expect(appendOpenApiEndpoints(d, "catalog", [renamed])).toBeUndefined();
    expect(
      appendOpenApiEndpoints(d, "catalog", [
        get,
        { ...hold, path: "/Items/{id}/hold" },
        { ...hold, path: hold.path + "/" },
      ]),
    ).toHaveLength(6);
  });

  it("starts from an empty API and accepts exactly the remaining room", () => {
    const d = endpointFixture();
    delete d.nodes[1].props;
    const full = appendOpenApiEndpoints(
      d,
      "catalog",
      Array.from({ length: 500 }, (_, i) => ({ ...get, path: "/" + i })),
    )!;
    expect(full).toHaveLength(500);
    d.nodes[1].props = { endpoints: full.slice(1) };
    expect(appendOpenApiEndpoints(d, "catalog", [get, hold])).toBeUndefined();
    expect(appendOpenApiEndpoints(d, "catalog", [hold])).toHaveLength(500);
  });

  it("requires a supported managed API with valid settings and a consistent endpoint list across runs", () => {
    const d = endpointFixture();
    expect(endpointImportTarget(d, "missing")).toBeUndefined();
    expect(endpointImportTarget({ ...d, planning: undefined }, "catalog")).toBeUndefined();
    for (const stencil of ["generic.service", "aws.lambda", "client.browser"]) {
      d.nodes[1].stencil = stencil;
      expect(endpointImportTarget(d, "catalog")).toBeUndefined();
    }
    d.nodes[1].stencil = "stripe";
    expect(endpointImportTarget(d, "catalog")).toHaveLength(2);
    d.nodes[1].props = { api: { errorRate: 2 } };
    expect(endpointImportTarget(d, "catalog")).toBeUndefined();
    d.nodes[1].props = { endpoints: [hold] };
    expect(endpointImportTarget(d, "catalog")).toBeUndefined();
    d.nodes[1].props = {};
    d.simulations = [{ id: "run", title: "Run", traffic: [], setup: { props: { catalog: { endpoints: [] } } } }];
    expect(appendOpenApiEndpoints(d, "catalog", [hold])).toBeUndefined();
    delete d.simulations[0].setup;
    d.simulations[0].timeline = [{ atMs: 1, action: { do: "props", node: "catalog", props: { endpoints: [] } } }];
    expect(appendOpenApiEndpoints(d, "catalog", [hold])).toBeUndefined();
  });
});
