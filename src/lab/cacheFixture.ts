import type { DiagramFile } from "../model/types";

/** Public, deterministic read-through path for the Lab and cache-core regressions. */
export function cacheFixture(): DiagramFile {
  return {
    format: "diagrams/v2",
    title: "Read-through cache",
    planning: { revision: "p3-w3" },
    nodes: [
      { id: "source", stencil: "client.browser", label: "Readers", x: 0, y: 100, props: { ratePerSec: 200 } },
      {
        id: "cache",
        stencil: "generic.cdn",
        label: "Edge cache",
        x: 320,
        y: 100,
        props: {
          latencyMs: 0,
          jitter: 0,
          cache: { rules: [], default: { ttlMs: 1000, keys: 20, popularity: "even" } },
        },
      },
      {
        id: "origin",
        stencil: "generic.database",
        label: "Origin",
        x: 640,
        y: 100,
        props: { latencyMs: 50, jitter: 0 },
      },
    ],
    edges: [
      { id: "input", from: "source", to: "cache", kind: "sync", props: { travelMs: 10 } },
      { id: "fetch", from: "cache", to: "origin", kind: "sync", props: { travelMs: 10 } },
    ],
  };
}

/** Disconnected public nodes exercise the asynchronous inspector above its synchronous input ceiling. */
export function largeCacheFixture(nodeCount = 303): DiagramFile {
  const diagram = cacheFixture();
  for (let i = 3; i < nodeCount; i++)
    diagram.nodes.push({
      ...diagram.nodes[2],
      id: `unrelated-${i}`,
      x: ((i - 3) % 15) * 240,
      y: 400 + Math.floor((i - 3) / 15) * 120,
    });
  return diagram;
}
