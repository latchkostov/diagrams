import { expect, it } from "vitest";
import type { DiagramFile } from "../../model/types";
import { toFlow } from "../convert";
import type { FlowNode } from "../types";
import { canCollapse, filled } from "./members";

// Nothing here loads the summary's own code: the canvas asks before that has arrived.

const file: DiagramFile = {
  format: "diagrams/v1",
  title: "Parts",
  groups: [
    { id: "outer", label: "Outer", x: 0, y: 0, width: 2000, height: 900 },
    { id: "inner", label: "Inner", group: "outer", x: 100, y: 100, width: 800, height: 400 },
    { id: "empty", label: "Empty", x: 3000, y: 0, width: 400, height: 300 },
    { id: "notes", label: "Notes", x: 4000, y: 0, width: 400, height: 300 },
    { id: "older", label: "Older", x: 5000, y: 0, width: 600, height: 400 },
  ],
  nodes: [
    { id: "api", stencil: "service.node", label: "API", x: 200, y: 200, group: "inner" },
    // From before boundaries were recorded: drawn inside one.
    { id: "old", stencil: "service.node", label: "Old", x: 5100, y: 100 },
  ],
  annotations: [{ id: "n", kind: "note", text: "Later", group: "notes", x: 4050, y: 50, width: 160, height: 100 }],
  edges: [],
};

it("knows at once which boundaries have something to collapse", () => {
  const { nodes } = toFlow(file);
  expect(file.groups!.map((g) => g.id).filter((id) => canCollapse(nodes, id))).toEqual(["outer", "inner", "older"]);
  expect([...filled(nodes)].sort()).toEqual(["inner", "older", "outer"]);
});

it("reads no further than the first component in a boundary, on every change while it's selected", () => {
  let reads = 0;
  const { nodes } = toFlow(file);
  const [api] = nodes.filter((n) => n.id === "api");
  const many = Array.from({ length: 5000 }, (_, i) => {
    const data = { ...api.data, group: i % 2 ? "inner" : "outer" };
    return {
      ...api,
      id: `n${i}`,
      get data() {
        reads++;
        return data;
      },
    } as FlowNode;
  });
  expect(canCollapse(many, "inner")).toBe(true);
  expect(reads).toBeLessThan(10);
});
