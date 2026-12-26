import type { Seen } from "./plan";

// What the script writes and the comparison reads: one list of names for both.

/** What the results file calls itself; ./results.ts reads it back. */
export const RESULTS_FORMAT = "livediagrams-load-test/1";

/** The script's own counters, one for each way a request can end, and `lost`: every way but the first. */
export const COUNTERS = ["answered", "refused", "timed_out", "not_accepted", "failed", "lost"] as const;
export type Counter = (typeof COUNTERS)[number];

/** Which measurement an expectation is about. */
export const METRIC_OF: Record<Exclude<Seen, "p95" | "p50">, Counter> = {
  timedOut: "timed_out",
  lost: "lost",
  failed: "failed",
  refused: "refused",
  answered: "answered",
  rate: "answered",
};
