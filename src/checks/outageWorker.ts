// What breaks first, off the main thread: plays one share of the outages (src/checks/outageSweep.ts) and posts each
// outcome as it finishes, so a sweep that is stopped keeps what it has. The client stops it by terminating it.
// It plays What would help? too (./helpPlay.ts), always asked after a sweep, and Compare how they run
// (src/compare/runs/play.ts): a worker of their own would be this one again, downloaded twice.

import { playVersions, type RunsEnd, type RunsStep } from "../compare/runs/play";
import type { Versions } from "../compare/runs/plan";
import type { DiagramFile, Simulation } from "../model/types";
import { playHelp, type HelpEnd, type HelpOptions, type HelpStep } from "./helpPlay";
import { sweepOutages, type SweepEnd, type SweepOptions, type SweepStep } from "./outageSweep";

export interface OutageRequest {
  diagram: DiagramFile;
  options: Omit<SweepOptions, "now">;
}
export type OutageMessage =
  Exclude<SweepStep, { kind: "slice" }> | { kind: "end"; end: SweepEnd } | { kind: "error"; error: string };

export interface HelpRequest {
  diagram: DiagramFile;
  help: Omit<HelpOptions, "now">;
}
export type HelpMessage =
  Exclude<HelpStep, { kind: "slice" }> | { kind: "end"; end: HelpEnd } | { kind: "error"; error: string };

export interface RunsRequest {
  versions: Versions;
  simulation: Simulation;
  wallMs: number;
}
export type RunsMessage =
  Exclude<RunsStep, { kind: "slice" }> | { kind: "end"; end: RunsEnd } | { kind: "error"; error: string };

interface WorkerScope {
  onmessage: ((e: MessageEvent<OutageRequest | HelpRequest | RunsRequest>) => void) | null;
  postMessage(message: OutageMessage | HelpMessage | RunsMessage): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  try {
    const asked = e.data;
    const steps =
      "versions" in asked
        ? playVersions(asked.versions, asked.simulation, asked)
        : "help" in asked
          ? playHelp(asked.diagram, asked.help)
          : sweepOutages(asked.diagram, asked.options);
    for (;;) {
      const next = steps.next();
      if (next.done) return scope.postMessage({ kind: "end", end: next.value });
      if (next.value.kind !== "slice") scope.postMessage(next.value);
    }
  } catch (err) {
    scope.postMessage({ kind: "error", error: err instanceof Error ? err.message : String(err) });
  }
};
