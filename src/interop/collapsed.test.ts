import { describe, expect, it } from "vitest";
import { fromFlow, toFlow } from "../canvas/convert";
import { makePayload, parsePayload, remapPayload } from "../editor/clipboard";
import { collapsedIds, withCollapsed } from "../model/collapsed";
import { diagramDiff } from "../model/diagramDiff";
import type { DiagramFile } from "../model/types";
import { drawioPageToDiagram, readDrawio } from "./drawio/read";
import { diagramToDrawio } from "./drawio/write";
import { parseNative, preserveUnknown, serializeNative, validateDiagram } from "./native";

const file = (group: Record<string, unknown> = { collapsed: true }) =>
  ({
    format: "diagrams/v1",
    title: "Orders",
    nodes: [{ id: "api", stencil: "service.node", label: "API", x: 40, y: 60, group: "core" }],
    edges: [],
    groups: [
      { id: "core", label: "Core", tone: "aws", x: 0, y: 0, width: 400, height: 300, ...group },
      { id: "edge", label: "Edge", tone: "aws", x: 600, y: 0, width: 400, height: 300 },
    ],
  }) as DiagramFile;
const read = (d: DiagramFile) => {
  const r = validateDiagram(d);
  if (!r.ok) throw new Error(r.error);
  return r.diagram;
};
/** What the canvas saves: what it carries, plus what the file had that it doesn't. */
const saved = (d: DiagramFile, edit = (_: DiagramFile) => {}, collapsed = collapsedIds(d)) => {
  const flow = toFlow(d);
  const now = withCollapsed(fromFlow(flow.meta, flow.nodes, flow.edges), collapsed);
  edit(now);
  // As it's stored: JSON leaves undefined fields out.
  return preserveUnknown(JSON.parse(JSON.stringify(now)) as DiagramFile, d);
};

describe("a boundary's collapsed field", () => {
  it("is kept by the native file, a save and an edit", () => {
    const opened = parseNative(serializeNative(file()));
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.diagram.groups!.map((g) => g.collapsed)).toEqual([true, undefined]);
    expect(saved(opened.diagram).groups![0].collapsed).toBe(true);
    expect(saved(opened.diagram, (d) => (d.groups![0].label = "Ordering")).groups![0]).toMatchObject({
      label: "Ordering",
      collapsed: true,
    });
  });

  it("follows what the person has collapsed, not what the file said", () => {
    expect(saved(file(), undefined, new Set()).groups![0]).not.toHaveProperty("collapsed");
    expect(saved(file(), undefined, new Set(["edge", "gone"])).groups!.map((g) => g.collapsed)).toEqual([
      undefined,
      true,
    ]);
  });

  it.each([false, null, 1, "true", {}])("reads %j as expanded and doesn't write it back", (collapsed) => {
    const d = read(file({ collapsed }));
    expect("collapsed" in d.groups![0]).toBe(false);
    expect(serializeNative(d)).not.toContain("collapsed");
  });

  it("goes through draw.io, and leaves other files' bytes alone", async () => {
    const xml = diagramToDrawio(file());
    expect(xml.match(/dg_collapsed="true"/g)).toHaveLength(1);
    expect(xml.replace(' dg_collapsed="true"', "")).toBe(diagramToDrawio(file({})));
    const { diagram } = await drawioPageToDiagram((await readDrawio(xml)).pages[0]);
    expect(diagram.groups!.map((g) => g.collapsed)).toEqual([true, undefined]);
  });

  it("isn't a change when two diagrams are compared", () => {
    for (const [before, after] of [
      [file(), file({})],
      [file({}), file()],
    ])
      expect(diagramDiff(before, after)).toMatchObject({ hasChanges: false, summary: "no changes" });
    const diff = diagramDiff(file(), file({ label: "Ordering" }));
    expect(diff.updated.groups).toEqual(["core"]);
  });

  it("isn't copied: a pasted boundary arrives expanded", () => {
    const flow = toFlow(file());
    const payload = makePayload(fromFlow(flow.meta, flow.nodes, flow.edges), [], ["core"])!;
    const taken = { nodes: new Set<string>(), edges: new Set<string>(), groups: new Set(["core"]) };
    const pasted = remapPayload(parsePayload(JSON.stringify(payload))!, taken, { x: 0, y: 0 });
    expect(pasted.groups).toHaveLength(1);
    expect(pasted.groups[0].collapsed).toBeUndefined();
  });
});

it("a corner radius reset to the default stays reset after a save", () => {
  const d = read({
    ...file({ borderRadius: 8 }),
    annotations: [{ id: "n", kind: "note", text: "Hi", x: 0, y: 400, width: 200, height: 80, borderRadius: 8 }],
  });
  const now = saved(d, (next) => {
    delete next.groups![0].borderRadius;
    delete next.annotations![0].borderRadius;
  });
  expect(now.groups![0].borderRadius).toBeUndefined();
  expect(now.annotations![0].borderRadius).toBeUndefined();
});
