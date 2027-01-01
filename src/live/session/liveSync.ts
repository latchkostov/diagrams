import type { DiagramUpdate, LiveController } from "../controller";
import type { DiagramFile, Simulation } from "../../model/types";
import { needsRuntimes } from "../../sim/cache/cacheBridge";
import { whenRuntimes } from "../runtimeWait";

// The one door into this person's run: the document's changes (its diagram, its saved simulations edited or removed)
// and the simulation they choose. The document's are logged as "sync" (../controlLog.ts), so they never end following
// someone's shared run, and they wait while this person follows (the host's ops bring those changes, on their ticks;
// src/live/watchBridge.ts): what waited is reconciled, as the document is then, once following ends. Only what isn't
// run (prices, cost inputs, saved simulations to compare with) doesn't wait: the host's ops leave it out.
//
// What turns scaling or caching on also waits for the code that runs it; the run goes on as it was meanwhile. What
// waits is what the run should become, not a list of steps: the latest document, then the latest choice. One that's
// taken back before it's applied was never made. And one rule for what waits for what: a change waits for those it
// builds on, and only for those. Everything builds on the diagram. A saved simulation's edit, and a save of the Inputs,
// build on the simulation that runs; a choice that leaves it for another doesn't.

/** The editor's diagram into the run: prop edits patch it, a new reader can join it, other structural ones restart it. */
export function syncDiagram(controller: LiveController, diagram: DiagramFile): DiagramUpdate {
  return controller.as("sync", () => controller.updateDiagram(diagram));
}

/**
 * The editor's saved simulations into the run. The selected one edited (undo, the panel's Save, Apply fix) runs
 * with its new definition, Inputs kept; removed from the list, the run goes to free play. One the list never had
 * (an unsaved draft, a draft the followed host was running) stays as it is.
 */
export function syncSimulation(
  controller: LiveController,
  simulations: readonly Simulation[],
  draftId: string | undefined,
  known: ReadonlySet<string>,
): void {
  const cur = controller.getState().simulation;
  if (!cur || cur.id === draftId) return;
  const next = simulations.find((s) => s.id === cur.id);
  if (!next) {
    if (known.has(cur.id)) controller.as("sync", () => controller.selectSimulation(null));
  } else if (JSON.stringify(next) !== JSON.stringify(cur)) controller.as("sync", () => controller.setBase(next));
}

/** A simulation someone chose: which, as it is when the run takes it (null: free play; undefined: it's gone). */
export type Chosen = () => Simulation | null | undefined;

export class LiveSync {
  #controller: LiveController;
  #following = false;
  // What the run hasn't taken yet, in the order it will.
  #diagram?: { read: () => DiagramFile; done: (update: DiagramUpdate) => void };
  #simulations?: readonly Simulation[];
  #save?: () => void;
  #choice?: { sim: Chosen; run: (sim: Simulation | null) => void };
  /** Out of the wait for the runtimes. */
  #withdraw?: () => void;
  #ended = false;
  readonly #known = new Set<string>();
  #draftId: () => string | undefined = () => undefined;

  constructor(controller: LiveController) {
    this.#controller = controller;
    controller.documentWaits = () => {
      if (this.#ended || this.#following || !(this.#diagram ?? this.#simulations)) return false;
      const id = controller.getState().simulation?.id;
      // A simulation the document hasn't got (an unsaved draft) stays as it is.
      return id === undefined || (this.#known.has(id) && id !== this.#draftId());
    };
  }

  /**
   * The diagram changed in the editor (`read` gives it as it is when the run takes it; `done`: it took it, and how). The
   * run takes it after `quietMs` without another, or with whatever comes first. Returns the timer's cleanup.
   */
  diagram(read: () => DiagramFile, done: (update: DiagramUpdate) => void = () => {}, quietMs = 0): () => void {
    this.#diagram = { read, done };
    if (!quietMs) this.#settle();
    const timer = quietMs && setTimeout(this.#settle, quietMs);
    return () => clearTimeout(timer);
  }

  /** The saved simulations changed. */
  simulations(simulations: readonly Simulation[], draftId: () => string | undefined): void {
    for (const s of simulations) this.#known.add(s.id);
    this.#simulations = simulations;
    this.#draftId = draftId;
    this.#settle();
  }

  /** `save` folds the run's inputs into the document: once the run has the document as it is. */
  save(save: () => void): void {
    if (this.#ended) return;
    if (this.#following) return save();
    this.#save = save;
    this.#settle();
  }

  /**
   * This person chose what to run: `run` makes the change, and nothing of the session changes before it's called. A
   * newer choice replaces one that still waits. (While following, the run turns it away itself, as it does a save.)
   */
  choose(sim: Chosen, run: (sim: Simulation | null) => void): void {
    if (this.#ended) return;
    if (this.#following) {
      const chosen = sim();
      if (chosen !== undefined) run(chosen);
      return;
    }
    this.#choice = { sim, run };
    // Asked for anew: a download that failed starts again.
    this.#release();
    this.#settle();
  }

  /** Following starts (the document's changes wait, choices are dropped) or ends (what waited is reconciled). */
  setFollowing(on: boolean): void {
    if (on === this.#following) return;
    this.#following = on;
    if (on) this.#save = this.#choice = undefined;
    this.#settle();
  }

  /**
   * The session is mounted. Returns its end. What waits is kept past that end: React's development double mount ends
   * a session and mounts the same one again.
   */
  mount(): () => void {
    this.#ended = false;
    this.#settle();
    return () => this.dispose();
  }

  /** The session ended: nothing that waits reaches its run. */
  dispose(): void {
    this.#ended = true;
    this.#release();
  }

  #release(): void {
    this.#withdraw?.();
    this.#withdraw = undefined;
  }

  /** The run takes all it can of what it hasn't yet; the rest waits for the runtimes. */
  #settle = (): void => {
    if (this.#ended) return;
    if (this.#following && this.#diagram) this.#controller.updateBeside(this.#diagram.read());
    if (!this.#following && this.#take()) this.#withdraw ??= whenRuntimes(this.#settle);
    else this.#release();
  };

  /** Whether it came to something that needs a runtime first. */
  #take(): boolean {
    const c = this.#controller;
    const edited = this.#diagram;
    if (edited) {
      const diagram = edited.read();
      if (needsRuntimes(diagram, [])) return true;
      this.#diagram = undefined;
      edited.done(syncDiagram(c, diagram));
    }
    const saved = this.#simulations;
    if (saved) {
      const id = c.getState().simulation?.id;
      const draft = this.#draftId();
      const runs = saved.filter((s) => s.id === id && id !== draft);
      // Another choice doesn't wait for the edit; and unless the run refuses it, the edit has nothing left to wait for.
      if (needsRuntimes({ nodes: [] }, runs)) return !!this.#save || !this.#choose() || this.#take();
      this.#simulations = undefined;
      syncSimulation(c, saved, draft, this.#known);
    }
    const save = this.#save;
    this.#save = undefined;
    save?.();
    this.#choose();
    return !!this.#choice;
  }

  /** Runs the choice, unless it needs a runtime first (then it stays). Whether it was made. */
  #choose(): boolean {
    const choice = this.#choice;
    const sim = choice?.sim();
    if (!choice || (sim && needsRuntimes({ nodes: [] }, [sim]))) return false;
    this.#choice = undefined;
    if (sim !== undefined) choice.run(sim);
    return true;
  }
}
