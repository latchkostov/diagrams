import type { ReplayControl } from "../sim/replayControls";
import type { LiveController } from "./controller";
import type { LiveOpKind } from "./controlLog";
import type { StoryMoment } from "./storyFacts";
import { fractionToTime } from "./timelineMath";

/** Everything Live can do with a run: watching it, or changing it. A new control has to say here which it is. */
const CHANGES: Record<LiveOpKind | ReplayControl["kind"], boolean> = {
  // These start a run, or only say how it is watched.
  restart: false,
  select: false,
  reload: false,
  play: false,
  speed: false,
  step: false,
  seek: false,
  resume: false,
  // The Inputs, a save and an edit of the diagram, and what reaches the engine of them.
  inputs: true,
  base: true,
  commit: true,
  patch: true,
  configuration: true,
  traffic: true,
  inject: true,
  injectSources: true,
  sendOne: true,
  fault: true,
  status: true,
  props: true,
  extend: true,
};

/** Whether anybody changed the run while it was there: by hand, in a panel, in the diagram, or from another browser. */
export function touched(c: LiveController): boolean {
  const { origin, controls } = c.verificationContext();
  return (
    c.controlLog().some(({ op }) => CHANGES[op.kind]) ||
    // Going back leaves what is still in force out of the log. It sets the traffic's switch again, mostly as it was.
    controls.some(({ op }) => CHANGES[op.kind] && !(op.kind === "traffic" && op.on === origin.initialTraffic))
  );
}

/**
 * Whether a line is a button. One rule: only in a run that nobody touched, because then any moment of it can be played
 * again. And only where End leads back to the end: the line must be before it on the scrubber, which counts in
 * thousandths, the run no longer than its timeline, and no note may pause in its last step.
 */
export function jumpable(c: LiveController): (moment: StoryMoment) => boolean {
  const { totalMs, time } = c.getState().run!;
  const { timeline = [] } = c.verificationContext().origin.simulation;
  const back =
    !touched(c) &&
    fractionToTime(1, totalMs) >= time &&
    !timeline.some(({ atMs, action }) => action.do === "note" && action.pause && atMs <= time && atMs > time - 10);
  return ({ atMs }) => back && atMs < time && Math.round((atMs / totalMs) * 1000) < 1000;
}

/** To the very moment, with everything done that happens in it, also behind a note that pauses there. */
export function jumpTo(controller: LiveController, { atMs }: StoryMoment): void {
  controller.seek(atMs);
  // Each time passes a note, unless a budget refuses it.
  for (const _ of controller.verificationContext().origin.simulation.timeline ?? [])
    if (!controller.busy && controller.getState().run?.waiting) controller.resume();
}
