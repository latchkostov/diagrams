import type { LiveUi } from "../live/context";
import type { Simulation } from "../model/types";

/** What a setting's editor needs of the running Live session. */
export interface RunOwnerLive {
  controller: Pick<LiveUi["controller"], "getState" | "editBase" | "documentWaits">;
  slowmo: Pick<LiveUi["slowmo"], "active">;
}

// The running simulation and its saved definition change rarely; everything else of the run changes every frame.
let compared: { a: Simulation; b: Simulation; same: boolean } | undefined;
const same = (a: Simulation, b: Simulation) => {
  if (compared?.a !== a || compared.b !== b) compared = { a, b, same: JSON.stringify(a) === JSON.stringify(b) };
  return compared.same;
};

/**
 * Who owns the settings that play: the saved simulation that runs (`saved`), or the diagram. An unsaved draft owns its
 * overrides, so nothing is `editable` then. `running` is the simulation to read them from: while the document's changes
 * wait to reach the run, that's the document's own, which the next edit builds on.
 */
export function runOwner(live: RunOwnerLive | null, simulations: readonly Simulation[] | undefined) {
  const state = live?.controller.getState();
  const simulation = state?.simulation;
  const saved = simulations?.find((s) => s.id === simulation?.id);
  const waits = !!live?.controller.documentWaits();
  const behind = !!simulation && !(saved && same(simulation, saved));
  return {
    state,
    saved,
    waits,
    editable: !live?.slowmo.active && (!behind || waits),
    running: behind && waits ? saved : (state?.running ?? undefined),
  };
}
