import { expect, it } from "vitest";
import { catalog } from "../stencils/catalog";
import { hasOwnLatency } from "./ownLatency";
import type { DiagramFile } from "./types";

const beside = (stencil: string, kind: "sync" | "async", revision = "p4"): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "",
    planning: { revision },
    nodes: [
      { id: "it", stencil, label: "It", x: 0, y: 0 },
      { id: "other", stencil: "generic.service", label: "Other", x: 0, y: 0 },
    ],
    edges: [{ id: "e", from: "it", to: "other", kind }],
  }) as DiagramFile;

it("offers a latency budget for every stencil that measures a time, and for no other", () => {
  const none = new Set(["topic", "queue", "stream", "none"]);
  const roles = new Set(catalog.map((stencil) => stencil.simRole));
  expect(roles).toContain("none");
  for (const { id, simRole } of catalog) expect(hasOwnLatency(beside(id, "sync"), "it"), id).toBe(!none.has(simRole!));
});

it("offers one for a sender only where it waits for its calls", () => {
  expect(hasOwnLatency(beside("client.browser", "sync"), "it")).toBe(true);
  expect(hasOwnLatency(beside("client.browser", "async"), "it")).toBe(false);
  expect(hasOwnLatency(beside("client.browser", "sync", "p2"), "it")).toBe(false);
  // It waits for nothing over a dependency, whatever its kind would be as a flow.
  const reads = beside("client.browser", "sync");
  reads.edges[0].relation = "secret";
  expect(hasOwnLatency(reads, "it")).toBe(false);
  expect(hasOwnLatency(beside("client.browser", "sync"), "gone")).toBe(false);
  expect(hasOwnLatency(beside("client.browser", "sync"), undefined)).toBe(false);
});
