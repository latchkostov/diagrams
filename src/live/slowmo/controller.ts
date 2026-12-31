// Wires slow motion into the live view: the session (record ahead, then replay), the camera (fit the
// path once, follow only when it can't be read), the keys (Space, ← →) and the painter the
// particle renderer draws over its frozen frame. LiveView calls `frame()` from its animation loop.
// It downloads when slow motion is about to be asked for; ./door.ts stands in for it until then, and owns what both
// need: Esc, the offer to Retry a failed download, and the subscriptions (`key`, `changed`).
// The canvas camera moves the view (src/canvas/camera, panePolicy rows W1–W7): slow motion owns it while it
// runs (owner `slowmo`; a pan by hand gives it up) and supplies the geometry, from camera.ts.

import type { useStoreApi } from "@xyflow/react";
import type { CameraController } from "../../canvas/camera";
import type { SummaryStore } from "../../canvas/summary/live";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import type { SimSnapshot } from "../../sim/types";
import { tracePath } from "../../trace/path";
import type { LiveController } from "../controller";
import { LIVE_BAR_SPACE } from "../layout";
import { TRACE_CARD_FOOTPRINT, TRACE_CARD_TOP } from "../traceCardLayout";
import type { CameraPlan, FlowBox, Insets, View } from "./camera";
import { slowTraceCard } from "./card";
import { waitingOverlay, type PaintedLabel, type SlowOverlay } from "./overlay";
import { slowPainter, slowScript } from "./scriptChunk";
import { SlowMotion, type SlowSource, type SlowState } from "./session";

type Store = ReturnType<typeof useStoreApi<FlowNode, DiagramFlowEdge>>;

export interface SlowMotionOptions {
  controller: LiveController;
  store: Store;
  camera: CameraController;
  presenting: boolean;
  reducedMotion: boolean;
  /** A side panel covers the right of the pane. */
  panelOpen: boolean;
  /** A recording is being captured: the trace card is hidden, so the fit can use its room. */
  capturing: boolean;
}

/** `unavailable`: the script's download failed, and slow motion is off again (the door offers Retry). */
export function createSlowMotionView(opts: SlowMotionOptions, unavailable: (source: SlowSource) => void = () => {}) {
  const { controller, store, camera, presenting, reducedMotion, panelOpen, capturing } = opts;
  let live = { reducedMotion, panelOpen, capturing, presenting };
  let plan: CameraPlan | null = null;
  /** A paused replay whose pane changed holds its view at this time, until play, a seek or a step. */
  let pausedPaneAt: number | null = null;
  let before: View | null = null;
  // The painter downloads with slow motion's script; until then a stand-in draws nothing (no frame exists yet).
  let painterRef: SlowOverlay | null = null;
  const painterNow = (): SlowOverlay => {
    const Painter = slowPainter();
    if (Painter && !(painterRef instanceof Painter)) painterRef = new Painter();
    return (painterRef ??= waitingOverlay());
  };

  /** The pane minus the title and the bar (and a side panel). */
  const insets = (): Insets => {
    const right = live.panelOpen ? 440 : 48;
    return { top: 110, right, bottom: 48 + LIVE_BAR_SPACE, left: 48 };
  };
  /** The trace card's first rows (top right), which the fit keeps clear; none while recording. */
  const overlays = (): FlowBox[] => {
    const l = live;
    if (l.panelOpen || l.capturing) return [];
    const width = l.presenting ? 392 : 352;
    return [{ x: store.getState().width - 16 - width, y: TRACE_CARD_TOP, width, height: TRACE_CARD_FOOTPRINT }];
  };
  /** What stands for things on screen while boundaries are collapsed. */
  const drawn = () => (store.getState() as SummaryStore).ldSummary;
  const boxes = (ids: Iterable<string>): FlowBox[] => {
    const lookup = store.getState().nodeLookup;
    const out: FlowBox[] = [];
    for (const id of drawn()?.at(ids) ?? ids) {
      const n = lookup.get(id);
      if (!n || n.hidden || !n.measured.width) continue;
      const { x, y } = n.internals.positionAbsolute;
      out.push({ x, y, width: n.measured.width ?? 0, height: n.measured.height ?? 0 });
    }
    return out;
  };
  const pane = () => ({ width: store.getState().width, height: store.getState().height });

  const session = new SlowMotion(controller);
  const connecting: (() => (() => void) | undefined)[] = [];
  // The script builder needs the screen: where the path's nodes are and how long its edges are.
  session.configure({
    unavailable,
    build: (trace, waiting, said) => {
      const diagram = controller.currentDiagram;
      const nodes = tracePath(trace).nodes;
      const still = said?.reduced ?? live.reducedMotion;
      // Only its words are said again: the camera keeps the plan it's following.
      if (!said)
        plan = slowScript()!.planCamera(boxes(nodes), boxes([trace.origin]), pane(), insets(), overlays(), still);
      const zoom = plan?.zoom ?? store.getState().transform[2];
      return slowScript()!.screenScript({
        trace,
        diagram,
        reduced: still,
        waiting,
        root: store.getState().domNode,
        zoom,
      });
    },
  });
  // SlowMotion.start owns the replay download. Ordinary Live sessions must not schedule it:
  // a late idle prefetch leaves module-preload links behind across otherwise settled Live cycles.
  connecting.push(() => () => session.dispose());
  // Leaving live mid-replay: React Flow's root stays (the canvas doesn't), so take the marks off it.
  connecting.push(() => () => {
    const root = store.getState().domNode;
    root?.removeAttribute("data-live-slowmo");
    for (const el of root?.querySelectorAll("[data-slowmo-off]") ?? []) el.removeAttribute("data-slowmo-off");
  });

  /** `waited`: it was asked for before this code was here, so live is held already: how live was then. */
  const start = (source: SlowSource, waited?: { playing: boolean; from: View }) => {
    // Rebuild before saving the camera; a surviving asynchronous capture keeps this checkpoint too.
    controller.flush();
    if (session.getState().status === "off" || session.getState().status === "armed") {
      const [x, y, zoom] = store.getState().transform;
      before ??= waited?.from ?? { x, y, zoom };
    }
    // A right-clicked node stays selected otherwise, and Esc would clear that before leaving.
    if (!waited) store.getState().unselectNodesAndEdges();
    session.start(source, waited?.playing);
  };
  session.cameraCommand = (command) => {
    if (command.take) camera.dispatch({ type: "slowmo.take" });
    else if (command.on) camera.dispatch({ type: "slowmo", on: true });
    else {
      const view = command.restore ? before : null;
      if (session.getState().status !== "armed") before = null;
      camera.dispatch({ type: "slowmo", on: false, ...(command.restore ? { restore: view } : {}) });
    }
  };

  // The engine was rebuilt (restart, a structural edit): slow motion's journey no longer applies.
  let generation = controller.getState().generation;
  /** Live published. */
  const changed = () => {
    session.changed();
    const g = controller.getState().generation;
    if (g === generation) return;
    generation = g;
    if (session.drop()) before = null;
  };

  // The camera. Slow motion owns the view while it records or replays (panePolicy W1): Live's own refits and
  // narration leave it alone, and ending it gives the view back (W2). Each take, and each change of its room
  // (presenting, a panel, a recording), plans the camera once the pane settles (W3, W4): a fit of the whole path,
  // then stay put, or following from the first node at a readable zoom. A pane change asks again (W5).
  connecting.push(() => {
    const planFor = (trace: NonNullable<SlowState["trace"]>) => {
      const nodes = tracePath(trace).nodes;
      const still = live.reducedMotion;
      plan = slowScript()!.planCamera(boxes(nodes), boxes([trace.origin]), pane(), insets(), overlays(), still);
      return plan?.view ?? null;
    };
    return camera.slowmo({
      plan() {
        const s = session.getState();
        return s.script && s.trace ? planFor(s.trace) : null;
      },
      // A playing, fitted take is replanned for the new pane without rebuilding its script or seeking. A paused
      // replay and a camera moved by hand keep their exact view (a follow pan easing from before Pause stops).
      pane(following) {
        const s = session.getState();
        if (s.status !== "on") return null;
        pausedPaneAt = s.playing ? null : s.t;
        if (!s.playing) return "hold";
        if (!s.trace || !following || plan?.mode !== "fit") return null;
        return planFor(s.trace);
      },
    });
  });

  /** A key the door gives slow motion: Space plays / pauses, ← → step hop by hop. */
  const key = (e: KeyboardEvent) => {
    if (!session.on) return;
    const t = e.target;
    const inControl = t instanceof Element && !!t.closest('select, input, a, [role="separator"]');
    if (
      (e.key === " " || e.code === "Space") &&
      !(t instanceof Element && t.closest('button, select, a, [role="separator"]'))
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) session.toggle();
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !inControl) {
      e.preventDefault();
      e.stopImmediatePropagation();
      session.step(e.key === "ArrowRight" ? 1 : -1);
    }
  };

  const frame = (wallMs: number, speed: number): SlowOverlay | undefined => {
    const painter = painterNow();
    if (!session.on) {
      painter.show(null);
      return undefined;
    }
    session.advance(wallMs, speed);
    const f = session.frame();
    painter.show(drawn()?.slow(f) ?? f, live.presenting ? 1.3 : 1);
    // Following: pan between hops only, never while a dot travels, one move at a time (the take's fit or the
    // last pan lands first). A pan by hand gave the view up until the next take.
    const p = plan;
    const s = session.getState();
    if (
      f &&
      p?.mode === "follow" &&
      camera.state.owner === "slowmo" &&
      !f.travelling &&
      s.script &&
      (s.playing || pausedPaneAt !== s.t)
    ) {
      if (!camera.moving) {
        const { next, focus } = slowScript()!.followTargets(s.script, s.t, f, controller.currentDiagram);
        const [x, y, zoom] = store.getState().transform;
        const pan = slowScript()!.followPan(
          boxes(next),
          { x, y, zoom },
          pane(),
          insets(),
          overlays(),
          undefined,
          boxes(focus),
        );
        if (pan) camera.dispatch({ type: "slowmo.follow", view: pan });
      }
    }
    return painter;
  };

  const ui = (canvas: HTMLCanvasElement, _snap: SimSnapshot, labels: readonly PaintedLabel[]) => {
    if (import.meta.env.DEV || import.meta.env.VITE_E2E === "1") canvas.dataset.slowmoMachine = session.machineState;
    slowScript()?.publishReplay(canvas, labels, store.getState().domNode, session, plan?.mode ?? "", () =>
      painterNow().reset(),
    );
  };

  return {
    session,
    start,
    changed,
    card: (state: SlowState) => slowTraceCard(state, session, () => session.end()),
    key,
    frame,
    ui,
    update(next: SlowMotionOptions) {
      const previous = live;
      live = next;
      if (
        previous.presenting !== next.presenting ||
        previous.panelOpen !== next.panelOpen ||
        previous.capturing !== next.capturing
      )
        session.roomChanged();
    },
    connect() {
      const cleanup = connecting.map((connect) => connect());
      return () => {
        for (const stop of cleanup.reverse()) stop?.();
      };
    },
  };
}

/** Slow motion in the canvas, as the door holds it once its code is here. */
export type SlowView = ReturnType<typeof createSlowMotionView>;
