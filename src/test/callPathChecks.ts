import { randomSetup } from "../cost/fixtures/randomSetup";
import type { DiagramFile, Simulation } from "../model/types";
import { CallPaths, type PathPart } from "../sim/callPath";
import { mulberry32 } from "../sim/rng";
import { createSimulationRun } from "../sim/simulation";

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

/** Random designs (../cost/fixtures/randomSetup.ts), often short of threads and connections, some sampled or failing. */
export function followRandom(seed: number, sums: Sums): void {
  const { diagram, simulation } = randomSetup(seed);
  const random = mulberry32(seed);
  const some = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  if (seed % 2) for (const { props } of diagram.nodes) if (props?.concurrency) props.concurrency = 1;
  if (seed % 5 === 0) simulation.scale = 10;
  for (const { props } of diagram.edges) {
    if (props?.caller && random() < 0.4) (props.caller as Record<string, unknown>).poolConnections = 1;
    if (props && random() < 0.3) props.networkDelayMs = 30;
  }
  const run = createSimulationRun(diagram, simulation, { paths: follow((call) => addTo(sums, call)) });
  for (let second = 0; second < 12; second++) {
    run.step(1000);
    if (seed % 3) continue;
    const what = random();
    const node = some(diagram.nodes).id;
    if (what < 0.5) run.engine.setNodeStatus(node, what < 0.3 ? "down" : "paused");
    else if (what < 0.6) run.engine.setFault({ kind: "link", edge: some(diagram.edges).id, cut: true });
    else for (const { id } of diagram.nodes) run.engine.setNodeStatus(id, "up");
  }
}
