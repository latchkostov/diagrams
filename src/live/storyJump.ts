import type { VerificationContext } from "../sim/replayControls";
import type { SimulationRunState } from "../sim/types";
import type { LiveController } from "./controller";
import type { StoryMoment } from "./storyFacts";
import { fractionToTime } from "./timelineMath";

/**
 * Whether going to a moment shows the run as it was then, and End leads back to the same end. Going back drops what was
 * done by hand after that moment, as it does on the timeline, and plays the diagram as it is now. Otherwise a line is
 * words only.
 */
export function jumpable({ controls, origin }: VerificationContext, run: SimulationRunState) {
  let last = -Infinity;
  let traffic = origin.initialTraffic;
  for (const { time, op } of controls) {
    // A going back sets the traffic's switch again, and passing a pausing note is part of every replay.
    if (op.kind === "resume" || (op.kind === "traffic" && op.on === traffic)) continue;
    if (op.kind === "traffic") traffic = op.on;
    last = op.kind === "configuration" ? Infinity : time;
    if (last === Infinity) break;
  }
  // The timeline's far end is the estimate: a run that took longer wouldn't be over there.
  const reached = fractionToTime(1, run.totalMs) >= run.time;
  return ({ atMs }: StoryMoment) => reached && atMs >= last && atMs < run.time;
}

/** To the very moment, with everything done that happens in it, also behind a note that pauses there. */
export function jumpTo(controller: LiveController, { atMs }: StoryMoment): void {
  controller.seek(atMs);
  for (let i = 0; i < 100 && !controller.busy && controller.getState().run?.waiting; i++) controller.resume();
}
