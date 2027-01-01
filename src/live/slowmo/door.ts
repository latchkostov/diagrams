// The live view's way into slow motion. Its code (the session, its machine and what wires them into the canvas:
// ./controller) downloads when someone is about to ask for it (a trace card or a menu that offers it opens) or, at
// the latest, when they do. Live holds this one object from start to end, so nothing that keeps it goes stale when the
// code arrives. Until then it is slow motion switched off or, once asked for, waiting: live is held and the bar says
// so, exactly as while the session waits for its script (./session.ts), and Esc gives live back.

import { loadOnce, retryOffer } from "../../lib/lazyLoad";
import { modalLayers, type ModalLayer } from "../../lib/modalLayers";
import { isEditableTarget } from "../../editor/shortcuts";
import { isRecordingActive } from "../record/framing";
import { editsWaiting, sayDropped } from "../session/edits";
import { loadSlowScript } from "./scriptChunk";
import type { SlowMotionOptions, SlowView } from "./controller";
import type { SlowSession, SlowSource, SlowState } from "./session";

let code: typeof import("./controller") | undefined;
/** Downloads slow motion's code once; a failed download is forgotten, so asking again retries it. */
export const loadSlowMotion = loadOnce(() => import("./controller").then((m) => (code = m)));
/** Someone may ask for slow motion next. A failure stays silent: asking says so, and offers Retry. */
export const preloadSlowMotion = () => void loadSlowMotion().catch(() => {});

/** Slow motion that isn't on (also where its machine starts). */
export const SLOW_OFF: SlowState = {
  status: "off",
  playing: false,
  t: 0,
  script: null,
  trace: null,
  take: 0,
  activeRows: [],
  real: 0,
  caption: "",
  done: false,
  loading: false,
};

/** Things that own the keys before slow motion does (menus, dialogs, side panels). */
const KEY_OWNERS = '[role="menu"], [role="dialog"], [data-testid="sim-panel"], [data-testid="capacity-panel"]';
const SELECTED = ".react-flow__node.selected, .react-flow__edge.selected";

export function createSlowMotionDoor(options: SlowMotionOptions) {
  const { controller, store, camera } = options;
  const listeners = new Set<() => void>();
  let view: SlowView | undefined;
  let disconnect: (() => void) | undefined;
  let connected = false;
  let state = SLOW_OFF;
  /** Asked for while the code downloads: what to show, and what live goes back to. */
  let waiting: { source: SlowSource; playing: boolean; from: { x: number; y: number; zoom: number } } | undefined;
  /** The run slow motion was last asked for. */
  type Asked = { generation: number; simulation: string | undefined };
  const run = (): Asked => {
    const { generation, simulation } = controller.getState();
    return { generation, simulation: simulation?.id };
  };
  let asked = run();
  /** Whether what was asked for can still be watched: that message in its run, or the next one at that component. */
  const stillThere = (source: SlowSource, was: Asked) =>
    source.kind === "next"
      ? was.simulation === run().simulation &&
        (!source.node || controller.currentDiagram.nodes.some((n) => n.id === source.node))
      : was.generation === run().generation;

  let loading = false;
  const emit = () => {
    const now = session.getState();
    // What was selected while it downloaded would take the first Esc, which leaves slow motion.
    if (loading && !now.loading && now.status !== "off") store.getState().unselectNodesAndEdges();
    loading = now.loading;
    for (const l of listeners) l();
  };
  /** Ends the wait: live is itself again, playing if it was and nothing replaced its run (`resume`). */
  const release = (resume: boolean) => {
    if (!waiting) return;
    const { playing } = waiting;
    waiting = undefined;
    state = SLOW_OFF;
    controller.hold(false);
    if (resume) controller.setPlaying(playing);
    camera.dispatch({ type: "slowmo", on: false });
    emit();
  };

  const open = (m: NonNullable<typeof code>): SlowView => {
    view = m.createSlowMotionView(options, unavailable);
    view.session.subscribe(emit);
    if (connected) disconnect = view.connect();
    return view;
  };

  const begin = (view: SlowView, source: SlowSource, from?: typeof waiting) => {
    view.start(source, from);
    // After its flush, which may rebuild the run.
    asked = run();
  };
  const start = (source: SlowSource) => {
    offer.withdraw();
    turn++;
    if (view ?? code) return begin(view ?? open(code!), source);
    // As the session's own start (./session.ts): a pending Inputs rebuild first, then live stays where it is.
    controller.flush();
    asked = run();
    if (controller.getState().needsRestart) return release(true);
    const [x, y, zoom] = store.getState().transform;
    waiting = { playing: controller.isPlaying, from: { x, y, zoom }, ...waiting, source };
    store.getState().unselectNodesAndEdges();
    state = { ...SLOW_OFF, status: "capturing", loading: true };
    camera.dispatch({ type: "slowmo", on: true });
    controller.setPlaying(false);
    controller.hold(true, () => release(true));
    emit();
    // The script comes next: both at once, so the first start waits no longer than for the slower one.
    void loadSlowScript().catch(() => {});
    const wait = waiting;
    loadSlowMotion().then(
      (m) => {
        if (waiting !== wait) return;
        controller.flush();
        if (waiting !== wait) return;
        if (controller.getState().needsRestart) return release(true);
        // Live stays held: the session takes it over as it is.
        waiting = undefined;
        begin(open(m), source, wait);
      },
      (error: unknown) => {
        if (waiting !== wait) return;
        console.error("[diagrams] lazy load failed", error);
        release(true);
        unavailable(source);
      },
    );
  };

  // A failed download (this code's, or the script's): slow motion is off and live is back; this offers Retry, which any
  // other failed part's Retry stands for too (lib/lazyLoad.tsx). Retry starts through `start` (camera, selection), and
  // asking again, a dialog that opens or leaving live takes the offer back: a Retry in that dialog is for something else.
  const offer = retryOffer();
  /** The dialog that was open as it failed: that one shows the offer. */
  let under: ModalLayer | null = null;
  /** The Retry that may still start something: each start, and leaving live, drops the one before. */
  let turn = 0;
  const retry = (source: SlowSource, was: Asked, mine: number) => {
    if (mine !== turn) return;
    // An edit that the same Retry brings changes the run.
    if (editsWaiting() || !stillThere(source, was)) return sayDropped();
    // The dialog keeps the keyboard and the screen: slow motion starts once it closes.
    if (modalLayers.top) return void requestAnimationFrame(() => retry(source, was, mine));
    start(source);
  };
  function unavailable(source: SlowSource) {
    if (!connected) return;
    under = modalLayers.top;
    const active = document.activeElement;
    // Retry takes the keyboard only from the live view that asked for slow motion, never from a dialog since.
    const owns = !under && (!active || active === document.body || !!active.closest('[data-testid="canvas-wrap"]'));
    const was = asked;
    offer.make(() => {
      const mine = ++turn;
      // After every part that this Retry stands for has started again.
      queueMicrotask(() => retry(source, was, mine));
    }, owns);
  }

  // Keys: Esc goes back to live; the view has the others (Space, ← →). Menus, dialogs, panels, text fields and a
  // recording keep theirs; a selection is cleared before Esc leaves.
  const onKey = (e: KeyboardEvent) => {
    if (session.getState().status === "off" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const target = e.target;
    // Text fields keep their keys; a slider (the replay's timeline) doesn't, so Esc still leaves.
    const slider = target instanceof HTMLInputElement && target.type === "range";
    if ((isEditableTarget(target) && !(slider && e.key === "Escape")) || document.querySelector(KEY_OWNERS)) return;
    if (e.key !== "Escape") return view?.key(e);
    if (isRecordingActive() || document.querySelector(SELECTED)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    session.escape();
  };

  const session: SlowSession = {
    get active() {
      return view ? view.session.active : !!waiting;
    },
    get on() {
      return !!view?.session.on;
    },
    getState: () => view?.session.getState() ?? state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    end: () => (view ? view.session.end() : release(true)),
    escape: () => (view ? view.session.escape() : release(true)),
    play: () => view?.session.play(),
    pause: () => view?.session.pause(),
    toggle: () => view?.session.toggle(),
    restart: () => view?.session.restart(),
    seek: (at) => view?.session.seek(at),
    seekRow: (key) => !!view?.session.seekRow(key),
    step: (dir) => view?.session.step(dir),
    reword: () => view?.session.reword(),
  };

  return {
    session,
    /** Start slow motion (saves the view to come back to). */
    start,
    /** Back to live: the view and play state from before. */
    end: session.end,
    /** The trace card while it plays. */
    card: ((shown) => view?.card(shown) ?? null) as SlowView["card"],
    /** Called every animation frame: advances the replay and returns the painter to draw over live. */
    frame: ((wallMs, speed) => view?.frame(wallMs, speed)) as SlowView["frame"],
    /**
     * Called at the UI clock (~8 Hz): test hooks on the canvas. `labels`: the captions the renderer painted last (in
     * the worker or here).
     */
    ui: ((canvas, snap, labels) => {
      // Test hooks: the frozen clock and a checksum of the background dots, and slow motion's state.
      canvas.dataset.simTime = String(snap.time);
      let sum = 0;
      for (const p of snap.particles) sum = (sum + p.id * 7 + Math.round(p.progress * 1000)) % 1_000_000_007;
      canvas.dataset.particleSum = String(sum);
      view?.ui(canvas, snap, labels);
    }) as SlowView["ui"],
    update(next: SlowMotionOptions) {
      options = next;
      view?.update(next);
    },
    connect() {
      connected = true;
      disconnect = view?.connect();
      const unsubscribe = controller.subscribe(() => {
        if (view) view.changed();
        // The engine was rebuilt (restart, a structural edit) while the code downloads: what was asked for is gone.
        else if (waiting && run().generation !== asked.generation) {
          release(false);
          sayDropped();
        }
      });
      const onModal = () => modalLayers.top && modalLayers.top !== under && offer.withdraw();
      modalLayers.listeners.add(onModal);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        unsubscribe();
        connected = false;
        turn++;
        modalLayers.listeners.delete(onModal);
        offer.withdraw();
        release(false);
        disconnect?.();
      };
    },
  };
}
