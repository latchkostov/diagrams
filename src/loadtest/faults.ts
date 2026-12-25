import type { Simulation } from "../model/types";

/** Without what the timeline does to the system: k6 can't do that to the real one. Traffic and notes stay. */
export const withoutFaults = (sim: Simulation): Simulation => ({
  ...sim,
  timeline: sim.timeline?.filter(({ action }) => !["fault", "status", "props"].includes(action.do)),
});
