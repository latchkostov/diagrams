import { loadFailed, loadRecovered } from "../lib/lazyLoad";
import { loadScaling, scalingReady } from "../sim/scalingBridge";

// Everyone who waits for the scaling policies in a page (a running session, a follower) waits here: one attempt at a
// time, and one notice with Retry when it fails, for as long as someone still waits.

const waiting = new Set<() => void>();
let trying = false;

function attempt(): void {
  loadRecovered(attempt);
  if (trying) return;
  trying = true;
  loadScaling().then(
    () => {
      trying = false;
      const all = [...waiting];
      waiting.clear();
      for (const go of all) go();
    },
    () => {
      trying = false;
      if (waiting.size) loadFailed(attempt);
    },
  );
}

/**
 * Calls `go` once the policies are here: now if they are, else after their download, which starts (again, if it
 * failed). Returns the way out.
 */
export function whenScaling(go: () => void): () => void {
  if (scalingReady()) {
    go();
    return () => {};
  }
  waiting.add(go);
  attempt();
  return () => {
    if (waiting.delete(go) && !waiting.size) loadRecovered(attempt);
  };
}
