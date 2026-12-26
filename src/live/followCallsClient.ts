import type { PathReport } from "../sim/callPath";
import type { FollowRequest } from "./followCalls";

/** How long the run may take to play again. */
const WALL_MS = 20_000;

const createWorker = () =>
  new Worker(new URL("./followCallsWorker.ts", import.meta.url), { type: "module", name: "slow-calls" });

/**
 * Follows a finished run's calls in a worker; `done` gets one report per budget, or undefined when the run couldn't be
 * played again in time. The returned function stops it, after which `done` isn't called.
 */
export function followSlowCalls(
  request: FollowRequest,
  done: (reports: (PathReport | undefined)[] | undefined) => void,
  create: () => Worker = createWorker,
  wallMs = WALL_MS,
): () => void {
  let worker: Worker | undefined;
  let over = false;
  const stop = () => {
    over = true;
    clearTimeout(watchdog);
    worker?.terminate();
  };
  const finish = (reports?: (PathReport | undefined)[]) => {
    if (over) return;
    stop();
    done(reports);
  };
  const watchdog = setTimeout(finish, wallMs);
  try {
    worker = create();
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = (e) => {
      e.preventDefault();
      finish();
    };
    worker.postMessage(request);
  } catch {
    queueMicrotask(finish);
  }
  return stop;
}
