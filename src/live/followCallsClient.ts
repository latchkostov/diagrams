import type { PathReport } from "../sim/callPath";
import type { FollowRequest } from "./followCalls";
import type { StoryMoment, StoryRequest } from "./storyFacts";

/** How long the run may take to play again. */
const WALL_MS = 20_000;

const createWorker = () =>
  new Worker(new URL("./followCallsWorker.ts", import.meta.url), { type: "module", name: "slow-calls" });

/**
 * Plays a finished run again in a worker; `done` gets what it found, or undefined when the run couldn't be played again
 * in time. The returned function stops it, after which `done` isn't called.
 */
function playAgain<Found>(
  request: FollowRequest | StoryRequest,
  done: (found: Found | undefined) => void,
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
  const finish = (found?: Found) => {
    if (over) return;
    stop();
    done(found);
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

/** Follows the run's slow calls: one report per budget. */
export const followSlowCalls: (
  request: FollowRequest,
  done: (reports: (PathReport | undefined)[] | undefined) => void,
  create?: () => Worker,
  wallMs?: number,
) => () => void = playAgain;

/** What happened in the run, in order of time. */
export const findStory: (
  request: StoryRequest,
  done: (moments: StoryMoment[] | undefined) => void,
  create?: () => Worker,
  wallMs?: number,
) => () => void = playAgain;
