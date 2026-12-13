import { endpointFixture } from "../lab/endpointFixture";
import { createEngine } from "../sim/engine";
import { validateDiagram } from "../interop/native";
import { describe, expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import { endpointChoice, endpointChoicePatch } from "./endpointChoice";

const read = { id: "read", method: "GET", path: "/orders" };
const write = { id: "write", method: "POST", path: "/orders" };

function fixture(): DiagramFile {
  return {
    format: "diagrams/v1",
    title: "Orders",
    planning: { revision: "p3" },
    nodes: [
      { id: "client", label: "Client", stencil: "client.user", x: 0, y: 0 },
      { id: "api", label: "Orders", stencil: "generic.service", x: 200, y: 0, props: { endpoints: [write, read] } },
    ],
    edges: [{ id: "call", from: "client", to: "api", kind: "sync", props: { endpointId: "read" } }],
  };
}

describe("endpointChoice", () => {
  it("applies the selected endpoint's concurrency limit in playback and clears it again", () => {
    const d = endpointFixture();
    d.nodes[0].props = { ratePerSec: 0 };
    for (const id of ["read", "write", undefined]) {
      const patch = endpointChoicePatch(d, endpointChoice(d, "lookup")!, id);
      expect(patch).toStrictEqual({ endpointId: id });
      const edge = d.edges[0];
      edge.props = { ...edge.props, ...patch };
      const persisted = JSON.parse(JSON.stringify(d));
      const result = validateDiagram(persisted);
      if (!result.ok) throw new Error(result.error);
      const engine = createEngine({ seed: 7, scale: 1 });
      engine.load(result.diagram);
      engine.inject("client", 3);
      engine.step(500);
      expect(engine.snapshot().nodes.catalog).toMatchObject(
        id === "write" ? { processed: 0, rejected: 3 } : { processed: 3, rejected: 0 },
      );
    }
  });
  it("preserves authored order and opaque ids, disambiguating identical methods and paths", () => {
    const d = fixture();
    d.nodes[1].props!.endpoints = [write, { ...read, id: " read " }, read, { ...read, id: "__proto__" }];
    const choice = endpointChoice(d, "call")!;
    expect(choice).toMatchObject({ targetId: "api", endpointId: "read", stale: false });
    expect(choice.endpoints.map((e) => e.id)).toEqual(["write", " read ", "read", "__proto__"]);
    expect(choice.endpoints[0].label).toBe("POST /orders");
    expect(new Set(choice.endpoints.map((e) => e.label)).size).toBe(4);
    expect(endpointChoicePatch(d, choice, " read ")).toStrictEqual({ endpointId: " read " });
    expect(endpointChoicePatch(d, choice, "__proto__")).toStrictEqual({ endpointId: "__proto__" });
    expect(d.edges[0].props).toEqual({ endpointId: "read" });
  });

  it("starts at Whole node and offers only explicitly authored endpoints", () => {
    const d = fixture();
    d.edges[0] = { id: "call", from: "client", to: "api", kind: "sync", relation: "flow" };
    const choice = endpointChoice(d, "call")!;
    expect(choice).toMatchObject({ endpointId: undefined, stale: false });
    expect(endpointChoicePatch(d, choice, undefined)).toBeUndefined();
    expect(endpointChoicePatch(d, choice, "read")).toStrictEqual({ endpointId: "read" });
    d.nodes[1].stencil = "stripe";
    d.nodes[1].props = { api: { latencyMs: 5 } };
    expect(endpointChoice(d, "call")).toBeUndefined();
  });

  it("requires p3 or newer and an actual synchronous flow between nodes", () => {
    const d = fixture();
    expect(endpointChoice(d, "missing")).toBeUndefined();
    for (const planning of [undefined, { revision: "p1" }, { revision: "p2" }] as const) {
      expect(endpointChoice({ ...d, planning }, "call")).toBeUndefined();
    }
    for (const patch of [
      { from: "shape" },
      { to: "shape" },
      { kind: undefined },
      { kind: "async" },
      { relation: "config" },
      { props: { deny: true } },
      { props: { deny: 0 } },
      { props: { endpointId: 42 } },
    ] as const) {
      expect(endpointChoice({ ...d, edges: [{ ...d.edges[0], ...patch }] }, "call")).toBeUndefined();
    }
  });

  it("ignores an inert dead-letter flag on a client but excludes a processor dead-letter route", () => {
    const d = fixture();
    d.edges[0].props = { dlq: true };
    expect(endpointChoice(d, "call")).toBeDefined();
    d.nodes[0].stencil = "generic.service";
    expect(endpointChoice(d, "call")).toBeUndefined();
  });
  it("uses caller roles, including pass-through and configured W3 cache origins", () => {
    const d = fixture();
    const source = d.nodes[0];
    for (const stencil of ["client.user", "generic.service", "load-balancer", "generic.config-store"]) {
      source.stencil = stencil;
      expect(endpointChoice(d, "call")).toBeDefined();
    }
    for (const stencil of [
      "generic.queue",
      "generic.topic",
      "generic.event-store",
      "generic.email",
      "generic.database",
    ]) {
      source.stencil = stencil;
      expect(endpointChoice(d, "call")).toBeUndefined();
    }
    source.stencil = "generic.cache";
    source.props = { cache: { rules: [], default: { ttlMs: 10 } } };
    expect(endpointChoice(d, "call")).toBeUndefined();
    d.planning = { revision: "p3-w3" };
    expect(endpointChoice(d, "call")).toBeDefined();
    delete source.props.cache;
    expect(endpointChoice(d, "call")).toBeUndefined();
  });

  it("offers only targets that apply endpoint admission", () => {
    const d = fixture();
    for (const stencil of ["generic.service", "load-balancer", "generic.database", "generic.email"]) {
      d.nodes[1].stencil = stencil;
      expect(endpointChoice(d, "call")).toBeDefined();
    }
    for (const stencil of [
      "client.user",
      "generic.queue",
      "generic.topic",
      "generic.event-store",
      "generic.config-store",
    ]) {
      d.nodes[1].stencil = stencil;
      expect(endpointChoice(d, "call")).toBeUndefined();
    }
  });

  it("rejects the entire invalid admission policy", () => {
    const d = fixture();
    for (const endpoints of [null, {}, [read, read], [read, { ...write, path: "bad" }], [{ ...read, id: "" }]]) {
      d.nodes[1].props = { endpoints };
      expect(endpointChoice(d, "call")).toBeUndefined();
    }
    d.nodes[1].props = { endpoints: [read], api: { errorRate: 2 } };
    expect(endpointChoice(d, "call")).toBeUndefined();
  });

  it("allows replacing a stale id or clearing it even after removing the last endpoint", () => {
    const d = fixture();
    d.nodes[1].props = { endpoints: [write] };
    const choice = endpointChoice(d, "call")!;
    expect(choice).toMatchObject({ endpointId: "read", stale: true });
    expect(endpointChoicePatch(d, choice, "write")).toStrictEqual({ endpointId: "write" });
    for (const props of [{ endpoints: [] }, undefined]) {
      d.nodes[1].props = props;
      const stale = endpointChoice(d, "call")!;
      expect(stale).toMatchObject({ endpointId: "read", stale: true, endpoints: [] });
      expect(endpointChoicePatch(d, stale, undefined)).toStrictEqual({ endpointId: undefined });
      expect(endpointChoice({ ...d, edges: [{ ...d.edges[0], props: {} }] }, "call")).toBeUndefined();
    }
  });

  it("withholds base edits if any saved setup or timeline replaces the target list", () => {
    const d = fixture();
    const run: Simulation = {
      id: "run",
      title: "Run",
      traffic: [],
      setup: { props: { client: { endpoints: [] }, api: { latencyMs: 5 } } },
      timeline: [{ atMs: 0, action: { do: "props", node: "client", props: { endpoints: [] } } }],
    };
    d.simulations = [run, { id: "later", title: "Later", traffic: [] }];
    const choice = endpointChoice(d, "call")!;
    expect(choice).toBeDefined();
    const later = d.simulations[1];
    later.setup = { props: { api: { endpoints: [] } } };
    expect(endpointChoice(d, "call")).toBeUndefined();
    delete later.setup;
    later.timeline = [{ atMs: 10, action: { do: "props", node: "api", props: { endpoints: [write] } } }];
    expect(endpointChoice(d, "call")).toBeUndefined();
    expect(endpointChoicePatch(d, choice, undefined)).toBeUndefined();
  });

  it("rechecks the fresh selection, target, eligibility and ids before writing", () => {
    const d = fixture();
    const choice = endpointChoice(d, "call")!;
    expect(endpointChoicePatch(d, choice, "read")).toBeUndefined();
    expect(endpointChoicePatch(d, choice, "other")).toBeUndefined();
    d.edges[0].props = {};
    expect(endpointChoicePatch(d, choice, undefined)).toBeUndefined();
    expect(endpointChoicePatch(d, choice, "read")).toStrictEqual({ endpointId: "read" });
    d.nodes.push({ ...d.nodes[1], id: "other" });
    d.edges[0].to = "other";
    expect(endpointChoicePatch(d, choice, "write")).toBeUndefined();
    d.edges[0].to = "api";
    d.nodes[1].props = { endpoints: [read] };
    expect(endpointChoicePatch(d, choice, "write")).toBeUndefined();
    d.edges[0].kind = "async";
    expect(endpointChoicePatch(d, choice, "read")).toBeUndefined();
  });
});
