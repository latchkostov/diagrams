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

const same = (a: StoryMoment, b: StoryMoment) =>
  JSON.stringify({ ...a, atMs: 0 }) === JSON.stringify({ ...b, atMs: 0 });

/** Plays it once more, out of sight, and tells what there is to tell. Returns how to stop it. */
export function watchStory(
  diagram: DiagramFile,
  fault: PracticeFault,
  tell: (moments: readonly StoryMoment[]) => void,
): () => void {
  let stop: (() => void) | undefined;
  let over = false;
  const controller = new LiveController(diagram);
  void (async () => {
    controller.selectSimulation({ ...practiceRun(diagram, fault), durationMs: TELLS });
    controller.setPlaying(true);
    for (let at = 0; at < TELLS && !over; at += 1_000) {
      controller.advance(1_000);
      await new Promise<void>((resolve) => setTimeout(resolve));
    }
    controller.publish();
    if (over || !controller.getState().run) return;
    stop = findStory(storyRequest(controller), (moments) => {
      if (!moments) return;
      const own = ownMoment(fault);
      tell([own, ...moments.filter((m) => !same(m, own))]);
    });
  })().finally(() => controller.dispose());
  return () => {
    over = true;
    stop?.();
  };
}
