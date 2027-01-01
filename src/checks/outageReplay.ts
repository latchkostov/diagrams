import { t } from "../i18n";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import { playOutages } from "./outageClient";
import type { OutageMoments, OutageOutcome, OutagePlan, OutageTarget } from "./outagePlan";
import { noOutages } from "./outageWords";

// One outage of the ranking, played again in the sweep's worker for its moments. The same diagram, traffic and seed, so
// its numbers are the row's.

export interface Replay {
  plan: OutagePlan;
  outcome: OutageOutcome;
  moments: OutageMoments;
}

/** Why there is none, in words. */
export class ReplayFailure extends Error {}

export interface ReplayRequest {
  target: OutageTarget;
  /** What it's called, for when nothing reaches it. */
  name: string;
  /** The ranking's traffic: a saved simulation's id, or null for the diagram's own rates. */
  traffic: string | null;
  signal: AbortSignal;
}
export type PlayReplay = (diagram: DiagramFile, asked: ReplayRequest) => Promise<Replay>;

/** Rejects with a ReplayFailure; never settles once it's stopped. */
export const replayOutage: PlayReplay = (diagram, { target, name, traffic, signal }) =>
  new Promise((resolve, reject) => {
    let plan: OutagePlan | undefined;
    const fail = (why: string) => reject(new ReplayFailure(why));
    const stop = playOutages(
      diagram,
      {
        plan: (made) => (plan = made),
        outcome: (outcome, moments) => plan && moments && resolve({ plan, outcome, moments }),
        // After an outcome this changes nothing.
        end: (end) => {
          if (end === "complete") fail(t("whatBreaks.onlyNothing", { name: isolate(name) }));
          else if (end === "time") fail(t("drillSheet.outOfTime"));
          else fail(noOutages(end, traffic !== null));
        },
      },
      { simulation: traffic ?? undefined, only: target, moments: true },
    );
    signal.addEventListener("abort", stop, { once: true });
  });
