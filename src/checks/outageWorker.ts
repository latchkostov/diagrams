// What breaks first, off the main thread: plays one share of the components (src/checks/outageSweep.ts) and posts each
// outcome as it finishes, so a sweep that is stopped keeps what it has. The client stops it by terminating it.

import type { DiagramFile } from "../model/types";
import { sweepOutages, type SweepEnd, type SweepOptions, type SweepStep } from "./outageSweep";

export interface OutageRequest {
  diagram: DiagramFile;
  options: Pick<SweepOptions, "simulation" | "wallMs" | "part" | "of">;
}
export type OutageMessage =
  Exclude<SweepStep, { kind: "slice" }> | { kind: "end"; end: SweepEnd } | { kind: "error"; error: string };

interface WorkerScope {
  onmessage: ((e: MessageEvent<OutageRequest>) => void) | null;
  postMessage(message: OutageMessage): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  try {
    const sweep = sweepOutages(e.data.diagram, e.data.options);
    for (;;) {
      const next = sweep.next();
      if (next.done) return scope.postMessage({ kind: "end", end: next.value });
      if (next.value.kind !== "slice") scope.postMessage(next.value);
    }
  } catch (err) {
    scope.postMessage({ kind: "error", error: err instanceof Error ? err.message : String(err) });
  }
};
