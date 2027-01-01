import type {
  CameraCommand,
  CameraEvent,
  CameraMode,
  Decision,
  LiveCause,
  LiveFitReason,
  LiveRoom,
  PaneCause,
  PaneWork,
  PolicyState,
} from "./types";

/**
 * The camera's rules, as one pure function: the state and an event with its cause in, the next state and at
 * most one command out. The controller (controller.ts) runs the commands; nothing else decides.
 *
 * | Row | Event                         | Condition                                  | Command / state                         |
 * | --- | ----------------------------- | ------------------------------------------ | --------------------------------------- |
 * | P1  | pane.changed(panel)           | edit or live view                          | pending := panel                        |
 * | S1  | pane.changed(selection/place) | edit or live                               | pending := that cause                   |
 * | S2  | selection.changed             | the canvas's pane work pending             | pending := that cause (rule b)          |
 * | X1  | pane.changed(any)             | presenting                                 | no new work                             |
 * | M1  | menu.opened                   |                                            | menu := kind; pane work waits           |
 * | M2  | menu.closed                   |                                            | menu := none; pending runs once settled |
 * | G1  | gesture(on/off)                |                                            | hold/release pane work                  |
 * | R1  | pane.settled                  | pending panel, edit, owner fit             | fit (refit)                             |
 * | R2  | pane.settled                  | Zoom to selection owns the view            | nothing                                 |
 * | R3  | pane.settled                  | pending selection/placement, covered       | reveal (selection), owner unchanged     |
 * | R4  | pane.settled                  | pending selection/placement, not covered   | nothing                                 |
 * | R5  | pane.settled                  | pending panel, edit, owner manual          | reveal with edges if covered            |
 * | R6  | pane.settled                  | as R5, nothing selected, centre off        | center                                  |
 * | Z1  | zoomToSelection               |                                            | zoomToSelection; owner manual; priority |
 * | Z2  | reveal.requested              | Zoom to selection owns the view            | nothing                                 |
 * | Z3  | reveal.requested              | otherwise                                  | reveal (selection)                      |
 * | H3  | reveal.requested              | owner host (following the host's view)     | owner manual; reveal (Z3)               |
 * | I1  | input                         |                                            | Zoom to selection's priority ends       |
 * | U1  | manual pan or zoom            |                                            | owner manual, clear autoFocus, move    |
 * | F1  | fit, mode.changed             | opening, presenting or returning to Edit   | fit; owner fit; pending := none         |
 * | F5  | mode.changed                  | entering Live, content visible            | keep camera; owner manual              |
 * | F6  | mode.changed                  | entering Live, content off-screen         | fit once; owner manual                 |
 * | F4  | mode.changed                  | live view ends (presenting or not)         | Live's room, slow motion end; F1        |
 * | F2  | fullscreen.changed            | presenting, owner fit                      | fit                                     |
 * | F3  | overlay.opened                | edit mode, owner fit                       | fit                                     |
 * | L1  | narration(focus)              |                                            | owner narration; pending := narration   |
 * | L2  | narration(no focus)           | a focused note ended                       | keep camera; explicit Follow stays on  |
 * | L3  | live.panel, live.card         | changed (the card: with no panel open)     | pending := live.panel / live.card       |
 * | L4  | live.added                    |                                            | pending := live.added                   |
 * | L5  | pane.settled                  | Live's work, or live panel work, owner fit | liveFit                                 |
 * | L6  | pane.settled                  | as L5, owner narration                     | reveal off-screen subject at same zoom |
 * | L7  | pane.settled                  | live panel work, owner manual              | reveal with edges if covered            |
 * | L8  | pane.settled                  | live.panel, live.card, owner manual        | nothing                                 |
 * | L9  | pane.settled                  | live.added                                 | liveFit clear of the panel, any owner;  |
 * |     |                               |                                            | with a focus, reveal that (as L6)       |
 * | L10 | narration                     | following a shared run, owner manual       | the note's focus kept; the view stays   |
 * | W1  | slowmo(on)                    |                                            | owner slowmo; resume := owner           |
 * | W1a | slowmo(on)                    | starting with pending work                 | pending := slowmo.take (fold the work) |
 * | W1b | pane.changed(panel)           | slow motion already on, not presenting     | stop now; pending := panel; W5 replays  |
 * | W2  | slowmo(off)                   |                                            | owner := resume (if still slowmo);      |
 * |     |                               |                                            | restore the view from before            |
 * | W3  | slowmo.take, fullscreen,      | slow motion on                             | owner slowmo (take); pending := take    |
 * |     | mode.changed (still live)     |                                            |                                         |
 * | W4  | pane.settled                  | pending slowmo.take                        | slowmoPlan                              |
 * | W5  | pane.settled                  | pending panel, slow motion on, any mode    | slowmoPane (it holds or replans)        |
 * | W6  | slowmo.follow                 | owner slowmo, no work waits for the pane   | follow                                  |
 * | W7  | narration, live.*             | slow motion on                             | the room only: slow motion's camera     |
 * | C1  | remote.changed (a peer)       | any state                                  | nothing: no command, state unchanged    |
 * | H1  | host.view(view)               | opted in; not slow motion, not presenting  | owner host; follow                      |
 * | H2  | host.view(null)               | owner host                                 | owner manual (the view stays)           |
 *
 * Pending work is replayed with the owner at replay time (R1, R5, L5–L8), runs exactly once (the settled event
 * clears it), and a selection or placement never refits (S1, S2, R3, R4). Live's own work (L1–L4) doesn't wait
 * for menus and isn't replaced by a selection; live panel work it would replace stays (it does the same fits).
 */
export function decide(state: PolicyState, event: CameraEvent): Decision {
  const next = (patch: Partial<PolicyState>, ...commands: CameraCommand[]): Decision => ({
    state: { ...state, ...patch },
    commands,
  });
  switch (event.type) {
    case "gesture":
      return next({ gesture: event.on });
    case "pane.changed": {
      if (state.mode === "present") return next({});
      // A take, or a node Live added, waiting for the pane fits for the new one too; and a selection doesn't
      // replace Live's work (a panel change does: it makes the same refit).
      const kept = state.pending && !isPaneCause(state.pending.cause);
      if (kept && (event.cause !== "panel" || KEEPS.has(state.pending!.cause))) return next({});
      // A paused follow pan must not advance during the frames needed to measure the new pane.
      // Playing replays resume/replan through W5; W6 blocks new follow pans until then.
      if (event.cause === "panel" && state.slowmo) return next({ pending: { cause: event.cause } }, { type: "stop" });
      return next({
        pending: {
          cause: event.cause,
          ...(state.pending && "autoFocus" in state.pending ? { autoFocus: state.pending.autoFocus } : {}),
        },
      });
    }
    case "selection.changed":
      // Opening the dock must finish making room even when the selection is already readable.
      // A selection does not replace the pane's outstanding resize with a no-camera selection intent.
      if (
        event.cause === "selection" &&
        state.pending?.cause === "panel" &&
        event.zoom !== undefined &&
        event.zoom >= 0.5
      )
        return next({});
      if (event.cause === "selection" && event.zoom !== undefined && event.zoom < 0.5 && state.mode === "edit")
        return next({ view: "focus", owner: "manual", pending: { cause: "selection", autoFocus: true } });
      if (!state.pending || !isPaneCause(state.pending.cause)) return next({});
      return next({ pending: { cause: event.cause } });
    case "remote.changed":
      return { state, commands: [] };
    case "host.view":
      if (!event.view) return state.owner === "host" ? next({ owner: "manual" }) : next({});
      if (state.slowmo || state.mode === "present") return next({});
      return next({ owner: "host", zoomPriority: false }, { type: "follow", view: event.view });
    case "menu.opened":
      return next({ menu: event.kind });
    case "menu.closed":
      return next({ menu: null });
    case "input":
      return next({ zoomPriority: false, ...(event.pointer ? { keyboardFocus: false } : {}) });
    case "opening.measured":
      if (state.mode !== "edit") return next({ view: "overview" });
      return state.viewChoice ? next({}) : next({ view: event.zoom < 0.5 ? "focus" : "overview" });
    case "view.requested":
      if (event.view === "overview")
        return next(
          { view: "overview", viewChoice: true, zone: undefined, owner: "fit", pending: null },
          { type: "fit", reason: "command" },
        );
      if (event.view === "focus")
        return next(
          {
            view: "focus",
            viewChoice: true,
            zone: event.zone,
            focus: event.nodes ? [...event.nodes] : undefined,
            owner: "manual",
            pending: null,
          },
          { type: "focusSelection", nodes: event.nodes, zone: event.zone },
        );
      return next(
        { view: "follow", viewChoice: true, zone: undefined, owner: "narration", pending: null },
        { type: "follow", ...state.live },
      );
    case "narration.subject": {
      const live = { ...state.live, subject: event.id };
      return next({
        live,
        ...(state.view === "follow" && !state.slowmo ? { pending: { cause: "narration" as const } } : {}),
      });
    }
    case "zoom.step":
    case "user.moved":
    case "zoom100":
    case "zoomToSelection": {
      // An explicit move replaces automatic Focus. Keep the pane cause so a covered card can still be revealed.
      const pending = state.pending && "autoFocus" in state.pending ? { cause: state.pending.cause } : state.pending;
      const manual = { viewChoice: true, owner: "manual", pending } as const;
      if (event.type === "zoomToSelection")
        return next({ ...manual, view: "focus", zone: undefined, zoomPriority: true }, { type: "zoomToSelection" });
      const custom = { ...manual, view: "custom", zoomPriority: false } as const;
      if (event.type === "zoom.step") return next(custom, { type: "zoomStep", direction: event.direction });
      return event.type === "zoom100" ? next(custom, { type: "zoom100" }) : next(custom);
    }
    case "fit":
      return next(
        { view: "overview", viewChoice: true, zone: undefined, owner: "fit", pending: null, zoomPriority: false },
        { type: "fit", reason: event.reason },
      );
    case "mode.changed":
      if (event.keepCamera !== undefined)
        return next(
          {
            mode: event.mode,
            owner: "manual",
            view: "custom",
            viewChoice: true,
            pending: null,
            zoomPriority: false,
          },
          ...(event.keepCamera ? [] : [{ type: "fit", reason: "mode" } as const]),
        );
      // Slow motion between live view and presenting keeps the view and replans its take for the new pane.
      if (state.slowmo && event.live)
        return next({ mode: event.mode, pending: { cause: "slowmo.take" }, zoomPriority: false });
      // Leaving live view, presenting or not, ends Live's room and slow motion with it (F4): the normal fit.
      return next(
        {
          owner: "fit",
          pending: null,
          mode: event.mode,
          ...(state.mode !== event.mode ? { viewChoice: false, view: "overview" as const, zone: undefined } : {}),
          zoomPriority: false,
          ...(event.live ? {} : { live: CLEAR, slowmo: false }),
        },
        { type: "fit", reason: "mode" },
      );
    case "fullscreen.changed":
      if (state.slowmo) return next({ pending: { cause: "slowmo.take" } });
      return state.mode === "present" && state.owner === "fit"
        ? next({}, { type: "fit", reason: "fullscreen" })
        : next({});
    case "overlay.opened":
      return state.mode === "edit" && state.owner === "fit" ? next({}, { type: "fit", reason: "checks" }) : next({});
    case "watching":
      return next({ watching: event.on });
    case "narration": {
      const live = { ...state.live, focus: event.focus };
      if (state.slowmo || (state.watching && state.owner === "manual") || (state.viewChoice && state.view !== "follow"))
        return next({ live });
      if (event.focus.length)
        return next({ live, view: "follow", owner: "narration", zoomPriority: false, pending: { cause: "narration" } });
      if (!state.live.focus.length) return next({ live });
      return next({
        live,
        // Expiry is not a user override: an explicitly chosen Follow must accept the next watched note.
        owner: state.viewChoice && state.view === "follow" ? "narration" : "manual",
        zoomPriority: false,
        pending: null,
      });
    }
    case "live.panel":
    case "live.card": {
      const key = event.type === "live.panel" ? "panel" : "card";
      if (event.open === state.live[key]) return next({});
      const live = { ...state.live, [key]: event.open };
      // The trace card refits only with no side panel open (the panel's column covers its place).
      if (state.slowmo || (key === "card" && state.live.panel)) return next({ live });
      return next({ live, pending: state.pending?.cause === "panel" ? state.pending : { cause: event.type } });
    }
    case "live.added":
      return state.slowmo
        ? next({})
        : next({ pending: { cause: "live.added", panel: event.panel, focus: event.focus } });
    case "slowmo": {
      if (event.on)
        return state.slowmo
          ? next({})
          : next({
              slowmo: true,
              resume: state.owner,
              owner: "slowmo",
              zoomPriority: false,
              // The take plans for the settled pane; an earlier refit or reveal must not take the view back.
              pending: state.pending ? { cause: "slowmo.take" } : null,
            });
      if (!state.slowmo) return next({});
      const owner = state.owner === "slowmo" ? state.resume : state.owner;
      const pending = state.pending?.cause === "slowmo.take" ? null : state.pending;
      const restore: CameraCommand[] = event.restore ? [{ type: "restore", view: event.restore }] : [];
      return next({ slowmo: false, owner, pending }, ...restore);
    }
    case "slowmo.take":
      if (!state.slowmo) return next({});
      return next({ owner: "slowmo", zoomPriority: false, pending: { cause: "slowmo.take" } });
    case "slowmo.follow":
      // While the pane settles the frontier is measured against a pane that is still changing: wait for W4, W5.
      if (!state.slowmo || state.owner !== "slowmo" || state.pending) return next({});
      return next({}, { type: "follow", view: event.view });
    case "reveal.requested":
      if (
        event.keyboard &&
        event.zoom !== undefined &&
        (event.cause === "edge-navigation"
          ? event.zoom < (state.mode === "edit" ? 0.5 : 0.6)
          : event.zoom < 0.6 && (event.cause === "focus" || event.cause === "navigation"))
      )
        return next(
          { view: "focus", owner: "manual", keyboardFocus: true, pending: null },
          {
            type: "focusSelection",
            // An extend destination is framed on its own: the selected set stays, but the readable view
            // follows where the keyboard went, not the whole (possibly far wider) selection.
            nodes:
              event.scope?.kind === "focus"
                ? new Set([event.scope.id])
                : event.scope?.kind === "selection" && event.scope.target?.frame?.length
                  ? new Set(event.scope.target.frame)
                  : undefined,
            automatic: true,
          },
        );
      if (event.cause === "selection" && event.zoom !== undefined && event.zoom >= 0.5) return next({});
      if (state.zoomPriority) return next({});
      // Keyboard navigation or a focus reveal takes the view back from the host's: following their view ends.
      return next(state.owner === "host" ? { owner: "manual" } : {}, {
        type: "reveal",
        cause: event.cause,
        withEdges: false,
      });
    case "pane.settled": {
      const work = state.pending;
      if (!work || ((state.menu || state.gesture) && waitsForMenu(work))) return next({});
      const done = { pending: null };
      if ("autoFocus" in work && work.autoFocus) return next(done, { type: "focusSelection", automatic: true });
      if (!isPaneCause(work.cause)) return next(done, ...liveWork(state, work as LiveWork));
      if (work.cause === "panel" && state.slowmo)
        return next(done, { type: "slowmoPane", following: state.owner === "slowmo" });
      if (work.cause === "panel" && state.mode !== "edit") {
        if (state.owner !== "manual") return next(done, ...refit(state, "pane"));
        // L7: as Live's manual pane changes always did, the selection and its connections only (no centring).
        if (state.zoomPriority || !event.selection || !event.coveredWithEdges) return next(done);
        return next(done, { type: "reveal", cause: "panel", withEdges: true });
      }
      if (state.mode === "present") return next(done);
      if (work.cause === "panel" && state.owner === "fit") return next(done, { type: "fit", reason: "pane" });
      if (state.zoomPriority) return next(done);
      if (work.cause !== "panel")
        return event.covered ? next(done, { type: "reveal", cause: work.cause, withEdges: false }) : next(done);
      if (event.selection)
        return event.coveredWithEdges ? next(done, { type: "reveal", cause: "panel", withEdges: true }) : next(done);
      return event.centreOff ? next(done, { type: "center" }) : next(done);
    }
  }
}

type LiveWork = Exclude<PaneWork, { cause: PaneCause }>;

const CLEAR: LiveRoom = { panel: false, card: false, focus: [] };
/** Live's work a pane change never replaces: it fits for whatever pane settles. */
const KEEPS = new Set<string>(["slowmo.take", "live.added"]);

export function isPaneCause(cause: PaneCause | LiveCause): cause is PaneCause {
  return cause === "panel" || cause === "selection" || cause === "placement";
}

/** The canvas's pane work waits for menus; Live's own work doesn't (it never did). */
export function waitsForMenu(work: PaneWork) {
  return isPaneCause(work.cause);
}

/** Live's own work, once the pane has settled. */
function liveWork(state: PolicyState, work: LiveWork): CameraCommand[] {
  switch (work.cause) {
    case "slowmo.take":
      return state.slowmo ? [{ type: "slowmoPlan" }] : [];
    case "live.added":
      if (state.slowmo) return [];
      return work.focus
        ? [{ type: "noteFit", reason: "added", focus: work.focus, panel: work.panel, card: false }]
        : [{ type: "liveFit", reason: "added", panel: work.panel, card: false }];
    case "narration":
      return refit(state, "narration");
    case "live.panel":
      return refit(state, "panel");
    case "live.card":
      return refit(state, "card");
  }
}

/** Live's refit for a changed room: the note's focus while it narrates, else the whole diagram (L5, L6, L8). */
function refit(state: PolicyState, reason: LiveFitReason): CameraCommand[] {
  if (state.slowmo || state.owner === "manual" || state.owner === "slowmo") return [];
  const { panel, card, focus } = state.live;
  if (state.view === "follow" && state.viewChoice) return [{ type: "follow", ...state.live }];
  if (state.owner === "narration" && focus.length) return [{ type: "noteFit", reason, focus, panel, card }];
  return [{ type: "liveFit", reason, panel, card }];
}

export function initialPolicy(mode: CameraMode = "edit"): PolicyState {
  return {
    owner: "fit",
    view: "overview",
    mode,
    menu: null,
    pending: null,
    zoomPriority: false,
    live: CLEAR,
    slowmo: false,
    resume: "fit",
  };
}

/** Whether `state` holds work waiting for the pane, and whether a menu defers it. */
export function pendingPhase(state: PolicyState): "pending" | "deferred" | null {
  if (!state.pending) return null;
  return (state.menu || state.gesture) && waitsForMenu(state.pending) ? "deferred" : "pending";
}
