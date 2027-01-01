// Plays a finished run again off the main thread, to follow its calls (./followCalls.ts) or to tell what happened in it
// (./storyFacts.ts): one worker file for both, because most of it is the engine. One run per worker: to stop it, the
// client (./followCallsClient.ts) terminates it.

import { followCalls, type FollowRequest } from "./followCalls";
import { tellStory, type StoryRequest } from "./storyFacts";

interface WorkerScope {
  onmessage: ((e: MessageEvent<FollowRequest | StoryRequest>) => void) | null;
  /** Nothing when the run couldn't be played again. */
  postMessage(found: ReturnType<typeof followCalls> | ReturnType<typeof tellStory>): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = ({ data }) => {
  try {
    scope.postMessage("budgets" in data ? followCalls(data) : tellStory(data));
  } catch {
    scope.postMessage(undefined);
  }
};
