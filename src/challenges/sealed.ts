import { LiveController, type LiveState } from "../live/controller";
import type { DiagramFile } from "../model/types";
import type { NodeSimState, SimSnapshot } from "../sim/types";
import { incidentRun, OPENS_AT, REPLAY_AT } from "./incident";
import { Crossings } from "./readings";
import type { Incident } from "./types";

// The one place that keeps an incident's secret. Live draws and says everything from its controller, so what this one
// leaves out, nothing shows: no mark on the canvas, no line in the event log, no word for a screen reader. What the
// fault does to the traffic stays as the engine played it. docs/research/on-call-practice.md lists what could tell.

const sealedAlready = new WeakSet<SimSnapshot>();

/** Measured, without the part that is counted from the fault on. A copy: the engine may share what it hands out. */
function unmarked<T extends { sinceFault?: unknown }>({ sinceFault: _, ...measured }: T) {
  return measured;
}

function sealNode(node: NodeSimState): NodeSimState {
  const { rollout: _, latency, cacheDetails, ...kept } = node;
  return {
    ...kept,
    ...(latency && { latency: unmarked(latency) }),
    ...(cacheDetails && { cacheDetails: unmarked(cacheDetails) }),
  };
}

/** In place: Live knows a snapshot by its identity (src/live/snapshotContinuity.ts), and the engine hands out a copy. */
function seal(snap: SimSnapshot): SimSnapshot {
  if (sealedAlready.has(snap)) return snap;
  sealedAlready.add(snap);
  delete snap.faults;
  for (const [id, node] of Object.entries(snap.nodes)) snap.nodes[id] = sealNode(node);
  // A state's line is a fault's or a release's ("new version going out"), and a cut connection is named in the loss.
  snap.events = snap.events.filter((e) => e.kind !== "status" && !e.text.endsWith("(link cut)"));
  return snap;
}

export class SealedController extends LiveController {
  constructor(diagram: DiagramFile) {
    super(diagram);
    const tells = this.getState;
    let from: LiveState | undefined;
    let sealed!: LiveState;
    this.getState = () => {
      const state = tells();
      // The run has the fault in its timeline, in its markers and in its report.
      if (state !== from) sealed = { ...state, simulation: null, running: null, run: null };
      from = state;
      return sealed;
    };
  }
  override snapshot(): SimSnapshot {
    return seal(super.snapshot());
  }
}

let runs = 0;
export interface Played {
  /** Another run is another view: its canvases go to a worker, and only once. */
  key: number;
  controller: LiveController;
  crossings: Crossings;
}

/**
 * A running incident, a while after it began. `reveal`: as Live plays any other run, from just before it. `pause`
 * runs after every simulated second, so the page stays responsive while this gets there.
 */
export async function playIncident(
  incident: Incident,
  diagram: DiagramFile,
  { reveal = false, pause }: { reveal?: boolean; pause?(): Promise<void> } = {},
): Promise<Played> {
  const controller = reveal ? new LiveController(diagram) : new SealedController(diagram);
  // A click on a dot is a click on its connection here: there's no card to show a traced message.
  controller.traceMessage = () => false;
  controller.selectSimulation(incidentRun(incident));
  controller.setPlaying(true);
  const crossings = new Crossings();
  // Published every second, as Live does while it runs: the ten-second counts are made of that.
  const stop = crossings.follow(controller);
  const end = reveal ? REPLAY_AT : OPENS_AT;
  for (let at = 0; at < end; at += 1_000) {
    controller.advance(1_000);
    controller.publish();
    await pause?.();
  }
  stop();
  return { key: ++runs, controller, crossings };
}
