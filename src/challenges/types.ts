import type { DiagramFile, Expectation, Simulation } from "../model/types";

/**
 * A challenge is data: a diagram that fails, the run that shows it, and what has to hold (docs/research/challenges.md).
 * Nothing here says how to solve it. The known solutions and known wrong fixes are in ./answers.fixture.ts, for tests.
 */
export type ChallengeId =
  | "after-the-sale"
  | "mail-is-down"
  | "idle-trackers"
  | "one-slow-service"
  | "everyone-asks-again"
  | "outage-that-stays";

/**
 * One measurement behind a goal. Measure what the customer got, where the customer is: how many *different* orders
 * arrived, not how many arrived; what a fallback answered at the front, not only behind it (docs/research/challenges.md).
 */
export type GoalCheck = (
  | {
      expect: Omit<Expectation, "id" | "label">;
      /** It must hold at every copy of the part too. */
      copies?: true;
    }
  /** At least this many different messages the customer sent got to `at`. */
  | { different: { at: string; atLeast: number } }
  /** Of the requests `of` had answered, how many never got to `at`, or a copy of it: at most this many. */
  | { without: { of: string; at: string; atMost: number } }
  /** A fallback answered in place of `of`, wherever on the way to it: at most this many times. */
  | { standIns: { of: string; atMost: number } }
  /** Requests that got to `at` and its copies together, refused ones too: at most this many. */
  | { asked: { at: string; atMost: number } }
) & {
  /** What happened instead, given the measured value: the last one, or the worst when it must always hold. */
  why(value: number): string;
};

export interface Goal {
  id: string;
  label(): string;
  /** All of them must hold; the first that doesn't says why. */
  checks: readonly GoalCheck[];
}

/** What a shortcut would leave out (./rules.ts). */
export interface ChallengeRules {
  /** Parts the problem can do without; every other one of the starting diagram must stay. */
  optional?: readonly string[];
  /** All traffic has to pass through this part, or a copy of it, on its way to `to`. */
  through: readonly { part: string; to?: string }[];
  /** `from` must still ask `to`, through any number of parts, and wait for the answer. */
  asks?: readonly { from: string; to: string; why?(): string }[];
}

export interface Challenge {
  id: ChallengeId;
  /** A new version of the problem forgets old attempts, and keeps what was solved. */
  version: number;

  level: "easy" | "medium" | "hard";
  title(): string;
  problem(): string;
  /** The starting diagram, without its simulation. */
  start(): DiagramFile;
  /** The run that shows the problem and tests the fix: traffic, faults and how long. */
  run: Pick<Simulation, "traffic" | "timeline"> & { durationMs: number };
  goals: readonly Goal[];
  /** At most this many replicas, in all services together. */
  replicas?: number;
  rules: ChallengeRules;
  hints: readonly (() => string)[];
  /** What the problem really was, once it's solved. */
  lesson(): string;
}
