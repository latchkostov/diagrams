import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { DiagramFile, Simulation } from "../model/types";
import type { LiveController, LiveState } from "./controller";
import type { SlowSession } from "./slowmo/session";
import type { MenuItem } from "../editor/actions";
import type { CapacityFix } from "./capacityModel";

/** What the live view's components share: the controller plus the session's UI commands. */
export interface LiveUi {
  openSequence?(): void;
  openNodeDetails?(id: string): void;
  applyCapacityFix?(fix: CapacityFix): void;
  /** A fix is on offer: downloads what applies it. */
  prepareFix?(): void;
  addReader?(id: string): void;
  controller: LiveController;
  presenting: boolean;
  /** False in the Lab (no editor: no authoring, no saving). */
  canEdit: boolean;
  diagram(): DiagramFile;
  simulations: readonly Simulation[];
  /** The unsaved simulation being authored (a storm, "New simulation"), if any. */
  draft: Simulation | null;
  selectSimulation(id: string | null): void;
  /**
   * The Simulations panel's own Save and Run, unchanged, for a caller outside the panel (a tutorial's repair):
   * Save writes the document and ends a draft of that id; Run plays a working copy, keeping it a draft unless it
   * equals the saved one. Absent without an editor (the Lab, a viewer).
   */
  saveSimulation?(sim: Simulation): boolean | undefined;
  runDraft?(sim: Simulation): void;
  /**
   * Edits the Simulations panel's working copy of this run, open or set aside, keeping its pending edits: so a change
   * made outside the panel (a tutorial's repair) is in what its Run and Save submit next. Nothing when it shows another.
   */
  editPanelCopy?(id: string, edit: (sim: Simulation) => Simulation): void;
  openPanel(sim?: Simulation): void;
  closePanel(): void;
  panelOpen: boolean;
  /** The Inputs & capacity panel. */
  capacityOpen: boolean;
  openCapacity(open?: boolean): void;
  events: { open: boolean; nodeId: string | null };
  showEvents(nodeId: string | null, open?: boolean): void;
  notice: ReactNode;
  /** Leave live mode; null where live is always on (Lab stages). */
  exit: (() => void) | null;
  /** "Record video…": the setup dialog, then the share prompt, countdown and recording. */
  openRecord(): void;
  /** "Trace a message ▸" (live ⋯ menu): the next message anywhere, the slowest so far, or a dead letter. */
  startTrace(which: TraceChoice): void;
  /** Slow motion (one message's journey, paced): its session drives the bar while it plays. */
  slowmo: SlowSession;
  /** Registry rows for controls duplicated in the live overflow menu; absent in Lab stages. */
  action(id: string): MenuItem | undefined;
}

/** "slowmo": the next message, in slow motion. */
export type TraceChoice = "slowmo" | "next" | "slowest" | "deadletter";

export const LiveContext = createContext<LiveUi | null>(null);

export function useLive(): LiveUi {
  const ui = useContext(LiveContext);
  if (!ui) throw new Error("useLive outside the live view");
  return ui;
}

/** The controller's published state (re-renders at the UI clock, ~8 Hz while playing). */
export function useLiveState(controller: LiveController): LiveState {
  return useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
}
