import type { DiagramUpdate, LiveController } from "../controller";
import { loadFailed, loadRecovered } from "../../lib/lazyLoad";
import type { DiagramFile, Simulation } from "../../model/types";
import { scalingDownload } from "../../sim/scalingBridge";

// The live run kept in step with the editor's document: its diagram edits, and its saved simulations edited or
// removed. Both are the document's doing, not this person's: they're logged as "sync" (../controlLog.ts), so they
// never end following someone's shared run. And both wait while this person follows (the host's ops bring those
// changes, on their ticks; src/live/watchBridge.ts): what waited is reconciled, as the document is then, once
// following ends. They also wait for the scaling policies when it's them that turn scaling on: the run goes on as it
// was until those are here, and takes the change then.

/** The editor's diagram into the run: prop edits patch it, structural ones restart it. */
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

/** The one boundary between the editor's document and the run: following-aware. */
export class LiveSync {
  #controller: LiveController;
  #reloaded: () => void;

  #following = false;
  #diagramWaits?: () => DiagramFile;
  #simulationsWait?: { simulations: readonly Simulation[]; draftId: () => string | undefined };
  readonly #known = new Set<string>();

  constructor(
    controller: LiveController,
    /** A structural edit restarted the run. */
    reloaded: () => void = () => {},
  ) {
    this.#controller = controller;
    this.#reloaded = reloaded;
  }

  /** The diagram changed in the editor (`read` gives it as it is when the run takes it). */
  diagram(read: () => DiagramFile): void {
    if (this.#following) {
      this.#diagramWaits = read;
      return;
    }
    const diagram = read();
    this.#diagramWaits = this.#loads(diagram) ? read : undefined;
    if (!this.#diagramWaits && syncDiagram(this.#controller, diagram) === "reloaded") this.#reloaded();
  }

  /** The saved simulations changed. */
  simulations(simulations: readonly Simulation[], draftId: () => string | undefined): void {
    for (const s of simulations) this.#known.add(s.id);
    this.#simulationsWait =
      this.#following || this.#loads({ nodes: [] }, simulations) ? { simulations, draftId } : undefined;
    if (this.#simulationsWait) return;
    syncSimulation(this.#controller, simulations, draftId(), this.#known);
  }

  /** Following starts (the document's changes wait) or ends (what waited is reconciled). */
  setFollowing(on: boolean): void {
    if (on === this.#following) return;
    this.#following = on;
    if (!on) this.#catchUp();
  }

  /** The session ended: nothing that waits reaches its run. */
  dispose(): void {
    this.#diagramWaits = undefined;
    this.#simulationsWait = undefined;
    loadRecovered(this.#catchUp);
  }

  /** The change needs the scaling policies, which aren't here: their download brings it in, or a toast offers Retry. */
  #loads(diagram: Pick<DiagramFile, "nodes">, simulations: readonly Simulation[] = []): boolean {
    const download = scalingDownload(diagram, simulations);
    if (!download) return false;
    loadRecovered(this.#catchUp);
    download.then(this.#catchUp, () => {
      if (this.#diagramWaits || this.#simulationsWait) loadFailed(this.#catchUp);
    });
    return true;
  }

  /** Takes what waited, unless it still has to. */
  #catchUp = (): void => {
    if (this.#following) return;
    const diagram = this.#diagramWaits;
    const sims = this.#simulationsWait;
    this.#diagramWaits = undefined;
    this.#simulationsWait = undefined;
    if (diagram) this.diagram(diagram);
    if (sims) this.simulations(sims.simulations, sims.draftId);
  };
}
