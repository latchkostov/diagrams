// Plays one simulation off the main thread, for the comparison (./play.ts). The client stops it by terminating it.
import type { DiagramFile, Simulation } from "../model/types";
import { play, type Played } from "./play";

export interface PlayRequest {
  diagram: DiagramFile;
  simulation: Simulation;
}
export type PlayAnswer = { played: Played } | { failed: true };

interface WorkerScope {
  onmessage: ((e: MessageEvent<PlayRequest>) => void) | null;
  postMessage(message: PlayAnswer): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = ({ data }) => {
  try {
    scope.postMessage({ played: play(data.diagram, data.simulation) });
  } catch {
    scope.postMessage({ failed: true });
  }
};
