import { expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { createEngine } from "../sim/engine";
import { realSnapshot } from "../sim/units";
import { Crossings, measures, uncounted } from "./measures";

const node = (failed: number) => ({ failed, dropped: failed });

it("counts nothing for the one component, and leaves what it was given alone", () => {
  const nodes = { api: node(3), db: node(4) };
  expect({ ...uncounted(nodes, "db") }).toEqual({ api: node(3), db: node(0) });
  expect(nodes.db).toEqual(node(4));
  expect(uncounted(nodes, undefined)).toBe(nodes);
});

it('takes "__proto__" for a component like any other, there or not', () => {
  const there = JSON.parse('{ "__proto__": { "failed": 4, "dropped": 4 }, "api": { "failed": 1, "dropped": 1 } }');
  const kept = uncounted<ReturnType<typeof node>>(there, "__proto__");
  expect(Object.entries(kept)).toEqual([
    ["__proto__", node(0)],
    ["api", node(1)],
  ]);
  const nodes = { api: node(1) };
  expect(uncounted(nodes, "__proto__")).toBe(nodes);
  expect(Object.hasOwn(Object.prototype, "failed")).toBe(false);
});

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
