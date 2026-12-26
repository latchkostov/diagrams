import type { DiagramFile } from "../model/types";
import { resolveNodeProps } from "../sim/defaults";
import { simulationContent } from "../sim/simulationContent";
import { stencilRole } from "../stencils/roles";
import {
  outagesTried,
  targetKey,
  targetOf,
  targetsOf,
  type OutageKind,
  type OutageOutcome,
  type OutagePlan,
  type OutageTarget,
} from "./outagePlan";

// What breaks first, for the Checks card: the sweep in flight and the last result, kept for as long as the canvas is
// (closing the card, or playing an outage in Live, keeps the result). In memory only, never in the file. An edit a
// simulation would see stops a sweep and marks a result as out of date; Undo makes it current again.

/** Why there's nothing to rank. */
export type NoResult = "traffic" | "tooBig" | "failed" | "unsupported";

export type OutageView =
  | { status: "idle"; stopped?: "stop" | "edit" }
  /** `total` is known once the run with nothing down has played. */
  /** `done` and `total` are of components; `more` of the boundaries and connections after them. */
  | {
      status: "running";
      done: number;
      total?: number;
      more?: { done: number; total: number };
      only?: OutageTarget;
    }
  | { status: "none"; why: NoResult }
  | {
      status: "done";
      plan: OutagePlan;
      outcomes: OutageOutcome[];
      /** Why it ended early: `outcomes` doesn't cover everything the plan has. */
      early?: Early;
      /** The one target that was asked for, when no message reaches it. */
      nothing?: OutageTarget;
    };
/** `only`: one target was asked for, and the others weren't tried. */
type Early = "stop" | "edit" | "time" | "tooBig" | "failed" | "only";

/** Which of the rankings shows, and the outage that is open in it: undefined is the worst one. */
export interface OutageFocus {
  kind: OutageKind;
  open?: string | null;
  /** Chosen on the canvas: its row has to come into view. */
  onCanvas?: boolean;
}

/** How soon after an edit it's looked at: a drag or fast typing is many edits. */
const LOOK_MS = 100;

type Client = typeof import("./outageClient");

export class OutageRuns {
  private view: OutageView = { status: "idle" };
  /** What the sweep in flight, or the result, is about; and the traffic it used. */
  private basis: string | null = null;
  private used: string | null = null;
  private picked: string | null = null;
  private cancel: (() => void) | null = null;
  private plan: OutagePlan | null = null;
  private outcomes: OutageOutcome[] = [];
  private only: OutageTarget | undefined;
  private focused: OutageFocus = { kind: "component" };
  private stale = false;
  private look: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();

  /** `componentsOnly`: for the review report, whose table is about components. */
  constructor(
    private readonly load: () => Promise<Client> = () => import("./outageClient"),
    private readonly componentsOnly = false,
  ) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly get = (): OutageView => this.view;

  /**
   * The traffic the next sweep uses: a saved simulation's id, or null for the diagram's own rates. What was picked,
   * while it's still there; else the diagram's own, or the first simulation when no source sends anything.
   */
  traffic(diagram: DiagramFile, sends: boolean): string | null {
    const saved = diagram.simulations ?? [];
    if (this.picked === OWN) return null;
    if (saved.some((s) => s.id === this.picked)) return this.picked;
    return sends ? null : (saved[0]?.id ?? null);
  }
  /** The traffic the sweep in flight, or the last result, used. */
  readonly usedTraffic = () => this.used;

  readonly focus = (): OutageFocus => this.focused;
  /** Shows an outage's row, or another of the rankings. */
  readonly focusOn = (focus: OutageFocus) => {
    const { kind, open } = this.focused;
    const view = this.view;
    if (kind === focus.kind && open === focus.open && !(view.status === "done" && view.nothing)) return;
    this.focused = focus;
    if (view.status === "done" && view.nothing) {
      const { nothing: _nothing, ...ranking } = view;
      this.show(ranking);
    } else this.show(view);
  };

  pick(id: string | null) {
    this.picked = id ?? OWN;
    // A new object: what shows also depends on the pick.
    this.show({ ...this.view });
  }

  /** Whether the result shown is from before an edit, as of the last look. */
  readonly shownStale = () => this.stale;

  /** The diagram changed, or may have: soon, an edit a simulation would see stops a sweep or marks its result. */
  changed(read: () => DiagramFile) {
    if (this.view.status === "idle") return;
    this.look ??= setTimeout(() => this.lookNow(read), LOOK_MS);
  }
  lookNow(read: () => DiagramFile) {
    this.stopLooking();
    if (this.view.status === "idle") return;
    const stale = this.isStale(read());
    if (stale === this.stale) return;
    this.stale = stale;
    if (!stale || !this.stop("edit")) this.show(this.view);
  }
  stopLooking() {
    clearTimeout(this.look);
    this.look = undefined;
  }

  /** Whether `diagram` is no longer what the sweep, or the result, is about, as a simulation sees it. */
  isStale(diagram: DiagramFile): boolean {
    return this.basis !== null && this.basis !== basisOf(diagram, this.used);
  }

  /** Whether there's more to try than the result has, on the same diagram and traffic. */
  canContinue(diagram: DiagramFile, traffic: string | null): boolean {
    const { view } = this;
    return (
      view.status === "done" &&
      view.early !== undefined &&
      view.early !== "tooBig" &&
      traffic === this.used &&
      !this.isStale(diagram)
    );
  }

  /** Tries everything, or `only` one target. What a result for the same diagram and traffic already has is kept. */
  start(diagram: DiagramFile, traffic: string | null, only?: OutageTarget) {
    this.cancel?.();
    const goesOn = traffic === this.used && !this.isStale(diagram) && (only || this.canContinue(diagram, traffic));
    this.used = traffic;
    this.basis = basisOf(diagram, traffic);
    this.stale = false;
    this.only = only;
    if (!goesOn) {
      this.plan = null;
      this.outcomes = [];
      this.focused = { kind: "component" };
    }
    if (only) {
      this.focused = { kind: only.kind, open: only.id };
      // A running sweep may already have answered the question. Keep one row per target.
      if (this.plan && this.outcomes.some((outcome) => targetKey(targetOf(outcome)) === targetKey(only))) {
        this.cancel = null;
        this.finish();
        return;
      }
    }
    const done = this.outcomes.map((o) => targetKey(targetOf(o)));
    let stopped = false;
    let halt = () => {};
    const cancel = () => {
      stopped = true;
      halt();
    };
    this.cancel = cancel;
    this.progress();
    this.load().then(
      (client) => {
        if (stopped) return;
        halt = client.playOutages(
          diagram,
          {
            plan: (plan) => {
              this.plan = plan;
              this.progress();
            },
            outcome: (outcome) => {
              // A new list: what shows is worked out again for each.
              this.outcomes = [...this.outcomes, outcome];
              this.progress();
            },
            end: (end) => {
              this.cancel = null;
              if (end === "complete") this.finish();
              else if (end === "traffic" || end === "unsupported") this.show({ status: "none", why: end });
              else this.finish(end);
            },
          },
          {
            simulation: traffic ?? undefined,
            ...(only ? { only } : done.length ? { done } : {}),
            ...(this.componentsOnly && { componentsOnly: true }),
          },
        );
      },
      () => {
        if (stopped) return;
        this.cancel = null;
        this.finish("failed");
      },
    );
  }

  /** Stops a sweep in flight, keeping what it found; true if there was one (Esc stops it before it closes the card). */
  readonly stop = (why: "stop" | "edit" = "stop"): boolean => {
    if (!this.cancel) return false;
    this.cancel();
    this.cancel = null;
    this.finish(why);
    return true;
  };

  private progress() {
    const { plan, only, outcomes } = this;
    const { more, ...tried } = plan ? outagesTried(plan, outcomes) : { done: outcomes.length };
    this.show({ status: "running", ...tried, ...(more?.total && { more }), ...(only && { only }) });
  }

  private finish(early?: Early) {
    const { plan, outcomes, only } = this;
    const tried = new Set(outcomes.map((o) => targetKey(targetOf(o))));
    if (only && !early) early = "only";
    if (plan && (outcomes.length || early === "only"))
      this.show({
        status: "done",
        plan,
        outcomes,
        // The last outcome can arrive just before a Stop: then nothing was left out.
        ...(early && targetsOf(plan).some((target) => !tried.has(targetKey(target))) ? { early } : {}),
        ...(only && early === "only" && !tried.has(targetKey(only)) ? { nothing: only } : {}),
      });
    else if (early === "stop" || early === "edit") {
      this.basis = null;
      this.stale = false;
      this.show({ status: "idle", stopped: early });
    } else this.show({ status: "none", why: early === "time" || early === "tooBig" ? "tooBig" : "failed" });
  }

  private show(view: OutageView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}

/** Whether a source on the diagram sends anything by itself: then its own rates are the traffic to start from. */
export const sendsTraffic = (diagram: DiagramFile) =>
  diagram.nodes.some(
    (n) => stencilRole(n.stencil) === "source" && (resolveNodeProps(diagram, n, {}).ratePerSec ?? 0) > 0,
  );

/** Picked on purpose, so a diagram whose sources send nothing doesn't fall back to a simulation. */
const OWN = "\0own";

/** What a sweep plays of a file: its other simulations don't matter (keeping a played outage changes nothing). */
const basisOf = (diagram: DiagramFile, traffic: string | null) =>
  simulationContent({ ...diagram, simulations: diagram.simulations?.filter((s) => s.id === traffic) ?? [] });

const kept = new WeakMap<object, OutageRuns>();

/** The runs of one canvas, by its editor: they last as long as the canvas does. */
export function outageRunsOf(editor: object): OutageRuns {
  let runs = kept.get(editor);
  if (!runs) kept.set(editor, (runs = new OutageRuns()));
  return runs;
}
