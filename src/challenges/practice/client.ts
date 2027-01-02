import { workerCount } from "../../checks/outageClient";
import type { DiagramFile } from "../../model/types";
import type { Tried } from "./choose";
import { offersIn, type Offer } from "./offer";
import type { PracticeReply, PracticeRequest } from "./practiceWorker";

/** How long the faults may take to play. One that wasn't played could look the same as one that was: then none is offered. */
const WALL_MS = 90_000;

const createWorker = () =>
  new Worker(new URL("./practiceWorker.ts", import.meta.url), { type: "module", name: "practise-an-outage" });

/** Finds the faults a practice may pick, in workers; undefined when that couldn't be done. Returns how to stop it. */
export function findOffers(
  diagram: DiagramFile,
  done: (offers: Offer[] | undefined) => void,
  { create = createWorker, workers: of = workerCount(diagram.nodes.length), wallMs = WALL_MS } = {},
): () => void {
  const workers: Worker[] = [];
  const tried: Tried[] = [];
  let over = false;
  let replies = 0;
  const stop = () => {
    over = true;
    clearTimeout(watchdog);
    for (const worker of workers) worker.terminate();
  };
  const finish = (offers?: Offer[]) => {
    if (over) return;
    stop();
    done(offers);
  };
  const watchdog = setTimeout(finish, wallMs);
  try {
    for (let part = 0; part < of; part++) {
      const worker = create();
      workers.push(worker);
      worker.onmessage = ({ data }: MessageEvent<PracticeReply>) => {
        if (!data) return finish();
        tried.push(...data);
        if (++replies === of) finish(offersIn(tried));
      };
      worker.onerror = (e) => {
        e.preventDefault();
        finish();
      };
      worker.postMessage({ diagram, part, of, wallMs } satisfies PracticeRequest);
    }
  } catch {
    queueMicrotask(() => finish());
  }
  return stop;
}
