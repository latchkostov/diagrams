import { expect, it } from "vitest";
import { diffDiagrams, summarize } from "../ai/ui/apply";
import { diagramDiff } from "./diagramDiff";
import { diffSummary } from "./diffSummary";
import type { DiagramFile } from "./types";

const before: DiagramFile = { format: "diagrams/v1", title: "A", nodes: [], edges: [] };
const prices = { currency: "USD", asOf: "2026-12-24", stencils: {} };

it("says that prices changed, not the title", () => {
  const cases: [DiagramFile, string][] = [
    [{ ...before, prices }, "prices changed"],
    [{ ...before, title: "B" }, "title or direction changed"],
    [{ ...before, title: "B", prices }, "title or direction changed, prices changed"],
    [before, "no changes"],
  ];
  for (const [after, words] of cases) {
    expect(diffSummary(diagramDiff(before, after))).toBe(words);
    expect(summarize(diffDiagrams(before, after))).toBe(words);
  }
});
