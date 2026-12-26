import { describe, expect, it } from "vitest";
import { estimateCardSize } from "../canvas/nodes/size";
import { overlaps } from "../canvas/placement";
import { validateDiagram } from "../interop/native";
import { PLANNING_REVISIONS } from "../model/revisions";
import type { DiagramFile } from "../model/types";
import { PATTERNS, type PatternId, type PatternShape } from "../patterns/catalog";
import { applyOps } from "./ops";
import { edit_diagramSchema } from "./schemas";
import type { DiagramOp } from "./index";

const ids = Object.keys(PATTERNS) as PatternId[];
/** Twelve cards in two rows, so that what's added isn't half of it: the batch then keeps everything where it is. */
const shop = (): DiagramFile => ({
  format: "diagrams/v2",
  title: "Shop",
  planning: { revision: PLANNING_REVISIONS.at(-1)! },
  groups: [{ id: "core", label: "Core", tone: "neutral", x: -40, y: -60, width: 760, height: 200 }],
  nodes: [
    { id: "web", stencil: "generic.service", label: "Web shop", x: 0, y: 0, group: "core" },
    { id: "bill", stencil: "generic.service", label: "Billing", x: 440, y: 0, group: "core" },
    ...Array.from({ length: 10 }, (_, i) => ({
      ...{ id: `s${i}`, stencil: "generic.service", label: `Service ${i}` },
      ...{ x: i * 300, y: 600 },
    })),
  ],
  edges: [{ id: "call", from: "web", to: "bill", kind: "async", label: "Order placed" }],
});
const run = (d: DiagramFile, ...ops: DiagramOp[]) => {
  const r = applyOps(d, ops);
  expect(r.errors).toEqual([]);
  expect(validateDiagram(r.diagram).ok).toBe(true);
  return r;
};
const clear = ({ nodes }: DiagramFile) => {
  const boxes = nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b), `${a.id} on ${b.id}`).toBe(false)));
};

describe("add_pattern", () => {
  it("offers every pattern by name", () => {
    const schema = JSON.stringify(edit_diagramSchema);
    expect(schema).toContain(`"pattern":{"type":"string","enum":${JSON.stringify(ids)}}`);
  });

  it.each(ids)("%s: by itself, and after a node, without moving or covering anything", (pattern) => {
    const shape: PatternShape = PATTERNS[pattern];
    const alone = run(shop(), { op: "add_pattern", pattern });
    clear(alone.diagram);
    expect(alone.results[0].added).toHaveLength(Object.keys(shape.parts).length);

    const after = run(shop(), { op: "add_pattern", pattern, from: "Web shop", key: "p" });
    clear(after.diagram);
    // The web shop is a service: where that is a part of the pattern, no second one is added, nor what called it.
    const { part = shape.starter, without = [] } = shape.host ?? {};
    const left = new Set([shape.starter, part, ...without]);
    expect(after.results[0].added).toHaveLength(Object.keys(shape.parts).length - left.size);
    expect(after.results[0].yours).toEqual([{ id: "web", part: shape.parts[part].label }]);
    expect(after.diagram.edges.some((e) => e.from === "web" && e.to === after.results[0].id)).toBe(true);
    for (const { diagram } of [alone, after])
      for (const n of shop().nodes) expect(diagram.nodes.find((m) => m.id === n.id)).toEqual(n);
  });

  it("goes on a connection, which keeps its name", () => {
    const { diagram, results } = run(shop(), {
      ...{ op: "add_pattern", pattern: "dead-letter-queue", from: "Web shop", to: "Billing" },
    });
    clear(diagram);
    const first = diagram.edges.find((e) => e.id === "call")!;
    expect(first).toMatchObject({ from: "web", to: results[0].id, label: "Order placed" });
    expect(diagram.edges.filter((e) => e.from === "web")).toHaveLength(1);
    expect(diagram.edges.some((e) => e.to === "bill")).toBe(true);
    for (const { id } of results[0].added!) expect(diagram.nodes.find((n) => n.id === id)!.group).toBe("core");
  });

  const waits = () => {
    const d = shop();
    d.edges[0].kind = "sync";
    d.edges[0].props = { caller: { deadlineMs: 700 } };
    return d;
  };

  it("sets a circuit breaker on a call, and draws nothing", () => {
    const before = waits();
    const { diagram, results } = run(before, {
      ...{ op: "add_pattern", pattern: "circuit-breaker", from: "Web shop", to: "Billing", key: "call" },
    });
    expect(diagram.nodes).toEqual(before.nodes);
    expect(diagram.groups).toEqual(before.groups);
    const [edge] = diagram.edges;
    expect(edge).toMatchObject({
      ...before.edges[0],
      props: { caller: { deadlineMs: 700, breaker: { failurePercent: 50 }, fallback: { latencyMs: 5 } } },
    });
    expect(results[0]).toMatchObject({
      ...{ id: "call", added: [], connection: edge },
      yours: [
        { id: "web", part: "Product page" },
        { id: "bill", part: "Reviews" },
      ],
    });
    // Asked for again, it says so.
    const again = applyOps(diagram, [{ op: "add_pattern", pattern: "circuit-breaker", from: "web", to: "bill" }]);
    expect(again.errors[0].error).toMatch(/has the circuit-breaker settings already/);
  });

  it("adds a cache beside a call, which looks there first", () => {
    const { diagram, results } = run(waits(), {
      ...{ op: "add_pattern", pattern: "cache-aside", from: "Web shop", to: "Billing", key: "cache" },
    });
    clear(diagram);
    expect(results[0].added).toEqual([{ id: results[0].id, label: "Cache" }]);
    const lookup = diagram.edges.find((e) => e.to === results[0].id)!;
    expect(diagram.edges.find((e) => e.id === "call")!.props).toEqual({
      caller: { deadlineMs: 700, onMiss: lookup.id },
    });
  });

  it("puts an outbox between two services: the second hears of it by the connection it had", () => {
    const { diagram, results } = run(shop(), {
      ...{ op: "add_pattern", pattern: "outbox", from: "Web shop", to: "Billing" },
    });
    clear(diagram);
    expect(results[0].added!.map((n) => n.label)).toEqual(["Orders database", "Outbox", "Relay", "Order events"]);
    const topic = results[0].added![3].id;
    expect(results[0].connection).toMatchObject({ id: "call", from: topic, to: "bill", label: "Order placed" });
    expect(diagram.edges.filter((e) => e.from === "web").map((e) => e.to)).toEqual([results[0].id]);
  });

  it("an outbox after a service that routes by a table: the table still sends to its own connection", () => {
    const d = shop();
    d.planning = { ...d.planning!, requestRoutes: [] };
    const routeTable = { rules: [], default: { targets: [{ edgeId: "call", weight: 100 }] } };
    d.nodes[0].props = { routeTable };
    const { diagram, results } = run(d, { op: "add_pattern", pattern: "outbox", from: "Web shop", to: "Billing" });
    expect(diagram.nodes[0].props).toEqual({ routeTable });
    expect(diagram.edges.find((e) => e.id === "call")).toMatchObject({ from: "web", to: results[0].id });
    expect(diagram.edges.find((e) => e.to === "bill")).toMatchObject({ kind: "async", label: "Order placed" });
  });

  it("stays out of a boundary that would have to grow over its neighbour, as on the canvas", () => {
    const walled = (gap: number): DiagramFile => {
      const d = shop();
      d.groups = [
        { ...d.groups![0], width: 320, height: 160 },
        { id: "next", label: "Next", tone: "neutral", x: 280 + gap, y: -60, width: 320, height: 160 },
      ];
      Object.assign(d.nodes[1], { x: 320 + gap, group: "next" });
      // Nothing above or below either.
      const wall = [-240, 160].flatMap((y) => [-300, 0, 300, 600].map((x) => ({ x, y })));
      d.nodes.push(
        ...[...wall, { x: -340, y: 0 }].map((at, i) => ({
          ...{ id: `w${i}`, stencil: "generic.service", label: `Wall ${i}`, ...at },
        })),
      );
      return d;
    };
    for (const pattern of ids)
      for (const gap of [40, 1000]) {
        const before = walled(gap);
        const { diagram, results } = run(
          before,
          { op: "add_pattern", pattern, from: "Web shop" },
          { op: "add_pattern", pattern, from: "Web shop" },
        );
        clear(diagram);
        const [core, next] = diagram.groups!;
        expect(overlaps(core, next), `${pattern}: one boundary over the other`).toBe(false);
        const added = new Set(results.flatMap((r) => r.added!.map((n) => n.id)));
        for (const n of diagram.nodes) {
          const box = { ...n, ...estimateCardSize(n.label, n.sublabel) };
          for (const g of [core, next])
            if (n.group !== g.id) expect(overlaps(g, box), `${g.id} over ${n.id}`).toBe(false);
          if (!added.has(n.id)) expect(n).toEqual(before.nodes.find((o) => o.id === n.id));
        }
        expect(next).toEqual(before.groups![1]);
      }
  });

  it("can be renamed and connected in the same batch", () => {
    const { diagram } = run(
      shop(),
      { op: "add_pattern", pattern: "outbox", from: "Web shop", key: "saved" },
      { op: "update", target: "saved", label: "Shop database" },
      { op: "connect", from: "saved", to: "Service 1" },
    );
    const id = diagram.nodes.find((n) => n.label === "Shop database")!.id;
    expect(diagram.edges.some((e) => e.from === id && e.to === "s1")).toBe(true);
  });

  it("says why it can't be added, and changes nothing", () => {
    const old = { ...shop(), format: "diagrams/v1" as const, planning: undefined };
    for (const [d, op, error] of [
      [old, { pattern: "outbox" }, /newer model/],
      [shop(), { pattern: "outbox", to: "Billing" }, /needs from/],
      [shop(), { pattern: "outbox", from: "Billing", to: "Service 1" }, /No connection/],
      [shop(), { pattern: "cqrs", from: "Web shop", to: "Billing" }, /can't go on that connection/],
      // Nobody waits for Billing's answer there, so nobody can go on without it.
      [shop(), { pattern: "circuit-breaker", from: "Web shop", to: "Billing" }, /can't go on that connection/],
    ] as [DiagramFile, Omit<Extract<DiagramOp, { op: "add_pattern" }>, "op">, RegExp][]) {
      const r = applyOps(d, [{ op: "add_pattern", ...op }]);
      expect(r.ok).toBe(false);
      expect(r.errors[0].error).toMatch(error);
      expect(r.diagram).toBe(d);
    }
  });
});
