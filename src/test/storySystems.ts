import { LiveController } from "../live/controller";
import type { Fault } from "../model/faults";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { random } from "./randomSystems";

// Small made-up systems in which threads fill, queues grow and calls are tried again, with faults that overlap, cancel
// out and happen in one moment, and things done by hand. For the story of a run (./storyJudge.ts).

export function storySystem(seed: number): { diagram: DiagramFile; simulation: Simulation } {
  const next = random(seed * 7919);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  const chance = (p: number) => next() < p;
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (id: string, stencil: string, props: Record<string, unknown> = {}) =>
    void nodes.push({ id, stencil, label: id, x: 0, y: 0, props, group: pick([undefined, "a", "b", "b"]) });
  const link = (from: string, to: string, kind?: "sync", props: Record<string, unknown> = {}) =>
    void edges.push({
      id: `${from}-${to}`,
      from,
      to,
      ...(kind && { kind }),
      props: { travelMs: pick([10, 25, 200]), ...props },
    });
  const service = (id: string) =>
    add(id, "generic.service", {
      replicas: pick([1, 1, 2]),
      concurrency: pick([1, 2, 4, 20]),
      latencyMs: pick([10, 50, 100, 200]),
      jitter: pick([0, 0.2, 0.4]),
      ...(chance(0.25) && { failureRate: pick([0.1, 1]) }),
      ...(chance(0.08) && { status: pick(["down", "paused"]) }),
    });
  const caller = () => ({
    ...(chance(0.3) && { wait: "non-blocking" }),
    ...(chance(0.7) && { deadlineMs: pick([150, 300, 1000, 5000]) }),
    ...(chance(0.3) && { poolConnections: pick([2, 10]) }),
    ...(chance(0.6) && {
      retry: {
        maxAttempts: pick([2, 3, 3, 4]),
        backoffMs: pick([0, 100, 1000, 9000]),
        strategy: "fixed",
        retryOn: ["transient", "timeout", "throttled"],
      },
    }),
  });
  add("users", "client.user", { ratePerSec: 0 });
  service("front");
  link("users", "front", "sync");
  let last = "front";
  for (let i = 0; i < 1 + Math.floor(next() * 2); i++) {
    service(`s${i}`);
    link(last, `s${i}`, "sync", { caller: caller() });
    last = `s${i}`;
  }
  const slow = pick([50, 200, 250]);
  add("partner", "generic.external-api", { latencyMs: slow, api: { latencyMs: slow }, jitter: pick([0, 0.2]) });
  link(last, "partner", "sync", { caller: caller() });
  if (chance(0.6)) {
    add("jobs", "generic.queue");
    link("front", "jobs");
    service("worker");
    link("jobs", "worker");
    if (chance(0.5)) link("worker", "partner", "sync", { caller: caller() });
  }
  const durationMs = pick([12_000, 15_000, 20_005]);
  const rate = pick([4, 10, 20, 60]);
  const scale = pick([1, 1, 2, 5]);
  const at = () => pick([0, 1000, 1600, 2000, 2000, 2010, 5000, 9000, durationMs - (durationMs % 1000)]);
  const target = () => pick(nodes.slice(1)).id;
  const fault = (): Fault =>
    pick<() => Fault>([
      () => ({ kind: "node", node: target(), down: chance(0.5) }),
      () => ({ kind: "boundary", boundary: pick(["a", "b"]), down: chance(0.6) }),
      () => ({ kind: "slow", node: target(), factor: pick([1, 2, 5, 10]) }),
      () => ({ kind: "slow", node: "partner", factor: pick([5, 10]) }),
      () => ({ kind: "fail", node: target(), rate: pick([0, 0.1, 0.5, 0.5]) }),
      // Retries then add up slowly to about as many calls again.
      () => ({ kind: "fail", node: "partner", rate: 0.5 }),
      () => ({ kind: "link", edge: pick(edges).id, cut: chance(0.6) }),
    ])();
  return {
    diagram: {
      format: "diagrams/v2",
      planning: { revision: "p3-w2" },
      title: `System ${seed}`,
      nodes: nodes.map(({ group, ...n }) => (group ? { ...n, group } : n)),
      edges,
      groups: ["a", "b"].map((id) => ({
        id,
        label: id,
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        ...(id === "b" && seed % 3 === 0 && { group: "a" }),
      })),
    },
    simulation: {
      id: "run",
      title: "Run",
      seed,
      scale,
      durationMs,
      traffic: [
        {
          id: "load",
          node: "users",
          shape: pick<Simulation["traffic"][number]["shape"]>([
            { kind: "constant", ratePerSec: rate, durationMs },
            { kind: "constant", ratePerSec: rate * 3, durationMs: 2000 },
            { kind: "spike", baseRate: 4, peakRate: 80, atMs: 3000, peakMs: 2500, durationMs },
          ]),
        },
      ],
      timeline: [
        ...Array.from({ length: Math.floor(next() * 6) }, () => ({
          atMs: at(),
          action: { do: "fault" as const, fault: fault() },
        })),
        ...(chance(0.2) ? [{ atMs: 2000, action: { do: "note" as const, text: "Look", pause: true } }] : []),
      ].sort((a, b) => a.atMs - b.atMs || next() - 0.5),
    },
  };
}

/** Plays a run to its end as somebody watches it: at a speed of their own, stopping, and with their hands on it. */
export function playAs(seed: number, diagram: DiagramFile, simulation: Simulation, hands = true): LiveController {
  const next = random(seed * 104_729);
  const c = new LiveController(diagram, { replayDelayMs: 0 });
  c.selectSimulation(simulation);
  c.setSpeed([1, 4, 8][Math.floor(next() * 3)]);
  c.setPlaying(true);
  const frame = 20 + next() * 60;
  const able = diagram.nodes.filter((n) => !n.stencil.startsWith("client."));
  const acts =
    hands && next() < 0.5 ? Array.from({ length: 1 + Math.floor(next() * 3) }, () => 500 + next() * 9000) : [];
  acts.sort((a, b) => a - b);
  for (let i = 0; i < 100_000; i++) {
    const { done, waiting } = c.getState().run!;
    if (done) break;
    if (waiting) c.resume();
    c.setPlaying(true);
    c.advance(frame);
    if (acts.length && c.snapshot().time >= acts[0]) {
      acts.shift();
      const { id } = able[Math.floor(next() * able.length)];
      const what = next();
      if (what < 0.4) c.setNodeStatus(id, (["down", "up", "paused"] as const)[Math.floor(next() * 3)]);
      else if (what < 0.8) c.setFault({ kind: "slow", node: id, factor: next() < 0.5 ? 10 : 1 });
      else c.inject(diagram.nodes[0].id, 20);
    }
    c.publish();
  }
  return c;
}
