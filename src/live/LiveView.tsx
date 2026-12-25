import { t, useLocale } from "../i18n";
import { defineLazySurface } from "../lib/lazySurface";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useNodesInitialized, useStore } from "@xyflow/react";
import "../styles/live.css";
import "../styles/capacity.css";
import type { DiagramFile, Simulation } from "../model/types";
import type { EditorApi } from "../editor/types";
import { isEditableTarget } from "../editor/shortcuts";
import { paletteHost, useLiveHost } from "../palette/host";
import { whenIdle } from "../lib/lazyLoad";
import { readLiveParams, writeLiveParams, type LiveParams } from "./urlParams";
import { capacityOverlay, useCapacityOverlay } from "./capacityOverlay";
import { isRecordingActive } from "./record/framing";
import type { LiveInputs } from "./capacityModel";
import type { LiveController } from "./controller";

// Live view's always-mounted part: the Live toggle, its keys (L, C) and the URL. The session itself (the
// simulation, renderers, panels, slow motion, recording) and the edit-mode capacity heat map are their own
// chunk (./LiveSession), so the canvas's first view doesn't download them.

const LiveSession = defineLazySurface({
  id: "live.session",
  load: () => import("./LiveSession").then((m) => m.liveWhenReady()),
  placeholder: {},
  focus: {},
  export: "await",
  retryToast: true,
});
const EditCapacity = defineLazySurface({
  id: "live.edit-capacity",
  load: () => import("./session/EditCapacity").then((m) => m.editCapacityWhenReady()),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});

/** A running live session, for a page that drives it from outside (the host-supplied embed). */
export interface LiveSessionHandle {
  controller: LiveController;
  /** The live bar's own simulation switch: a saved simulation's id, or null for free play. It plays. */
  selectSimulation(id: string | null): void;
  /** Make room for the canvas inspector without changing playback. */
  closePanel(): void;
}

/** Live view, driven from outside: how to go live, and the running session (null until it's up). */
export interface LiveHandle {
  goLive(): void;
  /** Live view is on: its session is running, or still starting (`session` null until it's up). */
  live: boolean;
  session: LiveSessionHandle | null;
}

export interface LiveViewProps {
  announce?: (text: string) => void;
  caption?: HTMLElement | null;
  transport?: HTMLElement | null;
  /** The canvas editor. Absent in the Lab: no authoring, no saving, no context-menu actions. */
  editor?: EditorApi;
  presenting: boolean;
  /** The diagram's saved simulations (from the canvas meta), so edits re-render the picker. */
  simulations?: Simulation[];
  /** Lab: the diagram to simulate when there's no editor. */
  diagram?: DiagramFile;
  /** Revisions can change without changing the graph's nodes or edges. */
  planning?: DiagramFile["planning"];
  /** Prices change without touching the graph too, and Monthly use shows them at once. */
  prices?: DiagramFile["prices"];
  /** Start options. Default: read from the URL (`live`, `sim`, `speed`, `paused`, `traffic`). */
  initial?: Partial<LiveParams> & {
    traffic?: boolean;
    seekMs?: number;
    /** Open a side panel at start (Lab presets). */
    panel?: "capacity";
    /** Force the capacity heat map on or off for this view (Lab presets), ignoring the preference. */
    capacity?: boolean;
    /** Start with these Inputs & capacity values. */
    inputs?: Partial<LiveInputs>;
    /** Start a message trace (Lab presets): the next message, or the next one to dead-letter. */
    trace?: "next" | "deadletter";
  };
  /** Lab stages are always live and hide the toggle. */
  alwaysOn?: boolean;
  /**
   * The diagram stays on this device (Private or local-only): its simulation's id stays out of the address bar.
   * Ids can be made from its words (a storm's is named after its node), and the address bar is kept in history.
   */
  privateDiagram?: boolean;
  /** The canvas's document (Your diagrams' identity): Watch together shares a room's Live only on its own. */
  documentId?: string;
  /**
   * Read-only embeds expose live playback only when explicitly requested in the URL; the exported HTML viewer
   * passes `initial` instead (its file has no URL of its own to read).
   */
  readOnly?: boolean;
  /** Tells the canvas when live mode turns on or off (it folds the side panels away). */
  onLiveChange?: (live: boolean) => void;
  /** Persist an explicit simulation save before reporting success to the user. */
  onSaveDiagram?: (diagram: DiagramFile) => void;
  /** Temporarily fold the inspector while authoring without changing its saved preference. */
  onPanelChange?: (open: boolean) => void;
  /** Told how to drive live view from outside, again whenever that changes (the host-supplied embed). */
  onHandle?: (handle: LiveHandle) => void;
}

export function LiveView(props: LiveViewProps) {
  useLocale();
  const enabled = !props.readOnly || !!props.initial || new URLSearchParams(window.location.search).get("live") === "1";
  const [params] = useState(() => ({
    ...(props.alwaysOn || (props.readOnly && props.initial)
      ? { live: !!props.alwaysOn, sim: null, speed: null, paused: false }
      : readLiveParams()),
    ...props.initial,
  }));
  const [live, setLive] = useState(enabled && (params.live || !!props.alwaysOn));
  const [firstSession, setFirstSession] = useState(true);
  const toggle = useCallback(() => {
    paletteHost.cancelRun();
    setLive((l) => !l);
  }, []);
  const goLive = useCallback(() => setLive(true), []);
  // Session publication rerenders this host. Keep its keyboard subscription intact:
  // replacing a listener during an earlier capture handler loses that same keypress.
  const exit = useCallback(() => {
    paletteHost.cancelRun();
    setLive(false);
  }, []);
  // "Toggle live" and "Run simulation" in the command palette.
  useLiveHost(toggle, goLive, enabled && !props.alwaysOn && !!props.editor, LiveSession.preload);
  // React Flow fills its store in an effect; start the session once nodes are there and measured.
  const mounted = useStore((s) => s.domNode !== null);
  const initialized = useNodesInitialized();
  const empty = useStore((s) => s.nodes.length === 0);
  // Latched: adding a node briefly un-initializes React Flow, which mustn't end the session.
  const [ready, setReady] = useState(false);
  if (!ready && mounted && (initialized || empty)) setReady(true);
  if (!live && firstSession) setFirstSession(false);
  // Track readiness for every session; onHandle only observes it for a page that drives live view.
  const [session, setSession] = useState<LiveSessionHandle | null>(null);
  const onHandle = props.onHandle;
  useEffect(() => onHandle?.({ goLive, live, session: live ? session : null }), [onHandle, goLive, live, session]);

  // "L" toggles live mode anywhere on the canvas.
  useEffect(() => {
    if (props.alwaysOn || !enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "l" || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return;
      // A recording in progress keeps live view (Esc or Stop ends the recording first).
      if (isRecordingActive()) return;
      // Buttons (including the live bar's) don't take text, so L still works when they have focus.
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, props.alwaysOn, enabled]);

  // "C" shows or hides the capacity heat map (edit and live).
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "c" || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      capacityOverlay.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);

  // The session's code: as soon as live view is asked for, else once the canvas is idle, so the toggle (or L)
  // starts it at once.
  const preload = useEffectEvent(() => {
    LiveSession.preload();
    // And what runs may also need, so nothing waits for it.
    void import("./LiveSession").then((m) => m.preloadRuns(props)).catch(() => {});
  });
  useEffect(() => {
    if (!enabled) return;
    if (live) LiveSession.preload();
    return whenIdle(() => preload());
  }, [enabled, live]);

  // "Show capacity" on the canvas right-click lives under Show ▸ (builtinActions), with Grid and Minimap.
  const overlayOn = useCapacityOverlay();

  const onLiveChange = props.onLiveChange;
  useEffect(() => onLiveChange?.(live), [live, onLiveChange]);

  useEffect(() => {
    if (!live) {
      if (props.editor) writeLiveParams(false, null);
    }
  }, [live, props.editor]);

  return (
    <>
      {enabled && !props.alwaysOn && (!props.editor || props.presenting) && (
        <button
          className={`lv-toggle${live ? " is-on" : ""}${props.presenting ? " is-presenting" : ""}`}
          onClick={toggle}
          onPointerEnter={LiveSession.preload}
          onFocus={LiveSession.preload}
          aria-pressed={live}
          aria-busy={live && session === null}
          aria-keyshortcuts="L"
          title={
            live
              ? t("live.toggleBack")
              : props.simulations?.length
                ? t("live.toggleReplay", { count: props.simulations.length })
                : t("live.toggleWatch")
          }
          data-testid="live-toggle"
          data-canvas-overlay
        >
          <span className="lv-toggle-dot" aria-hidden />
          {t("live.toggle")}
          {/* The key is aria-keyshortcuts: the toggle's name is "Live" (pressed while live), not "Live L". */}
          <kbd aria-hidden>L</kbd>
        </button>
      )}
      {!live && ready && overlayOn && props.editor && (
        <EditCapacity editor={props.editor} presenting={props.presenting} planning={props.planning} />
      )}
      {live && ready && (
        <LiveSession
          {...props}
          params={
            firstSession
              ? params
              : {
                  ...params,
                  live: true,
                  sim: null,
                  speed: null,
                  paused: false,
                }
          }
          onExit={exit}
          onSession={setSession}
        />
      )}
    </>
  );
}
