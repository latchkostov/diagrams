import { LiveController } from "../../live/controller";
import { findStory } from "../../live/followCallsClient";
import type { StoryMoment } from "../../live/storyFacts";
import { storyRequest } from "../../live/storyRequest";
import type { DiagramFile } from "../../model/types";
import { FAULT_AT } from "../incident";
import { practiceRun, type PracticeFault } from "./run";

// What happened in a practice, once it's over: the story Live tells of any finished run (src/live/storyFacts.ts).

/** As long as it takes for what follows to follow. */
const TELLS = 60_000;

/** What the app did, as the story says it. */
export const ownMoment = (fault: PracticeFault): StoryMoment =>
  fault.kind === "node"
    ? { atMs: FAULT_AT, kind: "status", node: fault.node, status: "down" }
    : fault.kind === "slow"
      ? { atMs: FAULT_AT, kind: "slow", node: fault.node, factor: fault.factor }
      : { atMs: FAULT_AT, kind: "link", edge: fault.edge, cut: true };

/** The same thing, whenever it was. */
const what = (moment: StoryMoment) => JSON.stringify({ ...moment, atMs: 0 });

/**
 * What to tell of a run: what was done, and what came after it. What began before it isn't told, nor what happens without
 * it just as well: under the outage it would read as if the outage did it.
 */
export function storyOf(
  fault: PracticeFault,
  moments: readonly StoryMoment[],
  without: readonly StoryMoment[],
): StoryMoment[] {
  const own = ownMoment(fault);
  const known = new Set([own, ...without].map(what));
  return [own, ...moments.filter((m) => m.atMs >= FAULT_AT && !known.has(what(m))).sort((a, b) => a.atMs - b.atMs)];
}

/** Plays it once more, out of sight, with the outage and without, and tells what there is to tell. Returns how to stop it. */
export function watchStory(
  diagram: DiagramFile,
  fault: PracticeFault,
  tell: (moments: readonly StoryMoment[]) => void,
): () => void {
  let stop: (() => void) | undefined;
  let over = false;
  const read = async (fault?: PracticeFault): Promise<readonly StoryMoment[] | undefined> => {
    const controller = new LiveController(diagram);
    try {
      controller.selectSimulation({ ...practiceRun(diagram, fault), durationMs: TELLS });
      controller.setPlaying(true);
      for (let at = 0; at < TELLS && !over; at += 1_000) {
        controller.advance(1_000);
        await new Promise<void>((resolve) => setTimeout(resolve));
      }
      controller.publish();
      if (over || !controller.getState().run) return undefined;
      const request = storyRequest(controller);
      return await new Promise((resolve) => (stop = findStory(request, resolve)));
    } finally {
      controller.dispose();
    }
  };
  void (async () => {
    const moments = await read(fault);
    const without = moments && (await read());
    if (!over && moments && without) tell(storyOf(fault, moments, without));
  })();
  return () => {
    over = true;
    stop?.();
  };
}
