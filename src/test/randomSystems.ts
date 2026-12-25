import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { edge, node } from "./outages";

// Small random systems for checking What breaks first against ordinary runs: a browser, a front door, a few services in
// two boundaries (one of them inside another at times), queues and stores, with calls that wait or don't. No fallbacks:
// what those answer counts as arrived, and an ordinary run can't tell how much that is.

/** A small seeded generator, so a failure can be played again by its number (mulberry32). */
export function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function randomSystem(seed: number, ratePerSec = 20): DiagramFile {
  const next = random(seed);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  const groups = ["a", "b"];
  const nodes: DiagramNode[] = [node("web", "client.browser", { ratePerSec })];
  const edges: DiagramEdge[] = [];
  const add = (id: string, stencil: string, props?: Record<string, unknown>) => {
    nodes.push({ ...node(id, stencil, props), group: pick(groups) });
    return id;
  };
  const service = (id: string) =>
    add(id, "service.node", { latencyMs: pick([10, 40, 120, 400]), concurrency: 200, jitter: 0.3 });
  const waits = next() < 0.6;
  const call = (from: string, to: string) =>
    edges.push(
      edge(from, to, "sync", waits && next() < 0.7 ? { caller: { deadlineMs: pick([5000, 8000]) } } : undefined),
    );
  let last = [service("front")];
  call("web", "front");
  const layers = 2 + Math.floor(next() * 2);
  for (let layer = 0; layer < layers; layer++) {
    const now = Array.from({ length: 1 + Math.floor(next() * 2) }, (_, i) => `s${layer}${i}`);
    for (const id of now) {
      service(id);
      for (const from of last) {
        if (next() < 0.35) {
          const queue = add(`q-${from}-${id}`, "azure.service-bus.queue");
          edges.push(edge(from, queue, "async"), edge(queue, id, "async"));
        } else if (next() < 0.75 || from === last[0]) call(from, id);
      }
      if (!edges.some((e) => e.to === id)) call(last[0], id);
    }
    last = now;
  }
  const store = add("db", "postgres");
  for (const id of last) call(id, store);
  if (next() < 0.5) call("front", add("side", "postgres"));
  return {
    format: "diagrams/v1",
    title: `Random ${seed}`,
    ...(waits ? { planning: { revision: "p4-w3" } } : {}),
    nodes,
    edges,
    groups: groups.map((id, i) => ({
      id,
      label: id,
      x: i * 900,
      y: 0,
      width: 800,
      height: 600,
      ...(i && next() < 0.3 ? { group: "a" } : {}),
    })),
  } as DiagramFile;
}
