import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../../model/types";
import { edgeName, fromFlow, toFlow } from "../convert";
import { isSummaryCard, type DiagramFlowEdge, type FlowNode } from "../types";
import { filled } from "./members";
import { collapseAll, createProjection } from "./project";

const shipped = Object.entries(
  import.meta.glob<DiagramFile>("../../examples/*.json", { eager: true, import: "default" }),
).map(([path, d]) => [path.split("/").at(-1)!, d] as const);

const at = (n: FlowNode) => ({
  ...n.position,
  right: n.position.x + (n.measured?.width ?? n.width ?? 220),
  bottom: n.position.y + (n.measured?.height ?? n.height ?? 72),
});
const touch = (a: FlowNode, b: FlowNode) => {
  const [p, q] = [at(a), at(b)];
  return p.x < q.right && q.x < p.right && p.y < q.bottom && q.y < p.bottom;
};
const isCard = (n: { type?: string }) => isSummaryCard(n);

/** Two parts inside a cloud, one of them with a part of its own, and something outside. */
const nested = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "Nested",
  groups: [
    { id: "cloud", label: "Cloud", tone: "aws", x: 300, y: 0, width: 2600, height: 1000 },
    { id: "orders", label: "Orders", tone: "neutral", group: "cloud", x: 340, y: 60, width: 1200, height: 400 },
    { id: "db", label: "Storage", tone: "neutral", group: "orders", x: 900, y: 100, width: 600, height: 300 },
    { id: "mail", label: "Mail", tone: "neutral", group: "cloud", x: 2300, y: 60, width: 500, height: 400 },
    { id: "empty", label: "Empty", tone: "neutral", x: 0, y: 1200, width: 300, height: 200 },
  ],
  nodes: [
    { id: "shop", stencil: "client.web", label: "Shop", x: 0, y: 200 },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "pg", stencil: "postgres", label: "Orders DB", x: 940, y: 150, group: "db" },
    { id: "cache", stencil: "redis.cache", label: "Cache", x: 940, y: 280, group: "db" },
    { id: "send", stencil: "service.go", label: "Sender", x: 2350, y: 120, group: "mail" },
    { id: "bounce", stencil: "service.go", label: "Bounces", x: 2350, y: 300, group: "mail" },
  ],
  edges: [
    { id: "s-a", from: "shop", to: "api", label: "HTTPS", kind: "sync" },
    { id: "a-p", from: "api", to: "pg", label: "SQL", kind: "sync" },
    { id: "a-c", from: "api", to: "cache", kind: "sync" },
    { id: "p-s", from: "pg", to: "send", label: "CDC", waypoints: [{ x: 1900, y: 300 }] },
    { id: "a-s", from: "api", to: "send", label: "OrderPlaced" },
    { id: "b-a", from: "bounce", to: "api", label: "Bounced" },
    { id: "a-dep", from: "api", to: "bounce", relation: "depends" },
    { id: "s-dep", from: "send", to: "api", relation: "depends" },
    { id: "s-dep2", from: "bounce", to: "pg", relation: "config" },
  ],
});
const project = (d: DiagramFile, ...ids: string[]) => {
  const { nodes, edges } = toFlow(d);
  return createProjection()(nodes, edges, new Set(ids), d.direction ?? "LR")!;
};
const ends = (edges: readonly DiagramFlowEdge[]) =>
  Object.fromEntries(edges.map((e) => [e.id, `${e.source} > ${e.target}`]));

describe("collapsing", () => {
  it("draws one card per outermost collapsed boundary, and leaves the document alone", () => {
    const { nodes, edges } = toFlow(nested());
    const before = JSON.stringify([nodes, edges]);
    const s = createProjection()(nodes, edges, new Set(["orders", "db"]))!;
    expect(JSON.stringify([nodes, edges])).toBe(before);
    expect(s.nodes.filter(isCard).map((n) => n.id)).toEqual(["group:orders"]);
    expect(Object.fromEntries(s.cardOf)).toEqual({
      "group:db": "orders",
      api: "orders",
      pg: "orders",
      cache: "orders",
    });
    expect(s.hiddenBy("pg")).toEqual(["db", "orders"]);
    expect(s.nodes.map((n) => n.id)).toEqual([
      "group:cloud",
      "group:orders",
      "group:mail",
      "group:empty",
      "shop",
      "send",
      "bounce",
    ]);
    expect(s.nodes.find(isCard)!.data).toMatchObject({ count: 3, label: "Orders" });
  });

  it("keeps a boundary around nothing, and answers nothing when no card is left to draw", () => {
    expect(project(nested(), "empty")).toBeUndefined();
    expect(project(nested(), "gone")).toBeUndefined();
  });

  it("draws one line per direction and way of talking; one connection stays itself", () => {
    const s = project(nested(), "orders", "mail");
    expect(ends(s.edges)).toEqual({
      "s-a": "shop > group:orders",
      "rolled:group:orders>group:mail:async": "group:orders > group:mail",
      "b-a": "group:mail > group:orders",
      // Dependencies share one line, pointing where most of them do.
      "rolled:group:mail>group:orders:needs": "group:mail > group:orders",
    });
    const rolled = s.edges.find((e) => e.id.endsWith(":async"))!;
    expect(rolled).toMatchObject({
      selectable: false,
      data: { label: "2 connections", names: "2 connections\nCDC\nOrderPlaced" },
    });
    // One of the three points the other way: the line says so, by the names of its ends.
    const mutual = "“Mail” and “Orders” depend on each other";
    const needs = s.edges.find((e) => e.id.endsWith(":needs"))!;
    expect(needs.data).toMatchObject({ label: "3 connections", mutual });
    expect(needs.data!.names).toBe(`${mutual}\n3 connections\nAPI → Bounces\nSender → API\nBounces → Orders DB`);
    expect(rolled.data!.mutual).toBeUndefined();
    expect(edgeName(needs, String)).toBe(`${mutual}: 3 connections`);
    const d = nested();
    d.edges = d.edges.filter((e) => e.id !== "a-dep");
    const oneWay = project(d, "orders", "mail").edges.find((e) => e.id.endsWith(":needs"))!;
    expect(oneWay.data!.mutual).toBeUndefined();
    // Inside a card: not drawn.
    expect(s.drawnAs.has("a-p")).toBe(false);
    // A bend belongs to the document's places.
    expect(project(nested(), "mail").edges.find((e) => e.id === "p-s")!.data!.waypoints).toBeUndefined();
  });

  it("lists a line's connections by label or by their ends, once each, and no more than fit", () => {
    const names = (edges: DiagramFile["edges"]) =>
      project({ ...nested(), edges }, "orders", "mail").edges[0].data!.names!.split("\n");
    const many = (count: number, label: (i: number) => string | undefined) =>
      Array.from({ length: count }, (_, i) => ({ id: `e${i}`, from: "api", to: "send", label: label(i) }));
    expect(names([...many(3, () => undefined), { id: "x", from: "pg", to: "send", label: "CDC" }])).toEqual([
      "4 connections",
      "API → Sender ×3",
      "CDC",
    ]);
    expect(names(many(8, (i) => `Topic ${i}`))).toHaveLength(9);
    // Two in one line, and what isn't listed is counted in connections.
    const long = names(many(12, (i) => `Topic ${i >> (i < 2 ? 1 : 0)}`));
    expect(long).toHaveLength(9);
    expect([long[1], long[8]]).toEqual(["Topic 0 ×2", "and 4 more"]);
  });

  it("knows which boundaries hold a component, in the document and in what's drawn", () => {
    const d = nested();
    d.groups!.push({ id: "around", label: "Around nothing", x: -900, y: 0, width: 500, height: 500 });
    d.groups!.push({ id: "in", label: "In it", group: "around", x: -800, y: 100, width: 200, height: 200 });
    d.annotations = [{ id: "note", kind: "note", text: "Later", group: "in", x: -780, y: 150, width: 100, height: 80 }];
    const { nodes, edges } = toFlow(d);
    expect([...filled(nodes)].sort()).toEqual(["cloud", "db", "mail", "orders"]);
    const s = createProjection()(nodes, edges, new Set(["orders", "mail"]))!;
    // Nothing but cards in it now: still something to sum up.
    expect([...filled(s.nodes)]).toEqual(["cloud"]);
  });

  it("puts what has no boundary recorded into the one drawn around it", () => {
    const d = nested();
    for (const n of d.nodes) delete n.group;
    for (const g of d.groups!) delete g.group;
    expect([...project(d, "orders").cardOf.keys()].sort()).toEqual(["api", "cache", "group:db", "pg"]);
  });

  it("draws the same objects again when nothing about them changed", () => {
    const { nodes, edges } = toFlow(nested());
    const run = createProjection();
    const ids = new Set(["orders", "mail"]);
    const first = run(nodes, edges, ids)!;
    const second = run([...nodes], [...edges], ids)!;
    expect(second.nodes.every((n, i) => n === first.nodes[i])).toBe(true);
    expect(second.edges.every((e, i) => e === first.edges[i])).toBe(true);
    const renamed = nodes.map((n) =>
      n.id === "group:mail" ? ({ ...n, data: { ...n.data, label: "Post" } } as FlowNode) : n,
    );
    const third = run(renamed, edges, ids)!;
    expect(third.nodes.filter((n, i) => n !== first.nodes[i]).map((n) => n.id)).toEqual(["group:mail"]);
  });

  it("keeps what was clicked where it was", () => {
    const { nodes, edges } = toFlow(nested());
    const s = createProjection()(nodes, edges, new Set(["mail"]), "LR", { id: "group:mail", x: 123, y: 45 })!;
    expect(s.nodes.find((n) => n.id === "group:mail")!.position).toEqual({ x: 123, y: 45 });
  });
});

describe("Collapse all", () => {
  const all = (d: DiagramFile) => collapseAll(toFlow(d).nodes);
  it("collapses the outermost parts, and keeps the frame around most of them open", () => {
    expect(all(nested())).toEqual(["orders", "mail"]);
  });
  it("has nothing to offer when one card would stand for nearly everything", () => {
    const d = nested();
    d.groups = d.groups!.slice(0, 1);
    for (const n of d.nodes) if (n.group) n.group = "cloud";
    expect(all(d)).toEqual([]);
    expect(all({ ...d, groups: undefined, nodes: d.nodes.map(({ group: _, ...n }) => n) })).toEqual([]);
  });
  it("gives the shipped orders example its five parts", () => {
    const orders = shipped.find(([name]) => name === "aws-serverless-orders.json")![1];
    expect(all(orders)).toEqual(["ordering", "reconciliation", "fulfilment", "updates", "archive"]);
  });
});

describe.each(shipped)("%s, every way of collapsing it", (_name, d) => {
  const { meta, nodes, edges } = toFlow(d);
  const boundaries = (d.groups ?? []).map((g) => g.id);
  const ways = [collapseAll(nodes), boundaries, ...boundaries.map((id) => [id])].filter((w) => w.length);
  it.runIf(ways.length)("draws everything once, clear of each other, and accounts for every connection", () => {
    for (const way of ways) {
      const s = createProjection()(nodes, edges, new Set(way), d.direction ?? "LR");
      if (!s) continue;
      const ids = new Set(s.nodes.map((n) => n.id));
      expect(ids.size).toBe(s.nodes.length);
      // Everything is drawn or inside exactly one card.
      for (const n of nodes) expect(ids.has(n.id), n.id).toBe(!s.cardOf.has(n.id));
      const solid = s.nodes.filter(
        (n) => n.type !== "boundary" && !(n.type === "annotation" && n.data.kind === "zone"),
      );
      for (const card of s.nodes.filter(isCard))
        for (const other of solid)
          if (other !== card) expect(touch(card, other), `${way}: ${card.id} ${other.id}`).toBe(false);
      // No line ends in nothing, and a connection without a line is inside one card.
      for (const e of s.edges) expect(ids.has(e.source) && ids.has(e.target), e.id).toBe(true);
      for (const e of edges) {
        const drawn = s.drawnAs.get(e.id);
        if (drawn) expect(s.edges.some((x) => x.id === drawn)).toBe(true);
        else expect(s.cardOf.get(e.source)).toBe(s.cardOf.get(e.target));
      }
      // What isn't collapsed keeps its order along the flow.
      const kept = nodes.filter((n) => n.type === "diagram" && ids.has(n.id));
      const x = new Map(s.nodes.map((n) => [n.id, n.position.x]));
      for (const a of kept)
        for (const b of kept) if (a.position.x < b.position.x) expect(x.get(a.id)!).toBeLessThanOrEqual(x.get(b.id)!);
    }
    expect(fromFlow(meta, nodes, edges)).toEqual(fromFlow(meta, toFlow(d).nodes, toFlow(d).edges));
  });
});
