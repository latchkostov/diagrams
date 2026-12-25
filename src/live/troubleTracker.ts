import { currentHealth } from "./healthWindow";
import type { LiveController } from "./controller";
import { TroubleWatcher, pickTrouble, type Trouble, type TroubleMemory } from "./observedTrouble";
import { simulationEdges } from "../sim/topology";
import { state as language } from "../i18n";
import { revisionAtLeast } from "../model/revisions";
import type { ThreadFixRequest } from "./threadFixPlan";
import type { TroubleAction } from "./observedTrouble";
import type { LiveState } from "./controller";

// The checks' code is a download of its own (the canvas loads it with its first check).
const checks = () => import("../canvas/checks/runner");

/** Confirms a thread-exhaustion fix with a same-seed replay (off the UI thread); undefined: none confirmed. */
export type VerifyThreadFix = (request: ThreadFixRequest) => Promise<TroubleAction | undefined>;

/**
 * The run's trouble for the callout (src/live/observedTrouble.ts), read on every controller publication: a status
 * change shows at once, paused or not, and the watcher samples the trends about once a simulated second. Each
 * cause shows once per run (the engine's generation and the simulation), until dismissed or over. Reading never
 * counts as showing: only a callout on screen marks its cause shown (`shown`).
 *
 * A thread-exhaustion callout offers the fix a same-seed replay of the run confirms (src/live/threadFixPlan.ts), and
 * Events until one does. Verification is single-flight: at most one request is outstanding, results count only for
 * the run and controller revision they were asked for, and when one finishes the next request is for the trouble
 * and revision current then, so intermediate revisions never reach the worker. Nothing is requested while nobody
 * subscribes, while a rebuild catches up, or for a refused run.
 */
export class TroubleTracker {
  private watcher = new TroubleWatcher();
  private run = "";
  private memory: TroubleMemory = { shown: new Set(), ended: new Set(), dismissed: new Set() };
  private troubles: readonly Trouble[] = [];
  private picked: Trouble | undefined;
  private listeners = new Set<() => void>();
  private unsubscribe?: () => void;
  private revision = -1;
  /** This run and revision's verified fixes, by trouble and the action it would offer (undefined: none confirmed). */
  private fixes = new Map<string, TroubleAction | undefined>();
  private inFlight: { run: string; revision: number; key: string } | undefined;

  constructor(
    private readonly controller: LiveController,
    private readonly verify: VerifyThreadFix = (request) =>
      checks().then(
        (m) => m.threadFixOffThread(request),
        () => undefined,
      ),
    /** Readies the verifier before its first request, so a confirmed fix replaces Events sooner. */
    private readonly warm: () => void = () =>
      void checks().then(
        (m) => m.warmChecksWorker(),
        () => {},
      ),
  ) {
    this.observe();
  }

  /** The trouble to show now; the same object while nothing changed (useSyncExternalStore's snapshot). */
  current = (): Trouble | undefined => this.picked;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.unsubscribe) {
      // Thread-exhaustion callouts (requests that wait) verify their fix in the checks worker: start it now, not when
      // the first callout asks, so its download and start-up are not between the callout and its confirmed fix.
      if (revisionAtLeast(this.controller.currentDiagram.planning?.revision, "p3-w1")) this.warm();
      const stop = this.controller.subscribe(this.observe);
      language.f.add(this.observe);
      this.unsubscribe = () => {
        stop();
        language.f.delete(this.observe);
      };
    }
    // Catch any controller publication between construction/render and subscription.
    this.observe();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
      }
    };
  };

  private observe = (): void => {
    const st = this.controller.getState();
    const run = `${st.generation}:${st.simulation?.id ?? ""}`;
    if (run !== this.run) {
      this.run = run;
      this.memory = { shown: new Set(), ended: new Set(), dismissed: new Set() };
      this.watcher.reset();
      this.fixes.clear();
    }
    // A scalar: publications never serialize or scan the run's history.
    const revision = this.controller.verificationRevision;
    if (revision !== this.revision) {
      this.revision = revision;
      this.fixes.clear();
    }
    const expected = this.controller.expectedTimeoutLosses();
    const snapshot = {
      ...st.snapshot,
      edges: Object.fromEntries(
        Object.entries(st.snapshot.edges).map(([id, edge]) => [
          id,
          { ...edge, recentTimedOut: currentHealth(edge.calls).unansweredTimeouts },
        ]),
      ),
      expectedTimeouts: new Set(
        Object.entries(st.running?.setup?.edges ?? {})
          .filter(([, setup]) => !!setup.caller?.deadlineMs)
          .map(([id]) => id),
      ),
      nodes: Object.fromEntries(
        Object.entries(st.snapshot.nodes).map(([id, n]) => [
          id,
          { ...n, dropped: Math.max(0, n.dropped - (expected[id] ?? 0)) },
        ]),
      ),
    };
    const relevant = this.watcher.observe(
      snapshot,
      simulationEdges(this.controller.currentDiagram, st.running ?? undefined),
    );
    const now = relevant
      .filter((trouble) => {
        const recent = currentHealth(st.snapshot.nodes[trouble.node]);
        return trouble.kind === "dropping" ? recent.dropped > 0 : trouble.kind === "lag" ? recent.growing : true;
      })
      .map((trouble) => {
        if (trouble.kind !== "threads-exhausted" && trouble.kind !== "retry-storm" && trouble.kind !== "cache-stampede")
          return trouble;
        // A later expiry supplies new baseline evidence if an earlier herd began before replies were measurable.
        const expiry =
          trouble.kind === "cache-stampede" ? st.snapshot.nodes[trouble.node]?.cacheDetails?.herd?.expiredAt : "";
        const key = `${trouble.key}:${JSON.stringify(trouble.action)}:${expiry ?? ""}`;
        if (!this.fixes.has(key)) this.request(key, trouble, st);
        return { ...trouble, action: this.fixes.get(key) ?? { kind: "events" as const, node: trouble.node } };
      });
    if (now !== this.troubles) {
      this.troubles = now;
      this.picked = pickTrouble(now, this.memory, this.watcher.warm);
    }
    for (const listener of this.listeners) listener();
  };

  private request(key: string, trouble: Trouble, st: LiveState): void {
    if (this.inFlight || !this.unsubscribe || this.controller.busy || st.needsRestart) return;
    const flight = { run: this.run, revision: this.revision, key };
    this.inFlight = flight;
    const done = (fix: TroubleAction | undefined) => {
      this.inFlight = undefined;
      // A stale answer is dropped; a failed request counts as none confirmed for its revision (no retry loop).
      if (this.run === flight.run && this.revision === flight.revision) this.fixes.set(flight.key, fix);
      if (this.unsubscribe) this.observe();
    };
    let result: Promise<TroubleAction | undefined>;
    try {
      result = this.verify({ context: this.controller.verificationContext(), trouble, time: st.snapshot.time });
    } catch {
      result = Promise.resolve(undefined);
    }
    void result.then(done, () => done(undefined));
  }

  shown(key: string): void {
    this.memory.shown.add(key);
  }

  dismiss(key: string): void {
    this.memory.dismissed.add(key);
    this.picked = pickTrouble(this.troubles, this.memory, this.watcher.warm);
    for (const listener of this.listeners) listener();
  }
}
