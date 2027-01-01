import type { DiagramFile, Simulation } from "../model/types";
import { steady } from "./catalog/parts";
import type { Incident, Trouble } from "./types";

// What an incident plays, and what an answer to it is worth. The judge of the other challenges plays a diagram to find
// out (./judge.ts); here there is one thing to find, so this only compares.

/** The system runs well until then, out of sight. */
export const FAULT_AT = 10_000;
/** What a person first sees: what the fault did at its start has left every ten-second count. */
export const OPENS_AT = 32_000;
/** And when it's shown again with the fault on it. */
export const REPLAY_AT = FAULT_AT - 5_000;
/** The longest run there is (docs/SIMULATION.md). Nobody has to be quick: after it, the same begins again (./OnCallApp.tsx). */
export const LASTS = 10 * 60_000;

export const incidentRun = (incident: Incident): Simulation => ({
  id: "on-call",
  title: incident.title(),
  seed: 1,
  durationMs: LASTS,
  traffic: Object.entries(incident.traffic).flatMap(([node, rate]) =>
    steady(node, rate, LASTS).map((profile) => ({ ...profile, id: node })),
  ),
  timeline: [{ atMs: FAULT_AT, action: { do: "fault", fault: incident.fault } }],
});

/** Everything that can be the cause, by its name: what a person chooses from. */
export function suspects({ nodes, edges }: DiagramFile) {
  const name = (id: string) => nodes.find((n) => n.id === id)?.label ?? id;
  return {
    components: nodes.map(({ id }) => ({ id, name: name(id) })),
    connections: edges.map(({ id, from, to }) => ({ id, name: `${name(from)} → ${name(to)}` })),
  };
}
export const suspectName = (diagram: DiagramFile, id: string): string | undefined => {
  const { components, connections } = suspects(diagram);
  return [...components, ...connections].find((s) => s.id === id)?.name;
};

export type Finding =
  | { found: true }
  /** `place`: it is there, and something else is wrong with it. */
  | { found: false; place: boolean; clue: string };

/** Right, or what to look at next. */
export function judgeAnswer(
  { cause, clues, nearly }: Incident,
  diagram: DiagramFile,
  { at, trouble }: { at: string; trouble: Trouble },
): Finding {
  if (at === cause.at)
    return trouble === cause.trouble ? { found: true } : { found: false, place: true, clue: nearly() };
  const own = Object.hasOwn(clues.at, at) ? clues.at[at]() : undefined;
  const line = diagram.edges.some((e) => e.id === at);
  return {
    found: false,
    place: false,
    clue: own ?? (line ? clues.lines() : clues.others(suspectName(diagram, at) ?? at)),
  };
}
