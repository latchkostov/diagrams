import { LIMITS, simulationVolume } from "../interop/native";
import { t } from "../i18n";
import type { DiagramFile, Simulation, TimelineStep } from "../model/types";
import { autoScale } from "../sim/scale";
import { DEFAULT_SEED, DEFAULT_STORM_TYPE, suggestedMessageType } from "../live/storm";
import { uniqueSimId } from "../live/simIds";
import type { Fit } from "./stages";

// The simulation a file becomes: traffic stages, two notes, and a description that says how the day was shortened.

/** Every time in a simulation ends here (src/interop/native.ts). */
export const MAX_PLAY_SEC = LIMITS.maxSimulationMs / 1000;
/** How long a longer file takes to play unless someone chooses otherwise. */
const USUAL_PLAY_SEC = 120;
const LENGTHS = [60, 120, 300, 600];

/** How to play a file: all of it, or its busiest part, in so many seconds. */
export interface Play {
  part: "all" | "busiest";
  sec: number;
}

/**
 * The ways to play a file of this length. One that fits plays at its real length first; a longer one is shortened, and
 * its busiest ten minutes can be played at their real length.
 */
export function plays(lengthSec: number): { choices: Play[]; usual: Play } {
  const fits = lengthSec <= MAX_PLAY_SEC;
  const shorter = LENGTHS.filter((sec) => sec < lengthSec).map((sec): Play => ({ part: "all", sec }));
  const real: Play = fits ? { part: "all", sec: lengthSec } : { part: "busiest", sec: MAX_PLAY_SEC };
  const choices = fits ? [real, ...shorter] : [...shorter, real];
  return { choices, usual: fits ? real : shorter.find((p) => p.sec === USUAL_PLAY_SEC)! };
}

/** More dots than this in one simulation leave little of the diagram's budget for the others. */
const MANY_DOTS = 50_000;

/** One dot stands for several requests only when the traffic wouldn't fit the file format's dots otherwise. */
export function withScale(sim: Simulation, diagram: DiagramFile): Simulation {
  const messages = simulationVolume({ ...sim, scale: 1 });
  // The dots are for the whole diagram: what its other simulations leave.
  const others = (diagram.simulations ?? []).filter((other) => other.id !== sim.id);
  const room = LIMITS.maxTrafficVolume - others.reduce((sum, other) => sum + simulationVolume(other), 0);
  // Nothing left: no scale helps, and saving says so.
  if (room < 1 || messages / (sim.scale ?? 1) <= Math.min(MANY_DOTS, room)) return sim;
  let scale = Math.max(1, sim.scale ?? 1);
  try {
    scale = Math.max(scale, autoScale(sim, diagram));
  } catch {
    // Cache rules need more code to pick their scale. The dots' budget alone decides then.
  }
  // Round numbers, as Live picks them itself: 1, 2, 5, 10, 20, 50…
  let power = 1;
  const most = Math.min(MANY_DOTS * 2, room);
  if (messages / scale > most) {
    const needed = messages / most;
    while (power * 10 < needed) power *= 10;
    scale = power * [1, 2, 5, 10].find((n) => n * power >= needed)!;
  }
  return { ...sim, scale };
}

const playMsOf = (fit: Fit) => fit.shape.stages.reduce((sum, s) => sum + s.durationMs, 0);

export function trafficSimulation(
  diagram: DiagramFile,
  nodeId: string,
  fit: Fit,
  words: { description: string; start: string; peak: string },
): Simulation {
  // A label can have several lines; a title has one.
  const where = (diagram.nodes.find((n) => n.id === nodeId)?.label || nodeId).replace(/\s+/g, " ").trim();
  const type = suggestedMessageType(diagram, nodeId);
  const playMs = playMsOf(fit);
  // A second file on the same node gets a number.
  const taken = new Set((diagram.simulations ?? []).map((s) => s.title));
  let title = t("trafficImport.simulationTitle", { name: where });
  for (let number = 2; taken.has(title); number++)
    title = t("trafficImport.simulationTitleAgain", { name: where, number });
  const peakMs = Math.round((playMs * fit.peakShare) / 10) * 10;
  const timeline: TimelineStep[] = [{ atMs: 0, action: { do: "note", text: words.start } }];
  // The first note is up for a few seconds: a peak in that time would push it off unread.
  if (peakMs > 6000) timeline.push({ atMs: peakMs, action: { do: "note", text: words.peak, focus: [nodeId] } });
  return withScale(
    {
      id: uniqueSimId(
        `traffic-${where}`,
        (diagram.simulations ?? []).map((s) => s.id),
      ),
      title,
      description: words.description,
      seed: DEFAULT_SEED,
      traffic: [
        {
          id: "csv",
          node: nodeId,
          // Nothing in the diagram names one: the node's own default, not a storm's made-up type.
          ...(type === DEFAULT_STORM_TYPE ? {} : { messageType: type }),
          label: t("trafficImport.trafficLabel"),
          shape: fit.shape,
        },
      ],
      timeline,
      expectations: [],
    },
    diagram,
  );
}

/** The same stages in place of one traffic entry's shape. A simulation that would stop before their end is made longer. */
export function withShape(sim: Simulation, index: number, fit: Fit, diagram: DiagramFile): Simulation {
  const next = { ...sim, traffic: sim.traffic.map((p, i) => (i === index ? { ...p, shape: fit.shape } : p)) };
  const playMs = Math.min(LIMITS.maxSimulationMs, playMsOf(fit));
  if (sim.durationMs !== undefined && sim.durationMs < playMs) next.durationMs = playMs;
  return withScale(next, diagram);
}
