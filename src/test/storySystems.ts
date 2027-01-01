import { LiveController } from "../live/controller";
import type { Fault } from "../model/faults";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { random } from "./randomSystems";

// Small made-up systems in which threads fill, queues grow and calls are tried again, with faults that overlap, cancel
// out and happen in one moment, also in the first and the last, notes that pause at any of them, settings that change,
// and everything that can be done by hand. For the story of a run (./storyJudge.ts).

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
    ...(chance(0.7) && { deadlineMs: pick([150, 300, 300, 1000, 5000]) }),
    // A small pool: calls run out of time before they ever leave.
    ...(chance(0.4) && { poolConnections: pick([1, 2, 2, 10]) }),
    ...(chance(0.6) && {
      retry: {
        maxAttempts: pick([2, 3, 3, 4]),
        backoffMs: pick([0, 50, 100, 1000, 9000]),
        strategy: "fixed",
        retryOn: ["transient", "timeout", "throttled"],
      },
    }),
  });
  // What it sends when somebody switches the traffic on; the run's own traffic is below.
  add("users", "client.user", { ratePerSec: 20 });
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
  const end = Math.ceil(durationMs / 10) * 10;
  const at = () => pick([0, 1000, 1600, 2000, 2000, 2000, 2010, 5000, 9000, end - 990, end - 20, end - 10, durationMs]);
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
  type Step = NonNullable<Simulation["timeline"]>[number];
  const does = (atMs: number, f: Fault): Step => ({ atMs, action: { do: "fault", fault: f } });
  const note = (atMs: number): Step => ({ atMs, action: { do: "note", text: "Look", pause: true } });
  const sets = (atMs: number, node: string, props: Record<string, number>): Step => ({
    atMs,
    action: { do: "props", node, props },
  });
  // What chance alone hardly ever brings together, at any moment, the first and the last included.
  const scene = (): Step[] => {
    const services = nodes.filter((n) => n.stencil === "generic.service");
    const node = pick(services).id;
    const t = at();
    const edge = pick([0, t, end, durationMs]);
    const [on, off] = pick<[Fault, Fault]>([
      [
        { kind: "node", node, down: true },
        { kind: "node", node, down: false },
      ],
      [
        { kind: "slow", node, factor: 5 },
        { kind: "slow", node, factor: 1 },
      ],
      [
        { kind: "fail", node, rate: 0.5 },
        { kind: "fail", node, rate: 0 },
      ],
      [
        { kind: "boundary", boundary: "b", down: true },
        { kind: "boundary", boundary: "b", down: false },
      ],
    ]);
    const begins = pick([1000, 2000, 5000]);
    return pick<() => Step[]>([
      // There and back in one moment, with a note that pauses in between.
      () => [does(edge, on), note(edge), does(edge, off)],
      () => [
        does(1000, on),
        does(Math.max(1000, edge), off),
        note(Math.max(1000, edge)),
        does(Math.max(1000, edge), on),
      ],
      // Its own settings change together with a fault.
      () => [
        sets(0, node, { failureRate: pick([0, 1]) }),
        sets(t, node, pick<Record<string, number>>([{ failureRate: 0 }, { latencyMs: 500 }])),
        does(
          t,
          pick<Fault>([
            { kind: "fail", node, rate: 0.1 },
            { kind: "slow", node, factor: 5 },
          ]),
        ),
      ],
      // Begun where nobody can see it, and ended where everybody can.
      () => [
        does(begins, { kind: "node", node, down: true }),
        sets(begins, node, { failureRate: 0, latencyMs: 50 }),
        does(begins + 500, on),
        does(begins + 1000, { kind: "node", node, down: false }),
        does(begins + 1500, on.kind === "slow" ? { ...on, factor: pick([1, 2, 10]) } : off),
      ],
      // An outage around what is down already, and what comes back during it.
      () => [
        ...nodes.filter((n) => n.group).map((n) => does(begins, { kind: "node" as const, node: n.id, down: true })),
        does(begins + 500, { kind: "boundary", boundary: pick(["a", "b"]), down: true }),
        ...nodes
          .filter((n) => n.group && chance(0.7))
          .map((n) => does(begins + 1000, { kind: "node" as const, node: n.id, down: false })),
        does(begins + 1500, { kind: "boundary", boundary: pick(["a", "b"]), down: false }),
      ],
      () => [
        note(0),
        does(0, { kind: "node", node, down: true }),
        does(0, { kind: "boundary", boundary: "b", down: true }),
      ],
    ])();
  };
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
            { kind: "burst", count: rate * 6, atMs: pick([0, 1000]) },
            { kind: "spike", baseRate: 4, peakRate: 80, atMs: 3000, peakMs: 2500, durationMs },
          ]),
        },
      ],
      // At one moment they happen in this order.
      timeline: [
        ...Array.from({ length: Math.floor(next() * 5) }, () => does(at(), fault())),
        ...Array.from({ length: chance(0.3) ? 1 : 0 }, () => note(at())),
        ...Array.from({ length: Math.floor(next() * 3) }, scene).flat(),
      ].sort((a, b) => a.atMs - b.atMs),
    },
  };
}

/** Plays a run to its end as somebody watches it: at a speed of their own, stopping, and with their hands on it. */
export function playAs(seed: number, diagram: DiagramFile, simulation: Simulation, hands = true): LiveController {
  const next = random(seed * 104_729);
  const c = new LiveController(diagram, { replayDelayMs: 0 });
  c.selectSimulation(simulation);
  // Before the run goes on, as somebody does who prepares it.
  const early = random(seed * 15_485_863);
  if (hands && early() < 0.15)
    c.setNodeStatus(diagram.nodes[1 + Math.floor(early() * (diagram.nodes.length - 1))].id, "down");
  c.setSpeed([1, 4, 8][Math.floor(next() * 3)]);
  c.setPlaying(true);
  const frame = 20 + next() * 60;
  const able = diagram.nodes.filter((n) => !n.stencil.startsWith("client."));
  const length = simulation.durationMs!;
  // Any time, the last second included.
  const acts =
    hands && next() < 0.5
      ? Array.from({ length: 1 + Math.floor(next() * 3) }, () => 500 + next() * (next() < 0.3 ? length : 9000))
      : [];
  acts.sort((a, b) => a - b);
  const act = () => {
    acts.shift();
    const { id } = able[Math.floor(next() * able.length)];
    const what = next();
    if (what < 0.25) c.setNodeStatus(id, (["down", "up", "paused"] as const)[Math.floor(next() * 3)]);
    else if (what < 0.5) c.setFault({ kind: "slow", node: id, factor: next() < 0.5 ? 10 : 1 });
    else if (what < 0.6) c.setNodeProps(id, { latencyMs: next() < 0.5 ? 0 : 50 });
    else if (what < 0.7) c.sendOne(diagram.nodes[0].id);
    else if (what < 0.9) c.setTraffic(!c.getState().traffic);
    else c.inject(diagram.nodes[0].id, 20);
  };
  for (let i = 0; i < 100_000; i++) {
    const { done, waiting } = c.getState().run!;
    if (done) break;
    if (acts.length && c.snapshot().time >= acts[0]) act();
    if (waiting) c.resume();
    // Passing the last note can end it, and Play would start it again.
    if (c.getState().run!.done) break;
    c.setPlaying(true);
    c.advance(frame);
    c.publish();
  }
  return c;
}
