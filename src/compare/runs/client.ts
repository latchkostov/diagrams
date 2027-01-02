import { createWorker, GRACE_MS } from "../../checks/outageClient";
import type { RunsMessage, RunsRequest } from "../../checks/outageWorker";
import type { Simulation } from "../../model/types";
import { RUN_LIMITS, type Versions } from "./plan";
import type { RunsEnd } from "./play";

// Plays two versions in the worker of What breaks first?, which has the engine and its message luck. Stopping terminates it.

export interface RunsEvents {
  playing(done: number, total: number): void;
  /** Once, last. `failed` and `unsupported` are about the worker, not the versions. */
  end(end: RunsEnd | { end: "failed" | "unsupported" }): void;
}

export interface RunsOptions {
  wallMs?: number;
  /** Tests: the worker. */
  create?: () => Worker;
}

/** Starts it with a copy of both versions; the returned function stops it, after which no event arrives. */
export function runVersions(
  versions: Versions,
  simulation: Simulation,
  on: RunsEvents,
  { wallMs = RUN_LIMITS.wallMs, create = createWorker }: RunsOptions = {},
): () => void {
  let over = false;
  let answered = false;
  let worker: Worker | undefined;
  const stop = () => {
    over = true;
    clearTimeout(watchdog);
    worker?.terminate();
  };
  const finish = (end: Parameters<RunsEvents["end"]>[0]) => {
    if (over) return;
    stop();
    on.end(end);
  };
  // The worker keeps the budget itself; this is for a single step that never ends.
  const watchdog = setTimeout(() => finish({ end: "time" }), wallMs + GRACE_MS);
  try {
    worker = create();
    worker.onmessage = ({ data }: MessageEvent<RunsMessage>) => {
      if (over) return;
      answered = true;
      if (data.kind === "playing") on.playing(data.done, data.total);
      else finish(data.kind === "end" ? data.end : { end: "failed" });
    };
    worker.onerror = (e) => {
      e.preventDefault();
      finish({ end: answered ? "failed" : "unsupported" });
    };
    const request: RunsRequest = { versions, simulation, wallMs };
    worker.postMessage(request);
  } catch {
    queueMicrotask(() => finish({ end: "unsupported" }));
  }
  return stop;
}
