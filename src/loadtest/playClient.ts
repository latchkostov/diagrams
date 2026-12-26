import type { DiagramFile, Simulation } from "../model/types";
import { WALL_MS } from "./limits";
import type { Played } from "./play";
import type { PlayAnswer, PlayRequest } from "./playWorker";

/** How long past its own budget the worker may run before it's terminated (a single tick that never ends). */
const GRACE_MS = 5_000;

const createWorker = () =>
  new Worker(new URL("./playWorker.ts", import.meta.url), { type: "module", name: "load-test" });

/** Plays `simulation` in a worker. Aborting terminates it at once, and the promise then never settles. */
export function playPlanned(
  diagram: DiagramFile,
  simulation: Simulation,
  signal: AbortSignal,
  create: () => Worker = createWorker,
): Promise<Played> {
  return new Promise((resolve, reject) => {
    const worker = create();
    const end = () => {
      clearTimeout(watchdog);
      worker.terminate();
    };
    const fail = () => {
      end();
      reject(new Error("The simulation couldn't be played."));
    };
    const watchdog = setTimeout(fail, WALL_MS + GRACE_MS);
    signal.addEventListener("abort", end, { once: true });
    worker.onmessage = ({ data }: MessageEvent<PlayAnswer>) => {
      if (!("played" in data)) return fail();
      end();
      resolve(data.played);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      fail();
    };
    const request: PlayRequest = { diagram, simulation };
    worker.postMessage(request);
  });
}
