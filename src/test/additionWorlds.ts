import type { DeployFault, Fault } from "../model/faults";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import autoscaling from "../examples/autoscaling-basics.json";
import { createEngine, randomDraws } from "../sim/engine";
import type { Addition } from "../sim/additions";

import { mulberry32 } from "../sim/rng";
import type { EngineOptions, SimEngine } from "../sim/types";

// Random designs for adding a first reader to a run (src/sim/additions.test.ts): one run where it is added at a moment, and
// one where it was in the diagram from the start, but down until that moment. The second uses nothing of what adds one.

export const node = (id: string, stencil: string, props?: object): DiagramNode =>
  ({ id, stencil, label: id, x: 0, y: 0, ...(props && { props }) }) as DiagramNode;
export const line = (from: string, to: string, kind = "async", props?: object): DiagramEdge =>
  ({ id: `${from}-${to}`, from, to, kind, ...(props && { props }) }) as DiagramEdge;

export interface World {
  /** What it is made of, for a failure to say. */
  said: string;
  diagram: DiagramFile;
  added: Addition;
  seed: number;
  scale: number;
  /** Whether it can join: nothing but dead letters leads out of the broker yet, not even a deny rule. */
  joins: boolean;
  /** When it is added. */
  at: number;
  /** Done by hand on the way, in both runs. */
  acts: { at: number; act: (engine: SimEngine) => void }[];
}

const PLANS = [undefined, "p2", "p3-w1", "p3-w2", "p4-w2", "p4-w4"];
const BROKERS = ["kafka.topic", "kafka.topic", "aws.sqs", "aws.kinesis"];

export function additionWorld(seed: number): World {
  const random = mulberry32(seed * 7919);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
  const chance = (p: number) => random() < p;
  const revision = pick(PLANS);
  const broker = pick(BROKERS);
  const queue = broker === "aws.sqs";
  const hot = !queue && revision === "p4-w4" && chance(0.7);
  const scale = pick([1, 1, 5]);
  const calls = pick(["", "", "db", "busy"]);
  const dead = chance(0.5);
  const retries = revision === "p3-w2" || revision?.startsWith("p4");
  const reader = (id: string) =>
    node(id, pick(["service.dotnet", "generic.service"]), {
      concurrency: pick([1, 3, 5]),
      replicas: pick([1, 1, 2, 4]),
      latencyMs: pick([40, 100, 250]),
      jitter: pick([0, 0.2]),
      failureRate: dead ? 0.3 : pick([0, 0.05]),
      ...(chance(0.3) && { retry: "inplace", retryBackoffMs: 50 }),
    });
  const group = chance(0.5) ? { group: "g" } : undefined;
  const diagram = {
    format: "diagrams/v2",
    title: "Addition",
    ...(revision && { planning: { revision } }),
    nodes: [
      node("src", "client.user", { ratePerSec: pick([10, 30, 60]) }),
      node("api", "service.dotnet", { concurrency: 50, latencyMs: 20, jitter: 0.3 }),
      node("bus", broker, {
        partitions: pick([1, 3, 6]),
        ...(hot && { hotKeyShare: pick([0.3, 0.6, 1]) }),
        ...(dead && { maxDeliveryCount: pick([2, 3]), redeliveryMs: pick([0, 500]) }),
      }),
      node("db", "postgres"),
      node("busy", "service.dotnet", { concurrency: 4, latencyMs: 80 }),
      ...(dead ? [node("dlq", "aws.sqs")] : []),
    ],
    edges: [
      line("src", "api"),
      line("api", "bus"),
      line("api", "busy"),
      ...(dead ? [line("bus", "dlq", "async", { dlq: true })] : []),
    ],
  } as DiagramFile;
  const caller =
    retries && chance(0.5)
      ? { retry: { maxAttempts: 3, backoffMs: 50, strategy: "fixed", retryOn: ["timeout", "error"] } }
      : {};
  const added = {
    nodes: [reader("added")],
    edges: [
      line("bus", "added", "async", group),
      ...(calls ? [line("added", calls, "sync", { caller: { deadlineMs: 400, ...caller } })] : []),
    ],
  };
  const at = pick([3000, 6000]);
  const acts: World["acts"] = [];
  const burst = (to: string, when: number) => {
    const spreadMs = pick([0, 700]);
    acts.push({ at: when, act: (engine) => engine.inject(to, 40, { spreadMs }) });
  };
  if (chance(0.5)) burst("bus", at - 200);
  if (chance(0.5)) burst("src", at + 1000);
  if (chance(0.3))
    acts.push(
      { at: at + 2000, act: (e) => e.setNodeStatus("added", "paused") },
      { at: at + 3000, act: (e) => e.setNodeStatus("added", "up") },
    );
  if (chance(0.3)) acts.push({ at: at + 2500, act: (e) => e.setNodeProps("bus", { partitions: 4 }) });
  if (chance(0.3)) acts.push({ at: at + 1500, act: (e) => e.setNodeProps("added", { replicas: 3 }) });
  if (chance(0.2))
    acts.push(
      { at: at - 1000, act: (e) => e.setNodeStatus("bus", "down") },
      { at: at + 500, act: (e) => e.setNodeStatus("bus", "up") },
    );
  // Drawn last, so that the designs are otherwise what they were.
  const denies = pick(["", "", "", "bus", "busy"]);
  if (denies) {
    diagram.nodes.push(node("blocked", "service.dotnet"));
    diagram.edges.push(line(denies, "blocked", denies === "busy" ? "sync" : "async", { deny: true }));
  }
  return {
    said: JSON.stringify({
      seed,
      revision,
      broker,
      hot,
      scale,
      calls,
      dead,
      denies,
      group: !!group,
      at,
      acts: acts.length,
    }),
    diagram,
    added,
    joins: denies !== "bus",
    seed,
    scale,
    at,
    acts,
  };
}

export const whole = ({ diagram, added }: Pick<World, "diagram" | "added">, props?: object): DiagramFile => ({
  ...diagram,
  nodes: [...diagram.nodes, ...added.nodes.map((n) => ({ ...n, props: { ...n.props, ...props } }))],
  edges: [...diagram.edges, ...added.edges],
});

/** Steps to `until`, with what's done on the way, and hands every state from `world.at` on to `see`. */
export function play(
  world: World,
  how: "added" | "down",
  until: number,
  see: (engine: SimEngine, at: number) => void,
  options: EngineOptions = {},
): SimEngine {
  const engine = createEngine({ seed: world.seed, maxParticles: 0, ...options });
  engine.load(how === "added" ? world.diagram : whole(world, { status: "down" }));
  engine.setScale(world.scale);
  engine.setTraffic(true);
  for (let now = 0; now < until; now += 10) {
    for (const { at, act } of world.acts) if (at === now) act(engine);
    if (now === world.at) {
      if (how === "added") engine.extend(world.added);
      else for (const { id } of world.added.nodes) engine.setNodeStatus(id, "up");
    }
    engine.step(10);
    if (now >= world.at) see(engine, now);
  }
  return engine;
}

/** Everything a card or the panel reads of every component and connection, and the random numbers drawn. */
export const state = (engine: SimEngine): string => {
  const { inSystem, nodes, edges } = engine.snapshot();
  return JSON.stringify([inSystem, randomDraws(engine), nodes, edges]);
};

/** What an addition world's run is made of when a saved simulation plays it. */
export interface SavedWorld extends World {
  simulation: Simulation;
  /** A note pauses the run at the moment of the addition. `after`: it is added once somebody went on. */
  note?: "before" | "after";
  /** When messages are injected at all sources by hand, before the addition. */
  sources?: number;
  /** What the added one's settings become while the run is back before its moment. None: all of them are cleared. */
  edited?: { props?: Record<string, unknown> };
}

/** The same designs in a saved simulation: load steps, faults, deployments, autoscaling, notes, before and after. */
export function savedWorld(seed: number): SavedWorld {
  const world = additionWorld(seed);
  const random = mulberry32(seed * 104_729);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
  const chance = (p: number) => random() < p;
  const { at, scale } = world;
  const diagram = structuredClone(world.diagram);
  const added = structuredClone(world.added);
  const scales = revisionAtLeast(diagram.planning?.revision, "p3-a1") && chance(0.5);
  if (scales) {
    const { props } = autoscaling.nodes.find((n) => n.id === "image-workers")!;
    for (const n of [diagram.nodes.find((n) => n.id === "busy")!, ...(chance(0.5) ? added.nodes : [])])
      n.props = { ...structuredClone(props), latencyMs: 80 };
  }
  const zone = chance(0.4);
  if (zone) {
    diagram.groups = [{ id: "zone", label: "Zone", x: 0, y: 0, width: 400, height: 200 }];
    for (const n of diagram.nodes) if (n.id === "db" || n.id === "busy") n.group = "zone";
    if (chance(0.5)) added.nodes[0].group = "zone";
  }
  for (const { props } of added.edges) {
    const caller = props?.caller as Record<string, unknown> | undefined;
    if (!caller) continue;
    // As a saved file may have it.
    if (caller.retry) caller.retry = { ...(caller.retry as object), retryOn: ["timeout", "transient"] };
    if (chance(0.5)) caller.fallback = { latencyMs: 5 };
  }
  type Step = NonNullable<Simulation["timeline"]>[number];
  const timeline: Step[] = [];
  const when = () => pick([at - 2000, at - 500, at, at + 500, at + 2500]);
  const fault = (from: number, began: Fault, ended?: Fault) => {
    timeline.push({ atMs: from, action: { do: "fault", fault: began } });
    if (ended) timeline.push({ atMs: from + pick([1000, 3000]), action: { do: "fault", fault: ended } });
  };
  for (const node of ["db", "busy"]) {
    if (chance(0.35)) fault(when(), { kind: "node", node, down: true }, { kind: "node", node, down: false });
    if (chance(0.25)) fault(when(), { kind: "slow", node, factor: 5 }, { kind: "slow", node, factor: 1 });
    if (chance(0.25)) fault(when(), { kind: "fail", node, rate: 0.5 }, { kind: "fail", node, rate: 0 });
  }
  if (zone)
    fault(
      when(),
      { kind: "boundary", boundary: "zone", down: true },
      { kind: "boundary", boundary: "zone", down: false },
    );
  if (chance(0.3))
    fault(when(), { kind: "link", edge: "api-bus", cut: true }, { kind: "link", edge: "api-bus", cut: false });
  if (chance(0.5))
    fault(when(), {
      kind: "deploy",
      node: pick(["api", "busy"]),
      strategy: pick(["rolling", "canary", "blue-green", "all-at-once"]),
      rate: pick([0, 0.5]),
      factor: pick([1, 5]),
      ...(chance(0.7) && { rollbackAt: 5 }),
      watchMs: 1000,
      startMs: 300,
    } as DeployFault);
  if (chance(0.4)) timeline.push({ atMs: when(), action: { do: "props", node: "busy", props: { latencyMs: 30 } } });
  if (chance(0.3)) timeline.push({ atMs: when(), action: { do: "inject", node: "bus", count: 60, spreadMs: 400 } });
  const note = pick([undefined, undefined, "before", "after"] as const);
  if (note) {
    timeline.push({ atMs: at, action: { do: "note", text: "Look", pause: true } });
    // Behind the note, in the same moment.
    if (chance(0.5)) timeline.push({ atMs: at, action: { do: "inject", node: "bus", count: 30 } });
  }
  if (chance(0.3)) timeline.push({ atMs: at + 1500, action: { do: "note", text: "And now", pause: true } });
  const rate = pick([10, 30, 60]);
  const simulation = {
    id: "saved",
    title: "Saved",
    scale,
    seed,
    durationMs: at + 9000,
    traffic: [
      { id: "steady", node: "src", shape: { kind: "constant", ratePerSec: rate, durationMs: at + 7000 } },
      pick([
        { id: "more", node: "src", shape: { kind: "constant", ratePerSec: 40, fromMs: when(), durationMs: 2000 } },
        { id: "burst", node: "bus", shape: { kind: "burst", count: 80, atMs: when(), spreadMs: 300 } },
        {
          id: "steps",
          node: "src",
          shape: {
            kind: "ramp",
            startRate: 5,
            stages: [
              { targetRate: 40, durationMs: at - 500 },
              { targetRate: 10, durationMs: 3000 },
            ],
          },
        },
      ]),
    ],
    timeline,
    expectations: [
      { id: "lag", label: "Lag", metric: { node: "bus", field: "backlog" }, op: "<", value: 50, when: "always" },
      { id: "db", label: "Calls", metric: { node: "db", field: "processed" }, op: ">", value: 20, when: "eventually" },
    ],
    ...(chance(0.3) && { multipliers: { traffic: 2, capacity: 2 } }),
  } as unknown as Simulation;
  // Drawn last, so that the designs are otherwise what they were.
  const sources = chance(0.5) ? at - 1500 : undefined;
  // A topic that is given messages by the script alone is a source once something reads it, and not before.
  const alone = !scales && chance(0.35);
  if (alone) {
    diagram.edges = diagram.edges.filter((e) => e.id !== "api-bus" && e.from !== "bus");
    simulation.timeline = timeline.filter((s) => !(s.action.do === "fault" && s.action.fault.kind === "link"));
    simulation.traffic.push({
      id: "alone",
      node: "bus",
      shape: { kind: "burst", count: 90, atMs: 1000, spreadMs: 200 },
    });
  }
  const own = added.nodes[0].props as Record<string, unknown>;
  // An autoscaled one that the simulation sets something for is there from the start: a restart.
  const set = !own.autoscaling && chance(0.5);
  if (set)
    simulation.setup = {
      props: { added: { concurrency: pick([1, 2]), latencyMs: 500, ...(chance(0.5) && { replicas: 3 }) } },
    } as Simulation["setup"];
  const { latencyMs: _, ...without } = own;
  const edited = pick([
    undefined,
    // Clearing a scaling policy is a restart.
    { props: scales ? without : undefined },
    { props: without },
    { props: { ...own, latencyMs: 700 } },
  ]);
  const kinds = [
    ...new Set(
      (simulation.timeline ?? []).map(({ action }) => (action.do === "fault" ? action.fault.kind : action.do)),
    ),
  ];
  return {
    ...world,
    diagram,
    added,
    simulation,
    note,
    sources,
    edited,
    said: JSON.stringify({
      ...JSON.parse(world.said),
      scales,
      zone,
      note,
      sources: !!sources,
      alone,
      set,
      edited: edited && JSON.stringify(edited),
      kinds,
      steps: simulation.traffic[1].id,
    }),
  };
}
