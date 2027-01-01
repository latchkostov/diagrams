import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { createEngine, randomDraws } from "../sim/engine";
import type { Addition } from "../sim/additions";

import { mulberry32 } from "../sim/rng";
import type { EngineOptions, SimEngine } from "../sim/types";

// Random designs for adding a reader to a run (src/sim/additions.test.ts): one run where it is added at a moment, and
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
  const second = chance(0.35);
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
  const group = second ? { group: "g" } : chance(0.5) ? { group: "g" } : undefined;
  const diagram = {
    format: "diagrams/v2",
    title: "Addition",
    ...(revision && { planning: { revision, assumptions: [] } }),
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
      ...(second ? [reader("first")] : []),
    ],
    edges: [
      line("src", "api"),
      line("api", "bus"),
      line("api", "busy"),
      ...(dead ? [line("bus", "dlq", "async", { dlq: true })] : []),
      ...(second ? [line("bus", "first", "async", group)] : []),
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
  // A reader that is down keeps its partitions, so its twin has to have enough for everybody, or the first reader works
  // on fewer before the moment already. What happens with too few is counted instead (additions.test.ts).
  const bus = diagram.nodes.find((n) => n.id === "bus")!;
  const readers = [...diagram.nodes, ...added.nodes].filter((n) => n.id === "first" || n.id === "added");
  const replicas = readers.reduce((sum, n) => sum + (n.props!.replicas as number), 0);
  const crowded = second && !queue && replicas > (bus.props!.partitions as number);
  if (crowded) bus.props!.partitions = replicas;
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
  return {
    said: JSON.stringify({
      crowded,
      seed,
      revision,
      broker,
      hot,
      scale,
      second,
      calls,
      dead,
      group: !!group,
      at,
      acts: acts.length,
    }),
    diagram,
    added,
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
