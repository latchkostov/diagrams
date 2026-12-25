// Follows a finished run's calls off the main thread (./followCalls.ts). One run per worker: to stop it, the client
// (./followCallsClient.ts) terminates it.

import type { PathReport } from "../sim/callPath";
import { followCalls, type FollowRequest } from "./followCalls";

interface WorkerScope {
  onmessage: ((e: MessageEvent<FollowRequest>) => void) | null;
  /** Without reports, the run couldn't be played again. */
  postMessage(reports: (PathReport | undefined)[] | undefined): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  try {
    scope.postMessage(followCalls(e.data));
  } catch {
    scope.postMessage(undefined);
  }
};
