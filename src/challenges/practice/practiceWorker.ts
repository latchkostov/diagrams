import "../../sim/cache/cacheRuntime";
import type { DiagramFile } from "../../model/types";
import { tryFaults, type Tried } from "./choose";
import { allFaults } from "./run";

// Finds what a practice may pick, off the main thread (./client.ts stops it by terminating it).

export interface PracticeRequest {
  diagram: DiagramFile;
  part: number;
  of: number;
  /** How long there is. */
  wallMs: number;
}
/** Nothing when the diagram couldn't be played, or not nearly in time: then nobody waits for it. */
export type PracticeReply = Tried[] | undefined;
/** Before it: how many were tried. */
export type PracticeProgress = number;

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<PracticeRequest>) => void) | null;
  postMessage(reply: PracticeReply | PracticeProgress): void;
};
const ENOUGH_MS = 15_000;
scope.onmessage = ({ data: { diagram, part, of, wallMs } }) => {
  try {
    const began = performance.now();
    const all = Math.ceil(allFaults(diagram).length / of);
    const tried: Tried[] = [];
    for (const one of tryFaults(diagram, part, of)) {
      tried.push(one);
      scope.postMessage(tried.length);
      const took = performance.now() - began;
      // Twice as long as there is, going by what was played so far.
      if (took > ENOUGH_MS && (took / tried.length) * all > 2 * wallMs) return scope.postMessage(undefined);
    }
    scope.postMessage(tried);
  } catch {
    scope.postMessage(undefined);
  }
};
