import type { DiagramFile } from "../model/types";
import { simulationContent } from "../sim/simulationContent";
import type { OutageOutcome, OutagePlan } from "./outagePlan";

// What breaks first, for the Checks card: the sweep in flight and the last result, kept for as long as the canvas is
// (closing the card, or playing an outage in Live, keeps the result). In memory only, never in the file. An edit a
// simulation would see stops a sweep and marks a result as out of date; Undo makes it current again.

/** Why there's nothing to rank. */
export type NoResult = "traffic" | "tooBig" | "failed" | "unsupported";

export type OutageView =
  | { status: "idle"; stopped?: "stop" | "edit" }
  /** `total` is known once the run with nothing down has played. */
  | { status: "running"; done: number; total?: number }
  | { status: "none"; why: NoResult }
  | {
      status: "done";
      plan: OutagePlan;
      outcomes: OutageOutcome[];
      /** Why it ended early: `outcomes` doesn't cover every candidate. */
      early?: "stop" | "edit" | "time" | "failed";
    };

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
  private readonly listeners = new Set<() => void>();

  constructor(private readonly load: () => Promise<Client> = () => import("./outageClient")) {}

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

  pick(id: string | null) {
    this.picked = id ?? OWN;
    // A new object: what shows also depends on the pick.
    this.show({ ...this.view });
  }

  /** Whether `diagram` is no longer what the sweep, or the result, is about, as a simulation sees it. */
  isStale(diagram: DiagramFile): boolean {
    return this.basis !== null && this.basis !== basisOf(diagram, this.used);
  }

  start(diagram: DiagramFile, traffic: string | null) {
    this.cancel?.();
    this.used = traffic;
    this.basis = basisOf(diagram, traffic);
    this.plan = null;
    this.outcomes = [];
    let stopped = false;
    let halt = () => {};
    const cancel = () => {
      stopped = true;
      halt();
    };
    this.cancel = cancel;
    this.show({ status: "running", done: 0 });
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
              this.outcomes.push(outcome);
              this.progress();
            },
            end: (end) => {
              this.cancel = null;
              if (end === "complete") this.finish();
              else if (end === "time" || end === "failed") this.finish(end);
              else this.show({ status: "none", why: end });
            },
          },
          { simulation: traffic ?? undefined },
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
    this.show({ status: "running", done: this.outcomes.length, total: this.plan?.candidates.length });
  }

  private finish(early?: "stop" | "edit" | "time" | "failed") {
    const { plan, outcomes } = this;
    if (plan && outcomes.length)
      this.show({
        status: "done",
        plan,
        outcomes,
        // The last outcome can arrive just before a Stop: then nothing was left out.
        ...(early && outcomes.length < plan.candidates.length ? { early } : {}),
      });
    else if (early === "stop" || early === "edit") {
      this.basis = null;
      this.show({ status: "idle", stopped: early });
    } else this.show({ status: "none", why: early === "time" ? "tooBig" : "failed" });
  }

  private show(view: OutageView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}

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
