import type { LiveController } from "./controller";
import type { StoryRequest } from "./storyFacts";
import { endMark } from "./storyMark";

/** What the worker needs to tell the story of the run that has just ended. */
export const storyRequest = (c: LiveController): StoryRequest => ({
  context: c.verificationContext(),
  untilMs: c.getState().run!.time,
  mark: endMark(c.realSnapshot(), c.verificationContext()),
});
