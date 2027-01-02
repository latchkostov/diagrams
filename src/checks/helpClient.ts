import type { DiagramFile } from "../model/types";
import { HELP_LIMITS, runsFor } from "./helpPlan";
import type { HelpEnd, HelpOptions, HelpStep } from "./helpPlay";
import { createWorker, GRACE_MS, workerCount } from "./outageClient";
import type { HelpMessage, HelpRequest } from "./outageWorker";

// Plays What would help? in the sweep's worker: one for a small diagram, or two that share the runs of a larger one on a
// computer with cores to spare. Stopping terminates them, at once, as it does a sweep (./outageClient.ts).

const MOST_WORKERS = 2;

export interface HelpEvents {
  step(step: Exclude<HelpStep, { kind: "slice" }>): void;
  /** Once, last: how it ended. `failed` and `unsupported` are about the workers, not the diagram. */
  end(end: HelpEnd | "failed" | "unsupported"): void;
}

export interface HelpClientOptions extends Pick<HelpOptions, "node" | "trouble" | "simulation" | "done" | "wallMs"> {
  /** Tests: the workers and how many. */
  create?: () => Worker;
  workers?: number;
}

/** Starts it; the returned function stops it, after which no event arrives. */
export function askHelp(diagram: DiagramFile, on: HelpEvents, opts: HelpClientOptions): () => void {
  const { create = createWorker, workers: count, ...options } = opts;
  const of = Math.min(MOST_WORKERS, count ?? workerCount(diagram.nodes.length));
  const wallMs = opts.wallMs ?? HELP_LIMITS.wallMs;
  const all = Array.from({ length: runsFor(opts.trouble) }, (_, run) => run);
  const workers: Worker[] = [];
  const ended: HelpEnd[] = [];
  let over = false;
  let answered = false;
  const stop = () => {
    over = true;
    clearTimeout(watchdog);
    for (const worker of workers) worker.terminate();
  };
  const finish = (end: Parameters<HelpEvents["end"]>[0]) => {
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
      worker.onmessage = ({ data }: MessageEvent<HelpMessage>) => {
        if (over) return;
        answered = true;
        if (data.kind === "error") finish("failed");
        else if (data.kind === "end") {
          ended.push(data.end);
          // A change needs the runs of both, so what one of them can't play, neither can. Out of time waits for the other, which
          // may still finish a run that the first has.
          if (data.end === "traffic" || data.end === "tooBig") finish(data.end);
          else if (ended.length === of) finish(ended.find((end) => end !== "complete") ?? "complete");
        } else on.step(data);
      };
      worker.onerror = (e) => {
        e.preventDefault();
        finish(answered ? "failed" : "unsupported");
      };
      const request: HelpRequest = {
        diagram,
        help: { ...options, wallMs, runs: all.filter((run) => run % of === part) },
      };
      worker.postMessage(request);
    }
  } catch {
    queueMicrotask(() => finish("unsupported"));
  }
  return stop;
}
