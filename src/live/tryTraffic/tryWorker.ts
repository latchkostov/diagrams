// Try it in the simulation, off the main thread: plays the levels (./search.ts) and posts each as it finishes, so a
// search that is stopped keeps what it has. The client stops it by terminating it.

import type { DiagramFile, Simulation } from "../../model/types";
import { searchTraffic, type TryEnd, type TryStep } from "./search";

export interface TryRequest {
  diagram: DiagramFile;
  simulation: Simulation;
  own: boolean;
  wallMs?: number;
}
export type TryMessage =
  Exclude<TryStep, { kind: "slice" }> | { kind: "end"; end: TryEnd } | { kind: "error"; error: string };

interface WorkerScope {
  onmessage: ((e: MessageEvent<TryRequest>) => void) | null;
  postMessage(message: TryMessage): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = ({ data: { diagram, simulation, ...options } }) => {
  try {
    const search = searchTraffic(diagram, simulation, options);
    for (;;) {
      const next = search.next();
      if (next.done) return scope.postMessage({ kind: "end", end: next.value });
      if (next.value.kind !== "slice") scope.postMessage(next.value);
    }
  } catch (err) {
    scope.postMessage({ kind: "error", error: err instanceof Error ? err.message : String(err) });
  }
};
