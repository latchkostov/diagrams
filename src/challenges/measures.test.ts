import { expect, it } from "vitest";
import { realSnapshot } from "../sim/units";
import { createEngine } from "../sim/engine";
import type { DiagramFile } from "../model/types";
import { Crossings, measures } from "./measures";

it("says how many of its queries at once a database is busy with, and nothing more without a limit", () => {
  const busy = (querySlots?: number) => {
    const d: DiagramFile = {
      format: "diagrams/v2",
      title: "One database",
      planning: { revision: "p4-w5" },
      nodes: [
        { id: "web", stencil: "client.user", label: "Web", x: 0, y: 0, props: { ratePerSec: 200 } },
        {
          id: "db",
          stencil: "postgres",
          label: "Orders",
          x: 200,
          y: 0,
          props: { latencyMs: 100, jitter: 0, ...(querySlots && { querySlots }) },
        },
      ],
      edges: [{ id: "query", from: "web", to: "db", kind: "sync" }],
    };
    const engine = createEngine({ scale: 1, seed: 7, maxParticles: 0 });
    engine.load(d);
    engine.setTraffic(true);
    engine.step(3_000);
    const state = { snapshot: realSnapshot(engine.snapshot()) };
    return measures(d, state, new Crossings(), "db").find((m) => m.key === "busy");
  };
  expect(busy(5)).toEqual({ key: "busy", kind: "count", value: 5, of: 5 });
  expect(busy()).not.toHaveProperty("of");
});
