import { describe, expect, it } from "vitest";
import { edgeToFlow, nodeToFlow } from "../canvas/convert";
import type { DiagramFlowEdge } from "../canvas/types";
import { reconnectEdge, reinferEdges, splitFlowEdge as splitEdge } from "./edgeEdits";

const edge = (id: string, source: string, target: string, data: DiagramFlowEdge["data"] = { kind: "async" }) =>
  ({ id, source, target, type: "flow", data }) as DiagramFlowEdge;

describe("splitFlowEdge (the canvas side of src/model/edgeSplit.ts)", () => {
  const rich = edge("orders-to-topic", "orders", "topic", {
    kind: "sync",
    relation: "config",
    label: "OrderPlaced",
    sourceSide: "right",
    targetSide: "left",
    props: { settings: ["a"], dlq: true },
  });

  it("makes A→N keep the edge's id, label, kind, relationship and settings, and N→B copy the meaning", () => {
    const r = splitEdge([rich], "orders-to-topic", "cache")!;
    expect(r.first).toBe("orders-to-topic");
    expect(r.second).toBe("e-1");
    const [a, b] = r.edges;
    expect(a).toMatchObject({ id: "orders-to-topic", source: "orders", target: "cache" });
    expect(a.data).toEqual({
      kind: "sync",
      relation: "config",
      label: "OrderPlaced",
      sourceSide: "right",
      props: { settings: ["a"], dlq: true },
    });
    expect(b).toMatchObject({ id: "e-1", source: "cache", target: "topic", type: "flow" });
    expect(b.data).toEqual({
      kind: "sync",
      relation: "config",
      targetSide: "left",
      props: { settings: ["a"], dlq: true },
    });
  });

  it("gives each half its own copy of the settings", () => {
    const r = splitEdge([rich], "orders-to-topic", "cache")!;
    expect(r.edges[0].data!.props).not.toBe(r.edges[1].data!.props);
    expect(r.edges[0].data!.props).not.toBe(rich.data!.props);
  });

  it("keeps the order of the other edges, the halves where the edge was", () => {
    const es = [edge("x", "p", "q"), rich, edge("y", "q", "r")];
    expect(splitEdge(es, "orders-to-topic", "cache")!.edges.map((e) => e.id)).toEqual([
      "x",
      "orders-to-topic",
      "e-1",
      "y",
    ]);
  });

  it("picks an id no other edge has", () => {
    const es = [edge("e-1", "p", "q"), edge("e-2", "q", "r"), rich];
    expect(splitEdge(es, "orders-to-topic", "cache")!.second).toBe("e-3");
  });

  it("refuses a missing edge, or a node that's already one of its ends", () => {
    expect(splitEdge([rich], "nope", "cache")).toBeNull();
    expect(splitEdge([rich], "orders-to-topic", "orders")).toBeNull();
    expect(splitEdge([rich], "orders-to-topic", "topic")).toBeNull();
  });

  it("a plain flow stays plain: no empty label or sides appear", () => {
    const r = splitEdge([edge("e", "a", "b")], "e", "n")!;
    expect(r.edges[0].data).toEqual({ kind: "async" });
    expect(r.edges[1].data).toEqual({ kind: "async" });
  });
});

describe("reconnectEdge", () => {
  const e = edge("e", "a", "b", {
    kind: "sync",
    label: "GET",
    relation: "secret",
    sourceSide: "top",
    targetSide: "left",
  });

  it("moves the target end, keeping the id, label, relationship and the source's pinned side", () => {
    const [next] = reconnectEdge([e], "e", "target", "c")!;
    expect(next).toMatchObject({ id: "e", source: "a", target: "c" });
    expect(next.data).toEqual({ kind: "sync", label: "GET", relation: "secret", sourceSide: "top" });
  });

  it("moves the source end and drops the side pinned on the old source", () => {
    const [next] = reconnectEdge([e], "e", "source", "c")!;
    expect(next).toMatchObject({ source: "c", target: "b" });
    expect(next.data).toEqual({ kind: "sync", label: "GET", relation: "secret", targetSide: "left" });
  });

  it("does nothing for the same node, a loop onto the other end, or a missing edge", () => {
    expect(reconnectEdge([e], "e", "target", "b")).toBeNull();
    expect(reconnectEdge([e], "e", "target", "a")).toBeNull();
    expect(reconnectEdge([e], "nope", "target", "c")).toBeNull();
  });

  it("attaches to another side of the same node without losing meaning", () => {
    const [next] = reconnectEdge([e], "e", "target", "b", "bottom")!;
    expect(next).toMatchObject({ id: "e", source: "a", target: "b", data: { ...e.data, targetSide: "bottom" } });
    expect(reconnectEdge([e], "e", "target", "b", "left")).toBeNull();
  });

  it.each([
    ["target", "b", "c", "sourceSide", "top", "targetSide"],
    ["source", "a", "c", "targetSide", "left", "sourceSide"],
  ] as const)(
    "a %s dot reconnect pins that end and preserves the other end's attachment",
    (end, same, other, keptKey, kept, movedKey) => {
      // The same node, another of its dots; then another node's dot.
      const [onSame] = reconnectEdge([e], "e", end, same, "bottom")!;
      expect(onSame).toMatchObject({ id: "e", source: "a", target: "b" });
      expect(onSame.data).toEqual({ ...e.data, [movedKey]: "bottom" });
      expect(onSame.data?.[keptKey]).toBe(kept);
      const [onOther] = reconnectEdge([e], "e", end, other, "right")!;
      expect(onOther).toMatchObject({ id: "e", [end]: other });
      expect(onOther.data).toEqual({ ...e.data, [movedKey]: "right" });
      expect(onOther.data?.[keptKey]).toBe(kept);
    },
  );

  it("pins the new node's dot while retaining the other end's side", () => {
    const [next] = reconnectEdge([e], "e", "target", "c", "right")!;
    expect(next).toMatchObject({ source: "a", target: "c", data: { ...e.data, targetSide: "right" } });
    const [body] = reconnectEdge([next], "e", "target", "d")!;
    expect(body.data).not.toHaveProperty("targetSide");
    expect(body.data?.sourceSide).toBe("top");
  });
});

describe("reinferEdges", () => {
  const card = (id: string, stencil: string) => nodeToFlow({ id, stencil, label: id, x: 0, y: 0 });
  const nodes = [card("api", "service.go"), card("store", "generic.service"), card("other", "service.go")];
  const flow = edgeToFlow({ id: "read", from: "api", to: "store" });
  const kept = edgeToFlow({ id: "kept", from: "other", to: "store", relation: "flow", relationOrigin: "explicit" });
  const away = edgeToFlow({ id: "away", from: "api", to: "other" });
  const edges = [flow, kept, away];

  it("follows a new stencil, there and back, except for a chosen relationship", () => {
    const there = reinferEdges(nodes, edges, new Map([["store", "azure.app-config"]]));
    expect(there.changes).toEqual([{ id: "read", from: "flow", to: "config" }]);
    expect(there.edges[0].data).toMatchObject({ relation: "config", relationOrigin: "inferred" });
    expect(there.edges[1]).toBe(kept);
    expect(there.edges[2]).toBe(away);
    const typed = [nodes[0], card("store", "azure.app-config"), nodes[2]];
    const back = reinferEdges(typed, there.edges, new Map([["store", "generic.service"]]));
    expect(back.changes).toEqual([{ id: "read", from: "config", to: "flow" }]);
    expect(back.edges[0].data).not.toHaveProperty("relation");
    expect(back.edges[0].data).not.toHaveProperty("relationOrigin");
  });

  it("still counts the stencil at the end that didn't change", () => {
    const ends = [card("ci", "github-actions"), card("store", "generic.service")];
    const deploy = [
      edgeToFlow({ id: "ship", from: "ci", to: "store", relation: "deploy", relationOrigin: "inferred" }),
    ];
    // Config is what the new stencil alone would say; the pipeline at the other end keeps it a deployment.
    expect(reinferEdges(ends, deploy, new Map([["store", "azure.app-config"]]))).toEqual({
      edges: deploy,
      changes: [],
    });
  });

  it("returns the same edges when no stencil really changes", () => {
    const same = new Map([["store", "generic.service"]]);
    for (const stencils of [new Map<string, string>(), same, new Map([["missing", "azure.app-config"]])])
      expect(reinferEdges(nodes, edges, stencils)).toEqual({ edges, changes: [] });
    expect(reinferEdges(nodes, edges, same).edges).toBe(edges);
    // Even one whose inferred relationship no longer fits: picking the same stencil isn't a change.
    const stale = [
      edgeToFlow({ id: "stale", from: "api", to: "store", relation: "config", relationOrigin: "inferred" }),
    ];
    expect(reinferEdges(nodes, stale, same).edges).toBe(stale);
  });
});
