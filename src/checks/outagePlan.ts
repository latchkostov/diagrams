import type { Simulation } from "../model/types";

// What breaks first, the parts both sides need: what the worker reports, and the one simulation it plays per component
// (so Live can play the very same one). No engine import: the Checks card reads this on the main thread.

/** How long each component is down, and how long the run goes on after it comes back, simulated. */
export const OUTAGE_MS = 10_000;
export const AFTER_MS = 15_000;
/** Shares are whole percentages: below this one, a missing share says "under 1%". */
export const SMALL_SHARE = 1;

export const SWEEP_LIMITS = {
  /** Wall-clock time for the whole sweep. Components not finished within it are named as not tried. */
  wallMs: 60_000,
  /** Simulated time a saved simulation plays, at most. */
  simulatedMs: 60_000,
} as const;

/** What the sweep played, and against what. */
export interface OutagePlan {
  /** The traffic, with nothing down: a saved simulation without its own outages, or the diagram's own rates. */
  simulation: Simulation;
  /** When each component goes down. */
  startMs: number;
  /** The simulation is longer than the sweep plays: its end-of-run expectations aren't judged. */
  cut: boolean;
  /** Every component to take down, busiest first, so a sweep that ends early has tried the ones that matter most. */
  candidates: string[];
  /** Components no message can reach: taking them down would show nothing. */
  idle: string[];
  /** Components so few messages reach that the run with nothing down had none to show. */
  rare: string[];
  /** The run with nothing down already loses messages; every count here is on top of those. */
  baselineLoses: boolean;
  /** The run with nothing down ends with messages piling up faster than they're handled: the shares are rough. */
  baselinePilesUp: boolean;
}

/** What one component's outage did, on top of what the same run does with nothing down. Real messages. */
export interface OutageOutcome {
  node: string;
  /**
   * Percent (whole, or what there is between 0 and 1) of what the traffic this met normally delivers that hadn't
   * arrived when the run ended: that the last component on its way hadn't handled (src/checks/arrivals.ts). Null: in this diagram, what goes by this
   * component isn't on the way to such an end, so there's no share to give.
   */
  missing: number | null;
  lost: number;
  deadLettered: number;
  /** Turned away by a rate limit or a quota: not lost by the engine's count, and not arrived either. */
  refused: number;
  /** Still held up when the run ended, less those that normally are. Back to normal allows for a few. */
  waiting: number;
  callers: string[];
  /** Callers that answered from a fallback, and how many requests more that completed. They count as arrived. */
  fallback: { node: string; requests: number }[];
  /** From coming back until nothing more was lost and nothing was late; null: not by the end of the run. */
  recoveredMs: number | null;
  /** Saved expectations that hold with nothing down and fail with this down. */
  failed: string[];
}

/** Lasting harm: messages lost, set aside, refused or still held up at the end, or an expectation that fails. */
export const harmful = (o: OutageOutcome) =>
  o.recoveredMs === null ||
  o.lost > 0 ||
  o.deadLettered > 0 ||
  o.refused > 0 ||
  o.failed.length > 0 ||
  shownShare(o) > 0;

/** What the ranking compares: the share as the card shows it. No share ranks as the smallest. */
export const shownShare = (o: OutageOutcome) => (o.missing && o.missing >= SMALL_SHARE ? o.missing : 0);

/**
 * Worst first: the larger missing share, then more messages lost, then the slower recovery, then the diagram's reading
 * order (`rank`). Shares compare as they're shown, so a row never sits above another for a difference nobody can see.
 */
export function outageOrder(rank: (node: string) => number) {
  const recovery = (o: OutageOutcome) => o.recoveredMs ?? Infinity;
  return (a: OutageOutcome, b: OutageOutcome): number =>
    shownShare(b) - shownShare(a) ||
    b.lost - a.lost ||
    (recovery(a) === recovery(b) ? 0 : recovery(b) - recovery(a)) ||
    rank(a.node) - rank(b.node);
}

/** The simulation that takes `node` down once: what the sweep plays, and what Play opens in Live. */
export function outageSimulation(
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  node: string,
  { id = "outage", title = "" } = {},
): Simulation {
  const step = (atMs: number, down: boolean) => ({
    atMs,
    action: { do: "fault", fault: { kind: "node", node, down }, drill: "dependency-outage" } as const,
  });
  return {
    ...plan.simulation,
    id,
    title,
    timeline: [...(plan.simulation.timeline ?? []), step(plan.startMs, true), step(plan.startMs + OUTAGE_MS, false)],
  };
}
