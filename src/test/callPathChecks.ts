import { randomSetup } from "../cost/fixtures/randomSetup";
import type { DiagramFile, Simulation } from "../model/types";
import { CallPaths, type PathPart } from "../sim/callPath";
import { mulberry32 } from "../sim/rng";
import { createSimulationRun } from "../sim/simulation";
import { stencilRole } from "../stencils/roles";

export interface Followed {
  node: string;
  ms: number;
  how: "answer" | "path";
  parts: PathPart[];
}

/** What a set of runs' followed calls came to, for the one claim that matters: the parts are the measured time. */
export interface Sums {
  calls: number;
  measuredMs: number;
  /** The largest difference between a call's measured time and the sum of its parts. */
  worstMs: number;
  /** Time that belongs to no step, by reason. */
  other: Record<string, number>;
  kinds: Set<string>;
  /** A part below zero, without anything to name it by, or a simulator's step longer than one. */
  odd: Followed[];
}

export const noSums = (): Sums => ({ calls: 0, measuredMs: 0, worstMs: 0, other: {}, kinds: new Set(), odd: [] });

export function addTo(sums: Sums, call: Followed): void {
  const { ms, parts } = call;
  sums.calls++;
  sums.measuredMs += ms;
  sums.worstMs = Math.max(sums.worstMs, Math.abs(ms - parts.reduce((sum, part) => sum + part.ms, 0)));
  for (const part of parts) {
    sums.kinds.add(part.kind);
    if (part.kind === "other") sums.other[part.reason!] = (sums.other[part.reason!] ?? 0) + part.ms;
    const named = part.reason === "step" ? part.ms <= 10 + 1e-6 : part.node || part.edge;
    if (!(part.ms > 0) || !named) sums.odd.push(call);
  }
}

export const follow = (each: (call: Followed) => void) =>
  new CallPaths([], (node, ms, parts, how) => each({ node, ms, parts, how }));

/** Everything that finished in one run, each call with its parts. */
export function followed(diagram: DiagramFile, simulation: Simulation, untilMs: number): Followed[] {
  const calls: Followed[] = [];
  createSimulationRun(diagram, simulation, { paths: follow((call) => calls.push(call)) }).step(untilMs);
  return calls;
}

const mixer = (seed: number) => {
  const random = mulberry32(seed);
  return { random, some: <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] };
};

/** Random designs (../cost/fixtures/randomSetup.ts), often short of threads and connections, some sampled or failing. */
export function followRandom(seed: number, sums: Sums): void {
  const { diagram, simulation } = randomSetup(seed);
  const { random, some } = mixer(seed);
  if (seed % 2) for (const { props } of diagram.nodes) if (props?.concurrency) props.concurrency = 1;
  if (seed % 5 === 0) simulation.scale = 10;
  for (const { props } of diagram.edges) {
    if (props?.caller && random() < 0.4) (props.caller as Record<string, unknown>).poolConnections = 1;
    if (props && random() < 0.3) props.networkDelayMs = 30;
  }
  play(diagram, simulation, sums, (engine) => {
    if (seed % 3) return;
    const what = random();
    const node = some(diagram.nodes).id;
    if (what < 0.5) engine.setNodeStatus(node, what < 0.3 ? "down" : "paused");
    else if (what < 0.6) engine.setFault({ kind: "link", edge: some(diagram.edges).id, cut: true });
    else for (const { id } of diagram.nodes) engine.setNodeStatus(id, "up");
  });
}

/**
 * The same designs where more goes wrong at once: quotas that refuse, brokers that keep what is refused (p4-w3),
 * retries in place, fallbacks that take no time, pauses that come and go in the middle of anything, and new versions.
 */
export function followRough(seed: number, sums: Sums): void {
  const { diagram, simulation } = randomSetup(seed);
  const { random, some } = mixer(seed);
  if (diagram.planning?.revision?.startsWith("p4")) diagram.planning.revision = "p4-w3";
  const waits = diagram.planning && diagram.planning.revision !== "p2";
  const processors = diagram.nodes.filter(({ stencil }) => stencilRole(stencil) === "processor");
  if (seed % 4 === 0) simulation.scale = 10;
  for (const { props } of processors) {
    if (random() < 0.3) props!.concurrency = 1;
    if (random() < 0.3) Object.assign(props!, { retry: "inplace", retryBackoffMs: some([0, 50, 500]) });
    if (waits && random() < 0.4)
      props!.api = {
        ...(props!.api as object | undefined),
        quotas: [
          { id: "rate", unit: "requests", amount: some([2, 20]), windowMs: 1000, algorithm: "token-bucket", burst: 1 },
        ],
        ...(random() < 0.3 ? { maxInFlight: 2 } : {}),
      };
  }
  for (const { kind, props } of diagram.edges)
    if (kind === "sync" && props && /^p(3-w2|4)/.test(diagram.planning?.revision ?? "") && random() < 0.5)
      props.caller = {
        ...(props.caller as object | undefined),
        deadlineMs: some([60, 200]),
        fallback: { latencyMs: some([0, 0, 5, 30]) },
      };
  play(
    diagram,
    simulation,
    sums,
    (engine) => {
      for (const { id } of diagram.nodes) {
        const what = random();
        if (what < 0.1) engine.setNodeStatus(id, "paused");
        else if (what < 0.12) engine.setNodeStatus(id, "down");
        else if (what < 0.6) engine.setNodeStatus(id, "up");
      }
      if (random() < 0.03 && processors.length)
        engine.setFault({
          kind: "deploy",
          node: some(processors).id,
          strategy: some(["rolling", "canary", "blue-green", "all-at-once"] as const),
          rate: some([0, 0.5]),
          factor: some([1, 5] as const),
          rollbackAt: 5,
        });
    },
    170,
  );
}

/** Plays 12 s of it with something happening every `everyMs`. */
function play(
  diagram: DiagramFile,
  simulation: Simulation,
  sums: Sums,
  happen: (engine: ReturnType<typeof createSimulationRun>["engine"]) => void,
  everyMs = 1000,
): void {
  /** How long each component has been paused. */
  const paused = new Map<string, number>();
  const run = createSimulationRun(diagram, simulation, {
    paths: follow((call) => {
      addTo(sums, call);
      for (const { reason, node, ms } of call.parts)
        if (reason === "paused" && ms > (paused.get(node!) ?? 0) + 1e-6) sums.odd.push(call);
    }),
  });
  for (let at = 0; at < 12_000; at += everyMs) {
    // While it plays, a component that is paused now may have been so until the end of this stretch.
    for (const [id, { status }] of Object.entries(run.engine.snapshot().nodes))
      if (status === "paused") paused.set(id, (paused.get(id) ?? 0) + everyMs);
    run.step(everyMs);
    happen(run.engine);
  }
}
