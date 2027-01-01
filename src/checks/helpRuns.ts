import type { DiagramFile } from "../model/types";
import { askHelp } from "./helpClient";
import { helpCallers, pairsOf, type HelpKind, type HelpTried } from "./helpPlan";
import type { HelpEnd } from "./helpPlay";
import type { OutageOutcome } from "./outagePlan";

// What would help?, as the Checks card shows it: the run in flight, and the results so far of each outage in the ranking.
// They belong to the ranking's own outcomes, so they last as long as those do and go out of date with them. In memory
// only, never in the file.

/** `closed`: its list was closed, or the card. Opened again, it goes on by itself. */
export type HelpEarly = "stop" | "closed" | "edit" | Exclude<HelpEnd, "complete"> | "failed" | "unsupported";

export interface HelpView {
  running: boolean;
  /** Undefined until it's known what there is to try. */
  tried?: HelpTried;
  /** Why it ended before everything was tried. */
  early?: HelpEarly;
}

/** The changes with every run played. */
export const helpDone = (tried: HelpTried | undefined): HelpKind[] =>
  tried?.choice.changes.flatMap(({ kind }) => (pairsOf(tried, kind) === undefined ? [] : [kind])) ?? [];

export class HelpRuns {
  private readonly views = new WeakMap<OutageOutcome, HelpView>();
  private running: { outcome: OutageOutcome; cancel(): void } | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly ask: typeof askHelp = askHelp) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get(outcome: OutageOutcome): HelpView | undefined {
    return this.views.get(outcome);
  }

  /** Plays an outage of the ranking with each change, keeping what it has of it. One at a time. */
  start(outcome: OutageOutcome, diagram: DiagramFile, traffic: string | null) {
    this.stop();
    const done = helpDone(this.get(outcome)?.tried);
    const known = this.get(outcome)?.tried;
    // Half a change is worth nothing: it's played again, both runs of it.
    let tried = known && {
      ...known,
      after: Object.fromEntries(done.map((kind) => [kind, known.after[kind]])) as HelpTried["after"],
    };
    const callers = known?.callers ?? helpCallers(diagram, outcome.node);
    const show = (view: HelpView) => this.show(outcome, view);
    show({ running: true, tried });
    const cancel = this.ask(
      diagram,
      {
        step: (step) => {
          if (step.kind === "choice")
            tried ??= { callers, choice: step.choice, watchedMs: step.watchedMs, before: [], after: {} };
          else if (tried && step.kind === "before")
            tried = { ...tried, before: put(tried.before, step.run, step.outcome) };
          else if (tried && step.kind === "after")
            tried = {
              ...tried,
              after: { ...tried.after, [step.change]: put(tried.after[step.change] ?? [], step.run, step.outcome) },
            };
          show({ running: true, tried });
        },
        end: (end) => {
          this.running = null;
          show({ running: false, tried, ...(end !== "complete" && { early: end }) });
        },
      },
      { node: outcome.node, simulation: traffic ?? undefined, ...(done.length && { done }) },
    );
    this.running = { outcome, cancel };
  }

  /** Stops what's in flight, keeping what it found; true if there was something. */
  readonly stop = (why: "stop" | "closed" | "edit" = "stop"): boolean => {
    if (!this.running) return false;
    const { outcome, cancel } = this.running;
    this.running = null;
    cancel();
    const { tried } = this.get(outcome)!;
    // The last result can arrive just before a Stop: then nothing was left out.
    const all = tried && helpDone(tried).length === tried.choice.changes.length;
    this.show(outcome, { running: false, tried, ...(!all && { early: why }) });
    return true;
  };

  private show(outcome: OutageOutcome, view: HelpView) {
    this.views.set(outcome, view);
    for (const listener of this.listeners) listener();
  }
}

const put = <T>(list: readonly T[], at: number, value: T): T[] => {
  const next = [...list];
  next[at] = value;
  return next;
};

export const helpRuns = new HelpRuns();
