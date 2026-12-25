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
    expect(after.results[0].added).toHaveLength(Object.keys(shape.parts).length - 1);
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

  it("can be renamed and connected in the same batch", () => {
    const { diagram } = run(
      shop(),
      { op: "add_pattern", pattern: "outbox", from: "Web shop", key: "orders" },
      { op: "update", target: "orders", label: "Order service" },
      { op: "connect", from: "orders", to: "Service 1" },
    );
    const id = diagram.nodes.find((n) => n.label === "Order service")!.id;
    expect(diagram.edges.some((e) => e.from === id && e.to === "s1")).toBe(true);
  });

  it("says why it can't be added, and changes nothing", () => {
    const old = { ...shop(), format: "diagrams/v1" as const, planning: undefined };
    for (const [d, op, error] of [
      [old, { pattern: "outbox" }, /newer model/],
      [shop(), { pattern: "outbox", to: "Billing" }, /needs from/],
      [shop(), { pattern: "outbox", from: "Billing", to: "Service 1" }, /No connection/],
      [shop(), { pattern: "cqrs", from: "Web shop", to: "Billing" }, /can't go on that connection/],
    ] as [DiagramFile, Omit<Extract<DiagramOp, { op: "add_pattern" }>, "op">, RegExp][]) {
      const r = applyOps(d, [{ op: "add_pattern", ...op }]);
      expect(r.ok).toBe(false);
      expect(r.errors[0].error).toMatch(error);
      expect(r.diagram).toBe(d);
    }
  });
});
