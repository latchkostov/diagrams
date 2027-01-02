import { describe, expect, it } from "vitest";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import type { DiagramFile, Simulation } from "../../model/types";
import { isRefused, trafficKey, trafficsOf, type Refused, type Traffic } from "./plan";

const sim = (change: Partial<Simulation> = {}): Simulation => ({
  id: "s",
  title: "S",
  traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 5, durationMs: 4000 } }],
  ...change,
});
const withSims = (d: DiagramFile, ...simulations: Simulation[]): DiagramFile => ({ ...d, simulations });
const only = (older: DiagramFile, newer: DiagramFile) => trafficsOf({ older, newer })[1];
const refusal = (one: Traffic | Refused) => (isRefused(one) ? one.refusal : undefined);
const setProps = (d: DiagramFile, id: string, props: Record<string, unknown>): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});

describe("the traffic two versions share", () => {
  it("offers Free play first, and a simulation that changed once for each version", () => {
    const all = trafficsOf({ older: shopBefore, newer: shopAfter });
    expect(all.map(trafficKey)).toEqual(["free", "older:friday", "newer:friday"]);
    expect(all.some(isRefused)).toBe(false);
  });

  it("offers a simulation once when only its name or how it's told differs", () => {
    const told = sim({
      title: "Renamed",
      timeline: [{ atMs: 0, action: { do: "note", text: "Hi", pause: true } }],
    });
    const all = trafficsOf({ older: withSims(shopBefore, sim({ timeline: [] })), newer: withSims(shopAfter, told) });
    expect(all.map(trafficKey)).toEqual(["free", "both:s"]);
    // A note mustn't stop a run that nobody watches.
    expect(JSON.stringify((all[1] as Traffic).simulation.timeline)).toContain('"pause":false');
  });

  it("sends Free play's traffic at the older version's rate, and says when the newer one has another", () => {
    const older = setProps(shopBefore, "web", { ratePerSec: 4 });
    const [free] = trafficsOf({ older, newer: setProps(shopAfter, "web", { ratePerSec: 9 }) }) as Traffic[];
    expect(free.simulation.traffic.map((p) => p.shape)).toEqual([
      { kind: "constant", ratePerSec: 4, durationMs: 60_000 },
    ]);
    expect(free.remarks).toContainEqual({ kind: "rate", id: "web", older: 4, newer: 9 });
  });

  it("says which source is silent because only one version has it", () => {
    const newer = {
      ...shopAfter,
      nodes: [...shopAfter.nodes, { id: "app", stencil: "client.mobile", label: "App", x: 0, y: 0 }],
      edges: [...shopAfter.edges, { id: "e-app", from: "app", to: "orders", kind: "sync" as const }],
    };
    const [free] = trafficsOf({ older: shopBefore, newer }) as Traffic[];
    expect(free.remarks).toContainEqual({ kind: "silent", id: "app", why: "only", in: "newer" });
    expect(free.simulation.traffic.map((p) => p.node)).toEqual(["web"]);
  });

  it("refuses Free play when no source is in both", () => {
    const [free] = trafficsOf({
      older: shopBefore,
      newer: { ...shopAfter, nodes: shopAfter.nodes.slice(1), edges: [] },
    });
    expect(refusal(free)).toEqual({ why: "none" });
  });

  it("refuses a simulation that sends from, or takes down, what only one version has", () => {
    const from = sim({
      traffic: [{ id: "t", node: "cache", shape: { kind: "constant", ratePerSec: 1, durationMs: 1000 } }],
    });
    expect(refusal(only(withSims(shopBefore, from), withSims(shopAfter)))).toEqual({
      why: "sender",
      id: "cache",
      in: "older",
    });
    const down = sim({ timeline: [{ atMs: 1, action: { do: "status", node: "invoices", status: "down" } }] });
    expect(refusal(only(withSims(shopBefore), withSims(shopAfter, down)))).toEqual({
      why: "changed",
      id: "invoices",
      in: "newer",
    });
  });

  it("leaves out an expectation about what only one version has, and says so", () => {
    const expectations = [
      { id: "a", label: "Cache", metric: { node: "cache", field: "processed" }, op: ">=", value: 1 },
      { id: "b", label: "Queue", metric: { node: "queue", field: "deadLettered" }, op: "==", value: 0 },
    ] as Simulation["expectations"];
    const one = only(withSims(shopBefore, sim({ expectations })), withSims(shopAfter)) as Traffic;
    expect(one.simulation.expectations?.map((e) => e.label)).toEqual(["Queue"]);
    expect(one.remarks).toContainEqual({ kind: "expectation", label: "Cache", in: "older" });
  });

  it("says which components the simulation sets for both versions", () => {
    const one = only(withSims(shopBefore, sim({ setup: { props: { email: { replicas: 1 } } } })), withSims(shopAfter));
    expect((one as Traffic).remarks).toContainEqual({ kind: "settings", ids: ["email"] });
  });

  it("sends the same kind of message from a source that was renamed", () => {
    const renamed = { ...shopAfter, nodes: shopAfter.nodes.map((n) => (n.id === "web" ? { ...n, label: "Site" } : n)) };
    const [free] = trafficsOf({ older: shopBefore, newer: renamed }) as Traffic[];
    expect(free.simulation.traffic[0].messageType).toBe("Shop website");
  });

  it("lets a simulation change what a source sends when that is the same in both", () => {
    const change = (props: Record<string, unknown>) =>
      sim({ timeline: [{ atMs: 1, action: { do: "props", node: "web", props } }] });
    expect(refusal(only(withSims(shopBefore, change({ messageType: "Sale" })), withSims(shopAfter)))).toBeUndefined();
  });

  it("says when the versions play by different revisions of the model", () => {
    const [free] = trafficsOf({
      older: shopBefore,
      newer: { ...shopAfter, planning: { revision: "p4-w3" } },
    }) as Traffic[];
    expect(free.remarks.some((r) => r.kind === "model")).toBe(true);
  });
});
