import type { DiagramFile } from "../model/types";
import { SWEEP_LIMITS, type OutageMoments, type OutageOutcome, type OutagePlan } from "./outagePlan";
import type { SweepEnd, SweepOptions } from "./outageSweep";
import type { OutageMessage, OutageRequest } from "./outageWorker";

// Plays a sweep in workers: one for a small diagram, up to three for a larger one on a computer with cores to spare,
// each taking every third outage. Stopping terminates them, at once. There's no main-thread version: a sweep is many
// runs, and every browser the app supports has module workers.

export interface OutageEvents {
  plan(plan: OutagePlan): void;
  /** `moments`: when they were asked for. */
  outcome(outcome: OutageOutcome, moments?: OutageMoments): void;
  /** Once, last: how it ended. `failed` and `unsupported` are about the workers, not the diagram. */
  end(end: SweepEnd | "failed" | "unsupported"): void;
}

/** How long past its own budget a worker may run before it's terminated. */
export const GRACE_MS = 5_000;
/** Below this many nodes, starting a second worker costs more than it saves. */
const SMALL_DIAGRAM = 16;

export function workerCount(nodes: number, cores = globalThis.navigator?.hardwareConcurrency ?? 1): number {
  return nodes < SMALL_DIAGRAM ? 1 : Math.max(1, Math.min(3, Math.floor(cores / 3)));
}

export const createWorker = () =>
  new Worker(new URL("./outageWorker.ts", import.meta.url), { type: "module", name: "what-breaks-first" });

export interface SweepClientOptions extends Pick<
  SweepOptions,
  "simulation" | "wallMs" | "only" | "done" | "componentsOnly" | "moments"
> {
  /** Tests: the workers and how many. */
  create?: () => Worker;
  workers?: number;
}

/** Starts a sweep; the returned function stops it, after which no event arrives. */
export function playOutages(diagram: DiagramFile, on: OutageEvents, opts: SweepClientOptions = {}): () => void {
  const { create = createWorker, workers: count, ...options } = opts;
  const of = count ?? (opts.only ? 1 : workerCount(diagram.nodes.length));
  const wallMs = opts.wallMs ?? SWEEP_LIMITS.wallMs;
  const workers: Worker[] = [];
  const ended: SweepEnd[] = [];
  let over = false;
  let planned = false;
  const stop = () => {
    over = true;
    clearTimeout(watchdog);
    for (const worker of workers) worker.terminate();
  };
  const finish = (end: Parameters<OutageEvents["end"]>[0]) => {
    if (over) return;
    stop();
    on.end(end);
  };
  // Each worker keeps the budget itself; this is for one that can't (a single tick that never ends).
  const watchdog = setTimeout(() => finish("time"), wallMs + GRACE_MS);
  try {
    for (let part = 0; part < of; part++) {
      const worker = create();
      workers.push(worker);
      worker.onmessage = ({ data }: MessageEvent<OutageMessage>) => {
        if (over) return;
        if (data.kind === "plan") {
          // Every worker plays the same run with nothing down and makes the same plan.
          if (!planned) on.plan(data.plan);
          planned = true;
        } else if (data.kind === "outcome") on.outcome(data.outcome, data.moments);
        else if (data.kind === "error") finish("failed");
        else {
          ended.push(data.end);
          if (ended.length === of) finish(ended.find((end) => end !== "complete") ?? "complete");
          // Nothing to play for one is nothing to play for all. Any other end waits: the others may still find something.
          else if (data.end === "traffic") finish(data.end);
        }
      };
      worker.onerror = (e) => {
        e.preventDefault();
        finish(planned ? "failed" : "unsupported");
      };
      const request: OutageRequest = { diagram, options: { ...options, wallMs, part, of } };
      worker.postMessage(request);
    }
  } catch {
    queueMicrotask(() => finish("unsupported"));
  }
  return stop;
}
