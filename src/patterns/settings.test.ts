import { describe, expect, it } from "vitest";
import { validateDiagram } from "../interop/native";
import { edgeProperties } from "../model/simProps";
import type { DiagramEdge, DiagramFile } from "../model/types";
import type { EdgeSimProps } from "../sim/types";
import { PATTERNS, type PatternId } from "./catalog";
import { freshPattern, joined, joinOf } from "./join";

// Nothing a person set on their connection is lost or changed when a pattern goes on it: every setting there is, on a
// connection of each kind, out of every component that can have one, for every pattern.

const caller: NonNullable<EdgeSimProps["caller"]> = {
  ...{ wait: "non-blocking", replyMs: 7, deadlineMs: 1234, poolConnections: 9 },
  retry: { maxAttempts: 3, backoffMs: 111, strategy: "fixed", retryOn: ["timeout"] },
  breaker: { failurePercent: 21 },
  fallback: { latencyMs: 77 },
};
const every: EdgeSimProps = {
  ...{ priority: "critical", endpointId: "charge", requestRouteId: "pay", caller, group: "my-readers", share: 0.5 },
  ...{ dlq: false, deny: false, travelMs: 321, networkDelayMs: 12, filter: ["Order*"], emits: "Paid" },
  requestFilter: { path: { kind: "prefix", value: "/pay" } },
};
const edge = (kind: "sync" | "async", props: EdgeSimProps = every): DiagramEdge => ({
  ...{ id: "yours", from: "a", to: "b", kind, label: "Charge", relationOrigin: "explicit" },
  ...{ sourceSide: "bottom", targetSide: "top", props: structuredClone(props) as Record<string, unknown> },
});
const planning = {
  revision: "p4-w3" as const,
  requestRoutes: [{ id: "pay", address: { method: "POST" as const, path: "/pay" } }],
};

function put(id: PatternId, start: string, end: string, old: DiagramEdge) {
  const ends = { start: { id: "a", stencil: start }, end: { id: "b", stencil: end }, edge: old };
  const join = joinOf(id, ends);
  if (!join || join.way === "there") return undefined;
  const { nodes, edges } = joined(id, freshPattern(id, "LR", new Set(["a", "b", "yours"])), ends, join, planning);
  const d: DiagramFile = {
    ...{ format: "diagrams/v2", title: "Yours", planning, edges },
    nodes: [
      { id: "a", stencil: start, label: "A", x: 0, y: 0 },
      {
        ...{ id: "b", stencil: end, label: "B", x: 900, y: 0 },
        ...(end === "generic.service"
          ? { props: { endpoints: [{ id: "charge", method: "POST", path: "/pay" }] } }
          : {}),
      },
      ...nodes,
    ],
  };
  const result = validateDiagram(d);
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  return {
    edges,
    join,
    own: edges.find((e) => e.id === "yours")!,
    stencils: new Map(d.nodes.map((n) => [n.id, n.stencil])),
  };
}

it("has every setting a connection can have", () => {
  expect([...Object.keys(every), "groupOrigin"].sort()).toEqual(Object.keys(edgeProperties).sort());
});

describe.each(Object.keys(PATTERNS) as PatternId[])("%s", (id) => {
  const cases = ["generic.service", "generic.adc", "generic.topic", "client.browser"].flatMap((start) =>
    ["generic.service", "generic.database", "generic.topic"].flatMap((end) =>
      (["sync", "async"] as const).map((kind) => [start, end, kind] as const),
    ),
  );
  it.each(cases)("from %s to %s, %s", (start, end, kind) => {
    const old = edge(kind);
    const made = put(id, start, end, old);
    if (!made) return;
    const { edges, own, join, stencils } = made;
    // Each setting is there with the value it had, once or more, on a connection of yours or of the pattern.
    for (const [key, value] of Object.entries(every)) {
      const on = edges.filter((e) => JSON.stringify(e.props?.[key]) === JSON.stringify(value));
      if (key === "caller")
        expect(
          edges.some(
            (e) =>
              e.props?.caller &&
              Object.entries(caller).every(
                ([k, v]) => JSON.stringify((e.props!.caller as Record<string, unknown>)[k]) === JSON.stringify(v),
              ),
          ),
          key,
        ).toBe(true);
      else expect(on.length, key).toBeGreaterThan(0);
    }
    expect(own).toMatchObject({ label: "Charge", relationOrigin: "explicit" });
    expect(own.props?.groupOrigin).toBeUndefined();
    for (const e of edges) {
      if (e.from === "a") expect(e.sourceSide).toBe(join.way === "into" || e === own ? "bottom" : undefined);
      if (e.to !== "b") {
        // What B is asked is no business of anything in between.
        expect(e.props?.endpointId).toBeUndefined();
        expect(e.props?.priority).toBeUndefined();
        continue;
      }
      expect(e).toMatchObject({ targetSide: "top", props: { endpointId: "charge", priority: "critical" } });
    }
    // Who calls B now waits as A did, unless A itself still waits.
    const calls = edges.filter((e) => e.to === "b" && e.kind === "sync");
    const waits = edges.filter(
      (e) => e.kind === "sync" && (e.props?.caller as typeof caller | undefined)?.deadlineMs === 1234,
    );
    const still = edges.some((e) => e.from === "a" && e.id === "yours" && e.kind === "sync");
    if (still) expect(waits.map((e) => e.id)).toEqual(["yours"]);
    else expect(waits).toEqual(calls);
    // A service that calls B gives the call the address it had.
    for (const e of calls) if (stencils.get(e.from) === "generic.service") expect(e.props?.requestRouteId).toBe("pay");
  });

  it("goes on some of these connections, so the settings above were really looked at", () => {
    expect(cases.filter(([start, end, kind]) => put(id, start, end, edge(kind))).length).toBeGreaterThan(0);
  });

  it("nothing set, nothing added but what's the pattern's", () => {
    const made = put(id, "generic.service", "generic.service", { ...edge("async", {}), props: undefined });
    if (made) expect(Object.keys(made.own.props ?? {}).filter((k) => k !== "group")).toEqual([]);
  });
});

it("an inferred reader's name follows the reader, your own doesn't", () => {
  const named = put("outbox", "generic.topic", "generic.service", edge("async", { group: "my-readers" }))!;
  expect(named.own.props).toEqual({ group: "my-readers" });
  const inferred = put(
    "outbox",
    "generic.topic",
    "generic.service",
    edge("async", { group: "b", groupOrigin: "inferred" }),
  )!;
  expect(inferred.own.props).toEqual({ group: inferred.own.to, groupOrigin: "inferred" });
});

it("a call that follows a cache miss isn't made a message", () => {
  const after = edge("sync", { caller: { onMiss: "lookup" } });
  const ends = {
    start: { id: "a", stencil: "generic.service" },
    end: { id: "b", stencil: "generic.service" },
    edge: after,
  };
  for (const id of ["load-levelling", "outbox", "dead-letter-queue"] as const) expect(joinOf(id, ends)).toBeUndefined();
  expect(joinOf("rate-limiter", ends)?.way).toBe("into");
  const lookup = { ...ends, end: { id: "b", stencil: "generic.cache" }, edge: edge("sync", {}) };
  expect(joinOf("rate-limiter", lookup)).toBeUndefined();
});
