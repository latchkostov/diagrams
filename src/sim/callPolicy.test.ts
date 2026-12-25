import { expect, it } from "vitest";
import { callPolicy } from "./callPolicy";
import { createEngine } from "./engine";
import { callerSchema } from "../model/admissionSchema";
import { checkJsonSchema } from "../model/jsonSchema";
import type { DiagramFile } from "../model/types";

const pool = (poolConnections: unknown) => callPolicy("generic.service", { poolConnections } as never).pool;

it("takes whole connections, and reads anything under one as no limit", () => {
  expect([1, 4, 4.9, 10_000].map(pool)).toEqual([1, 4, 4, 10_000]);
  for (const bad of [0, -1, 0.5, NaN, Infinity, "4", null, undefined]) expect(pool(bad), String(bad)).toBeUndefined();
});

it("never holds a call for good over a pool a file has no business naming", () => {
  const played = (poolConnections: number | undefined) => {
    const d: DiagramFile = {
      format: "diagrams/v2",
      title: "Shop",
      planning: { revision: "p4-w2" },
      nodes: [
        { id: "shoppers", stencil: "client.user", label: "Shoppers", x: 0, y: 0 },
        { id: "shop", stencil: "generic.service", label: "Shop", x: 200, y: 0, props: { latencyMs: 20, jitter: 0 } },
      ],
      edges: [{ id: "ask", from: "shoppers", to: "shop", kind: "sync", props: { caller: { poolConnections } } }],
    };
    const e = createEngine({ seed: 1, maxParticles: 0 });
    e.load(d);
    e.inject("shoppers", 20);
    e.step(5_000);
    return e.snapshot().nodes.shoppers.processed;
  };
  expect([undefined, 0, -1, 0.5, NaN].map(played)).toEqual([20, 20, 20, 20, 20]);
});

it("is refused by the loader before the engine has to ignore it", () => {
  for (const bad of [0, -1, 0.5, 2.5, "4"])
    expect(() => checkJsonSchema({ poolConnections: bad }, callerSchema), String(bad)).toThrow();
  expect(() => checkJsonSchema({ poolConnections: 1 }, callerSchema)).not.toThrow();
});
