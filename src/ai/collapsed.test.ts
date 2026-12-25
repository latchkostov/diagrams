import { describe, expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import { collapsedIds, withCollapsed, withoutCollapsed } from "../model/collapsed";
import { diagramDiff } from "../model/diagramDiff";
import type { DiagramFile } from "../model/types";
import { applyOps, describeDiagram, type DiagramOp } from "./index";
import { planTurn } from "./ui/apply";
import { buildTools, type AgentChange } from "./webmcp/tools";

const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", x: 300, y: 0, width: 1700, height: 500, collapsed: true },
    { id: "mail", label: "Mail", x: 2300, y: 0, width: 700, height: 500 },
    { id: "empty", label: "Later", x: 0, y: 2000, width: 700, height: 500 },
  ],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200 },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
  ],
  edges: [{ id: "w-a", from: "web", to: "api", kind: "sync" }],
};
const shut = (d: DiagramFile) => [...collapsedIds(d)];

describe("reading", () => {
  it("marks the collapsed boundaries, and says how many there are", () => {
    const text = describeDiagram(shop);
    expect(text).toContain("3 boundaries (1 collapsed)");
    expect(text).toContain('boundary "orders" "Orders" (neutral, collapsed): "api"');
    expect(text).toContain('boundary "mail" "Mail" (neutral): "sender"');
    expect(describeDiagram(withoutCollapsed(shop))).not.toContain("collapsed");
    expect(JSON.parse(describeDiagram(shop, { format: "json" })).groups[0].collapsed).toBe(true);
  });
});

describe("the ops", () => {
  it("collapse and expand, in the file too, without being a change to the diagram", () => {
    const r = applyOps(shop, [
      { op: "update", target: "Mail", collapsed: true },
      { op: "update", target: "Orders", collapsed: false },
    ]);
    expect(r).toMatchObject({ ok: true, collapsed: { mail: true, orders: false } });
    expect(r.summary).toBe("1 boundary collapsed, 1 boundary expanded");
    expect(shut(r.diagram)).toEqual(["mail"]);
    expect(diagramDiff(shop, r.diagram).hasChanges).toBe(false);
  });

  it("collapse a new boundary, and say so with the rest", () => {
    const r = applyOps(shop, [{ op: "add_boundary", label: "Front", members: ["web"], collapsed: true }]);
    expect(r.summary).toMatch(/^\+1 boundary, .*1 boundary collapsed$/);
    expect(shut(r.diagram)).toEqual(["orders", r.results[0].id]);
  });

  it("leave the others alone, and need something to sum up", () => {
    expect(applyOps(shop, [{ op: "update", target: "api", label: "Orders API" }]).collapsed).toBeUndefined();
    const r = applyOps(shop, [{ op: "update", target: "Later", collapsed: true }]);
    expect(r).toMatchObject({ ok: true, summary: "no changes" });
    expect(r.warnings).toEqual(['Boundary "empty" has nothing in it, so it can\'t be collapsed.']);
    expect(shut(r.diagram)).toEqual(["orders"]);
    // Filled in the same batch, it can.
    const filled = applyOps(shop, [
      { op: "update", target: "Later", collapsed: true },
      { op: "add_node", kind: "Redis", label: "Cache", in: "empty" },
    ]);
    expect(shut(filled.diagram)).toEqual(["orders", "empty"]);
  });

  it.each<[string, DiagramOp, RegExp]>([
    ["a component", { op: "update", target: "web", collapsed: true }, /collapsed require a boundary/],
    ["a connection", { op: "update", target: "w-a", collapsed: true }, /Connection updates support/],
    ["a word", { op: "update", target: "orders", collapsed: "yes" as never }, /invalid operation or fields/],
  ])("refuse %s", (_what, op, why) => {
    const r = applyOps(shop, [op]);
    expect(r.ok).toBe(false);
    expect(r.errors[0].error).toMatch(why);
  });
});

/** An editor whose person has `ids` collapsed; `opens` is what an edit opens (summary/lock.ts). */
const seenBy = (ids: string[], opens: string[] = []) => {
  let now = new Set(ids);
  let d = withoutCollapsed(shop);
  const run = vi.fn((_: "show", ...next: string[]) => void (now = new Set(next)));
  const editor = {
    getDiagram: () => d,
    applyDiagram: (next: DiagramFile) => {
      const diff = diagramDiff(d, next);
      d = withoutCollapsed(next);
      if (diff.hasChanges) for (const id of opens) now.delete(id);
      return diff;
    },
    summary: { saved: (d: DiagramFile) => withCollapsed(d, now), run },
  } as unknown as EditorApi;
  const changes: AgentChange[] = [];
  const tools = buildTools({
    getEditor: () => editor,
    documentId: () => "doc",
    onApplied: (c) => void changes.push(c),
    newDiagram: vi.fn(),
    shareLink: vi.fn(),
  });
  const call = (name: string, input: Record<string, unknown>) =>
    tools.find((t) => t.name === name)!.run(input, new AbortController().signal);
  return { call, changes, run, now: () => [...now], editor };
};

describe("an agent in the page", () => {
  it("reads what this person has collapsed", async () => {
    expect(await seenBy(["mail"]).call("describe_diagram", {})).toContain(
      'boundary "mail" "Mail" (neutral, collapsed)',
    );
  });

  it("collapses for this person: a turn that says so, and no step to undo", () => {
    const it = seenBy([]);
    const reply = it.call("edit_diagram", { ops: [{ op: "update", target: "Mail", collapsed: true }] });
    expect(reply).toMatchObject({ ok: true, summary: "1 boundary collapsed" });
    expect(reply).not.toHaveProperty("undo");
    expect(it.now()).toEqual(["mail"]);
    expect(it.changes).toEqual([expect.objectContaining({ summary: "1 boundary collapsed", changed: ["mail"] })]);
    expect(it.changes[0]).not.toHaveProperty("historyKey");
    // Asked again, there's nothing to do and nothing to tell.
    expect(it.call("edit_diagram", { ops: [{ op: "update", target: "Mail", collapsed: true }] })).toMatchObject({
      changed: false,
    });
    expect(it.changes).toHaveLength(1);
  });

  it("leaves open what its edit opened, and points at the change", () => {
    const it = seenBy(["orders", "mail"], ["orders"]);
    it.call("edit_diagram", { ops: [{ op: "update", target: "api", label: "Orders API" }] });
    expect(it.now()).toEqual(["mail"]);
    expect(it.run).not.toHaveBeenCalled();
    expect(it.changes[0]).toMatchObject({ changed: ["api"], historyKey: expect.any(String) });
  });

  it("closes it again when asked to in the same call, and points at the card", () => {
    const it = seenBy(["orders", "mail"], ["orders"]);
    const reply = it.call("edit_diagram", {
      ops: [
        { op: "update", target: "api", label: "Orders API" },
        { op: "update", target: "orders", collapsed: true },
      ],
    });
    expect(new Set(it.now())).toEqual(new Set(["orders", "mail"]));
    expect(it.changes[0].changed).toEqual(["api", "orders"]);
    expect(reply).toMatchObject({ summary: "1 changed", undo: expect.any(String) });
  });

  it("a dry run collapses nothing", () => {
    const it = seenBy([]);
    it.call("edit_diagram", { dryRun: true, ops: [{ op: "update", target: "Mail", collapsed: true }] });
    expect(it.now()).toEqual([]);
  });
});

describe("a pasted reply", () => {
  it("that only collapses is something to apply, unless it's so already", () => {
    const ops: DiagramOp[] = [{ op: "update", target: "orders", collapsed: true }];
    expect(planTurn(withoutCollapsed(shop), { ok: true, kind: "ops", ops })).toMatchObject({
      hasChanges: true,
      collapsed: { orders: true },
    });
    expect(planTurn(shop, { ok: true, kind: "ops", ops })).toMatchObject({ hasChanges: false });
  });

  it("with a whole file opens as the file says", () => {
    const file = { ...withCollapsed(shop, new Set(["mail"])) } as unknown as Record<string, unknown>;
    expect(planTurn(shop, { ok: true, kind: "file", file })).toMatchObject({
      hasChanges: true,
      collapsed: { orders: false, mail: true, empty: false },
    });
  });
});
