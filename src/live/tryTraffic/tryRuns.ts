import type { DiagramFile, Simulation } from "../../model/types";
import { simulationContent } from "../../sim/simulationContent";
import { TRY_LIMITS, TRY_RUNS, type Next, type Played, type TryPlan } from "./plan";
import type { TryEnd } from "./search";
import type { TryMessage, TryRequest } from "./tryWorker";

// Try it in the simulation, for the panel: the search in flight and the last result, for as long as Live is open
// (closing the panel, or playing a level, keeps it). In memory only, never in the file.

/** What is measured: the panel's simulation with its inputs, on the diagram as it is. */
export interface Workload {
  diagram: DiagramFile;
  simulation: Simulation;
  /** The diagram's own rates (Free play). */
  own: boolean;
}

/** Why a search ended without an answer, or before it was sure of one. */
export type Early = "stop" | "edit" | "time" | "failed";
export type NoAnswer = "traffic" | "time" | "failed" | "unsupported";

interface Found {
  plan: TryPlan;
  played: Played;
}
export type TryView =
  | { status: "idle"; stopped?: "stop" | "edit" }
  | ({ status: "running"; next?: Next } & Partial<Found>)
  | ({ status: "done"; early?: Early } & Found)
  | { status: "none"; why: NoAnswer };

/** How long past its own budget the worker may run before it's terminated (a single step that never ends). */
const GRACE_MS = 5_000;

const createWorker = () =>
  new Worker(new URL("./tryWorker.ts", import.meta.url), { type: "module", name: "try-traffic" });

/** What a run plays of them, so an edit that changes nothing of it doesn't count. */
const basisOf = ({ diagram, simulation: { id: _, title: __, ...sim }, own }: Workload) =>
  simulationContent({ ...diagram, simulations: [sim, own] });

export class TryRuns {
  private view: TryView = { status: "idle" };
  /** What the result is about. Playing one of its levels makes that the panel's workload: it's about that too. */
  private about: { basis: string; also: Set<string>; title: string | null } | null = null;
  private stale = false;
  private end: (() => void) | null = null;
  /** What each run played, by level and run: Play opens the one whose numbers are shown. */
  private simulations = new Map<string, Simulation>();

  private readonly listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly get = (): TryView => this.view;
  readonly isStale = () => this.stale;
  /** The saved simulation it was measured with; null for the diagram's own rates. */
  readonly title = () => this.about?.title ?? null;

  constructor(
    private readonly create: () => Worker = createWorker,
    private readonly wallMs: number = TRY_LIMITS.wallMs,
  ) {}

  start(workload: Workload) {
    this.end?.();
    this.about = { basis: basisOf(workload), also: new Set(), title: workload.own ? null : workload.simulation.title };
    this.stale = false;
    this.simulations.clear();
    let worker: Worker | undefined;
    const found: Partial<Found> & Pick<Found, "played"> = { played: new Map() };
    const finish = (early?: Early, why?: NoAnswer) => {
      this.end?.();
      this.end = null;
      const { plan, played } = found;
      if (plan && played.size) this.show({ status: "done", ...found, plan, ...(early && { early }) });
      else if (early === "stop" || early === "edit") this.show({ status: "idle", stopped: early });
      else this.show({ status: "none", why: why ?? (early === "time" ? "time" : "failed") });
    };
    const watchdog = setTimeout(() => finish("time"), this.wallMs + GRACE_MS);
    this.end = () => {
      clearTimeout(watchdog);
      worker?.terminate();
      worker = undefined;
    };
    this.finish = finish;
    this.show({ status: "running" });
    const ends: Record<TryEnd, () => void> = {
      complete: () => finish(),
      time: () => finish("time"),
      traffic: () => finish(undefined, "traffic"),
    };
    try {
      worker = this.create();
      worker.onmessage = ({ data }: MessageEvent<TryMessage>) => {
        if (!worker) return;
        if (data.kind === "end") return ends[data.end]();
        if (data.kind === "error") return finish("failed");
        if (data.kind === "plan") found.plan = data.plan;
        else if (data.kind === "played") {
          const { level, run } = data.next;
          const runs = found.played.get(level) ?? Array.from({ length: TRY_RUNS }, () => undefined);
          found.played = new Map(found.played).set(
            level,
            runs.map((r, i) => (i === run ? data.reading : r)),
          );
          if (data.simulation) this.simulations.set(`${level}/${run}`, data.simulation);
        }
        this.show({ status: "running", ...found, ...(data.kind === "playing" && { next: data.next }) });
      };
      worker.onerror = (e) => {
        e.preventDefault();
        finish("failed", found.plan ? "failed" : "unsupported");
      };
      const request: TryRequest = { ...workload, wallMs: this.wallMs };
      worker.postMessage(request);
    } catch {
      const { end } = this;
      queueMicrotask(() => this.end === end && finish("failed", "unsupported"));
    }
  }
  private finish: (early: Early) => void = () => {};

  /** Stops a search in flight, keeping what it found; true if there was one (Esc stops it before it closes the panel). */
  readonly stop = (why: "stop" | "edit" = "stop"): boolean => {
    if (!this.end) return false;
    this.finish(why);
    return true;
  };

  /** The panel's workload changed, or may have: a search of another one stops, and a result is marked. */
  look(workload: Workload) {
    if (!this.about) return;
    const basis = basisOf(workload);
    const stale = basis !== this.about.basis && !this.about.also.has(basis);
    if (stale === this.stale) return;
    // Why there was no answer may be just what changed: it isn't kept.
    if (stale && this.view.status === "none") {
      this.about = null;
      return this.show({ status: "idle" });
    }
    this.stale = stale;
    if (!stale || !this.stop("edit")) this.show({ ...this.view });
  }

  /** What Play opens: exactly what that run of a level played, under a name of its own. */
  simulationOf({ level, run }: Next, name: Pick<Simulation, "id" | "title">): Simulation | undefined {
    const played = this.simulations.get(`${level}/${run}`);
    return played && { ...played, ...name };
  }
  /** One of its own runs is opened: that makes it the panel's workload, and the answer is about that too. */
  opens(simulation: Simulation, diagram: DiagramFile) {
    this.about?.also.add(basisOf({ diagram, simulation, own: false }));
  }

  private show(view: TryView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}

const kept = new WeakMap<object, TryRuns>();

/** The runs of one Live session, by its controller. */
export function tryRunsOf(controller: object): TryRuns {
  let runs = kept.get(controller);
  if (!runs) kept.set(controller, (runs = new TryRuns()));
  return runs;
}
