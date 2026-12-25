import type { Evidence } from "../checks/evidence";
import type { OutageView } from "../checks/outageRuns";
import type { CheckResult } from "../checks/types";
import type { Result, Workload } from "../live/trafficCheckWords";
import type { OptionalSection, ReportPicture } from "./document";

// The work behind the report, one piece at a time: the checks, the saved simulations and the outages each in the
// worker their panel uses, in turn, so that one never uses up another's time limit. The picture and the traffic check
// run here in slices. A section that's unticked stops its piece, closing the dialog stops them all, and what's done is
// kept, so ticking a section again costs nothing.

export type JobId = "picture" | "checks" | "headroom" | "simulations" | "outages";

export type Job<T> =
  | { status: "idle" }
  | { status: "running"; done?: number; total?: number }
  | { status: "done"; value: T }
  /** why: something the person can act on, already in words; undefined when all there is to say is that it failed. */
  | { status: "failed"; why?: string };

export type FinishedOutages = Exclude<OutageView, { status: "idle" | "running" }>;

export interface Jobs {
  picture: Job<ReportPicture>;
  checks: Job<CheckResult>;
  headroom: Job<Result>;
  simulations: Job<Evidence>;
  outages: Job<FinishedOutages>;
}

export type Progress = (done: number, total?: number) => void;

/** The traffic that capacity and outages assume. */
export interface Assumed {
  /** A saved simulation's id, or null for the diagram's own rates. */
  traffic: string | null;
  workload: Workload;
}

/** How each piece is worked out. Each resolves with its result, or rejects; `signal` stops it at once. */
export type Workers = {
  [K in JobId]: (
    signal: AbortSignal,
    progress: Progress,
    assumed: Assumed,
  ) => Promise<Jobs[K] extends Job<infer T> ? T : never>;
};

/** What a rejection may carry to be shown as it is. */
export class ReportFailure extends Error {}

/** Which pieces a section needs. The rest of the report is worked out as it's written. */
const NEEDS: Partial<Record<OptionalSection, JobId>> = {
  picture: "picture",
  checks: "checks",
  capacity: "headroom",
  simulations: "simulations",
  outages: "outages",
};
export const jobOf = (section: OptionalSection): JobId | undefined => NEEDS[section];

/** Quick ones first, so there's soon something to read. */
const ORDER: JobId[] = ["picture", "checks", "headroom", "simulations", "outages"];
/** Pieces that depend on which traffic is assumed. */
const BY_TRAFFIC: ReadonlySet<JobId> = new Set(["headroom", "outages"]);

const idle = (): Jobs => ({
  picture: { status: "idle" },
  checks: { status: "idle" },
  headroom: { status: "idle" },
  simulations: { status: "idle" },
  outages: { status: "idle" },
});

export class ReportWork {
  private jobs = idle();
  private wanted: ReadonlySet<JobId> = new Set();
  private assumed: Assumed | undefined;
  private running: { id: JobId; cancel: AbortController } | undefined;
  /** Results for the traffic chosen before, so going back to it is instant. */
  private readonly kept = new Map<string, Job<never>>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly workers: Workers) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly get = (): Jobs => this.jobs;

  /** What the report shows now. Starts what's missing, and stops what isn't wanted any more. */
  want(sections: Iterable<OptionalSection>, assumed: Assumed) {
    this.wanted = new Set([...sections].flatMap((s) => NEEDS[s] ?? []));
    const before = this.assumed;
    this.assumed = assumed;
    if (before && before.traffic !== assumed.traffic) {
      if (this.running && BY_TRAFFIC.has(this.running.id)) this.halt();
      const next = { ...this.jobs };
      for (const id of BY_TRAFFIC) {
        const job = this.jobs[id];
        if (job.status === "done") this.kept.set(keyOf(id, before.traffic), job as Job<never>);
        next[id] = this.kept.get(keyOf(id, assumed.traffic)) ?? { status: "idle" };
      }
      this.jobs = next;
      this.publish();
    }
    if (this.running && !this.wanted.has(this.running.id)) this.halt();
    this.advance();
  }

  /** Tries a piece that failed again. */
  retry(id: JobId) {
    if (this.jobs[id].status !== "failed") return;
    this.set(id, { status: "idle" });
    this.advance();
  }

  stop() {
    this.wanted = new Set();
    this.halt();
  }

  private halt() {
    if (!this.running) return;
    const { id, cancel } = this.running;
    this.running = undefined;
    cancel.abort();
    this.set(id, { status: "idle" });
  }

  private advance() {
    if (this.running) return;
    const id = ORDER.find((x) => this.wanted.has(x) && this.jobs[x].status === "idle");
    if (id) void this.run(id);
  }

  private async run(id: JobId) {
    const mine = { id, cancel: new AbortController() };
    this.running = mine;
    this.set(id, { status: "running" });
    // A stopped piece may still tell its progress or fail: nobody listens to it any more.
    const current = () => this.running === mine;
    let job: Job<unknown>;
    try {
      const value = await this.workers[id](
        mine.cancel.signal,
        (done, total) => current() && this.set(id, { status: "running", done, total }),
        this.assumed!,
      );
      job = { status: "done", value };
    } catch (err) {
      job = { status: "failed", ...(err instanceof ReportFailure ? { why: err.message } : {}) };
    }
    if (!current()) return;
    this.running = undefined;
    this.set(id, job);
    this.advance();
  }

  private set(id: JobId, job: Job<unknown>) {
    this.jobs = { ...this.jobs, [id]: job };
    this.publish();
  }
  private publish() {
    for (const listener of this.listeners) listener();
  }
}

const keyOf = (id: JobId, traffic: string | null) => `${id}:${traffic === null ? "own" : `sim:${traffic}`}`;
