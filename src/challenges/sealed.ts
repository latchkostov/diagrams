import { LiveController, type LiveState } from "../live/controller";
import type { DiagramFile, Simulation } from "../model/types";
import type { NodeSimState, SimSnapshot } from "../sim/types";
import { incidentRun, OPENS_AT, REPLAY_AT } from "./incident";
import { Crossings } from "./measures";
import type { Incident } from "./types";

// The one place that keeps an incident's secret. Live draws and says everything from its controller, so what this one
// leaves out, nothing shows: no mark on the canvas, no line in the event log, no word for a screen reader. What the
// fault does to the traffic stays as the engine played it. docs/research/on-call-practice.md lists what could tell.

const sealedAlready = new WeakSet<SimSnapshot>();

/** Measured, without the part that is counted from the fault on. A copy: the engine may share what it hands out. */
function unmarked<T extends { sinceFault?: unknown }>({ sinceFault: _, ...measured }: T) {
  return measured;
}

function sealNode(node: NodeSimState, losses: boolean): NodeSimState {
  const { rollout: _, outageDropped: __, latency, cacheDetails, ...kept } = node;
  return {
    ...kept,
    // Nothing in a system that's practised on is down by itself: what is, was taken down.
    status: "up",
    ...(!losses && { dropped: 0 }),
    ...(latency && { latency: unmarked(latency) }),
    ...(cacheDetails && { cacheDetails: unmarked(cacheDetails) }),
  };
}

/** In place: Live knows a snapshot by its identity (src/live/snapshotContinuity.ts), and the engine hands out a copy. */
function seal(snap: SimSnapshot, losses: boolean): SimSnapshot {
  if (sealedAlready.has(snap)) return snap;
  sealedAlready.add(snap);
  delete snap.faults;
  for (const [id, node] of Object.entries(snap.nodes)) snap.nodes[id] = sealNode(node, losses);
  // A state's line is a fault's or a release's ("new version going out"), and a cut connection is named in the loss.
  snap.events = snap.events.filter(
    (e) => e.kind !== "status" && !e.text.endsWith("(link cut)") && (losses || e.kind !== "drop"),
  );
  return snap;
}

/**
 * The engine counts what a cut connection loses as failures of the component it leads to, which never got it. For one
 * that fails nothing otherwise: then these are all there are.
 */
export function uncounted<T extends SimSnapshot>(snap: T, id: string | undefined): T {
  const node = id === undefined ? undefined : snap.nodes[id];
  if (node) {
    node.failed = 0;
    node.dropped = 0;
  }
  return snap;
}

/** A run with the fault on it, but for what `spared` didn't do itself. */
class SparingController extends LiveController {
  constructor(
    diagram: DiagramFile,
    private readonly spared: string,
  ) {
    super(diagram);
  }
  override snapshot(): SimSnapshot {
    return uncounted(super.snapshot(), this.spared);
  }
}

export class SealedController extends LiveController {
  /**
   * `spared`: see `uncounted`. `losses`: whether the canvas may show what was lost, and where. For a component that is down that's the answer, and
   * for a cut connection it's the wrong one: the far end.
   */
  constructor(
    diagram: DiagramFile,
    private readonly losses = true,
    private readonly spared?: string,
  ) {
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
    return uncounted(seal(super.snapshot(), this.losses ?? true), this.spared);
  }
}

let runs = 0;
export interface Played {
  /** Another run is another view: its canvases go to a worker, and only once. */
  key: number;
  controller: LiveController;
  crossings: Crossings;
}

export interface PlayOptions {
  /** As Live plays any other run, from just before the fault. */
  reveal?: boolean;
  /** Runs after every simulated second, so the page stays responsive while this gets there. */
  pause?(): Promise<void>;
  /** Nobody waits for it any more: it stops there. */
  stopped?(): boolean;
  /** SealedController's. */
  losses?: boolean;
  spared?: string;
}

/** A system with something wrong in it, a while after that began. */
export async function playSealed(
  diagram: DiagramFile,
  simulation: Simulation,
  { reveal = false, pause, stopped, losses, spared }: PlayOptions = {},
): Promise<Played> {
  const controller = !reveal
    ? new SealedController(diagram, losses, spared)
    : spared === undefined
      ? new LiveController(diagram)
      : new SparingController(diagram, spared);
  // A click on a dot is a click on its connection here: there's no card to show a traced message.
  controller.traceMessage = () => false;
  controller.selectSimulation(simulation);
  controller.setPlaying(true);
  const crossings = new Crossings();
  // Published every second, as Live does while it runs: the ten-second counts are made of that.
  const stop = crossings.follow(controller);
  const end = reveal ? REPLAY_AT : OPENS_AT;
  for (let at = 0; at < end && !stopped?.(); at += 1_000) {
    controller.advance(1_000);
    controller.publish();
    await pause?.();
  }
  stop();
  return { key: ++runs, controller, crossings };
}

export const playIncident = (incident: Incident, diagram: DiagramFile, options?: PlayOptions): Promise<Played> =>
  playSealed(diagram, incidentRun(incident), options);
