import { expect, it } from "vitest";
import type { EditorApi } from "../editor/types";
import type { DiagramFile } from "../model/types";
import { patternHint, patternNote } from "./hint";

// The words before a click are read from the rule that joins (its table is in ./join.test.ts): one of each.
const d: DiagramFile = {
  format: "diagrams/v2",
  planning: { revision: "p4-w3", requestRoutes: [] },
  title: "Shop",
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0 },
    { id: "checkout", stencil: "generic.service", label: "Checkout", x: 300, y: 0 },
    { id: "billing", stencil: "generic.service", label: "Billing", x: 600, y: 0 },
    { id: "db", stencil: "generic.database", label: "Orders database", x: 600, y: 200 },
  ],
  edges: [
    { id: "charge", from: "checkout", to: "billing", kind: "sync" },
    { id: "save", from: "checkout", to: "db", kind: "sync" },
    { id: "tell", from: "checkout", to: "billing", kind: "async" },
    {
      ...{ id: "safe", from: "checkout", to: "billing", kind: "sync" },
      props: { caller: { breaker: { failurePercent: 50 }, fallback: { latencyMs: 5 } } },
    },
  ],
};
const editor = (selected: { nodeIds?: string[]; edgeIds?: string[] }, file = d) =>
  ({
    getSelection: () => ({ nodeIds: [], edgeIds: [], groupIds: [], ...selected }),
    getNode: (id: string) => file.nodes.find((n) => n.id === id),
    getEdge: (id: string) => file.edges.find((e) => e.id === id),
    getDiagram: () => file,
  }) as unknown as EditorApi;

it.each([
  [{}, undefined, undefined],
  [{ nodeIds: ["web", "checkout"] }, undefined, undefined],
  [{ nodeIds: ["web"] }, "after Web", undefined],
  [{ nodeIds: ["checkout"] }, "to Checkout", "A click adds it to Checkout itself."],
  [{ nodeIds: ["a note"] }, "by itself", "It can't be connected there: a click adds it by itself."],
  [{ edgeIds: ["charge"] }, "as settings of the connection", "A click adds it to the connection, as settings."],
  [{ edgeIds: ["safe"] }, "the connection has it", "The connection has it already."],
  [{ edgeIds: ["tell"] }, "by itself", "It can't be connected there: a click adds it by itself."],
])("a circuit breaker, with %j selected: %s", (selected, hint, note) => {
  expect(patternHint(editor(selected), "circuit-breaker")).toBe(hint);
  expect(patternNote(editor(selected), "circuit-breaker")).toBe(note);
});

it("into a connection, beside one, and in an older diagram", () => {
  const on = (id: string) => editor({ edgeIds: [id] });
  expect(patternHint(on("tell"), "outbox")).toBe("into the connection");
  expect(patternNote(on("tell"), "outbox")).toBe("A click puts it into the connection.");
  expect(patternHint(on("save"), "cache-aside")).toBe("to the connection");
  expect(patternNote(on("save"), "cache-aside")).toBe("A click adds it to the connection.");
  const old = { ...d, planning: undefined };
  expect(patternHint(editor({}, old), "outbox")).toBe("needs a newer model");
  expect(patternNote(editor({ nodeIds: ["web"] }, old), "outbox")).toBe("Needs a newer simulation model.");
});
