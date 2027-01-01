import { t } from "../i18n";
import { tRich } from "../i18n/rich";
import { runEndResult } from "./runEndResult";
import type { VerificationContext } from "../sim/headless";
import type { DrillWindow } from "../sim/drillReport";
import { DrillReport } from "./DrillReport";
import { drillsByHand } from "./deploy/lazy";
import { LatencyBudget } from "./LatencyBudget";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { usePhone } from "../lib/usePhone";
import { modalLayers } from "../lib/modalLayers";
import { useStore } from "@xyflow/react";
import { useInteraction } from "../canvas/interaction";
import type { LiveState } from "./controller";
import type { SummaryStore } from "../canvas/summary/live";
import { useLive } from "./context";
import { formatClock } from "./format";
import { LiveIcon } from "./icons";
import { NOTE_GAP, freeNoteOffset, placeNote, type Box } from "./notePlacement";

/** Keep clear of the control bar at the bottom. */
const BOTTOM_RESERVE = 170;

/**
 * Narration from the simulation timeline. Anchored under (or over) the focused nodes in screen
 * space so it stays the same size whatever the zoom; the session dims everything else and pans to
 * the focus. A pausing note waits for Continue (or Space / Enter).
 */
export function NoteCallout({
  state,
  docked = false,
  subject: troubleSubject,
  report,
}: {
  state: LiveState;
  docked?: boolean;
  subject?: string;
  /** A deployment's report in Free play, which has no end of a run to tell it at (./deploy/HandReport.tsx). */
  report?: { text: string; context(): VerificationContext; close(): void };
}) {
  const ui = useLive();
  const maskId = useId();
  const phone = usePhone();
  const [expanded, setExpanded] = useState(false);
  const expandRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreNoteFocus = useRef(false);
  const noteNavigation = useRef<HTMLButtonElement | null>(null);
  const interaction = useInteraction();
  // What was broken or restored by hand in a saved simulation joins its report once the run has been played again.
  const played = state.run?.done && !report && !state.needsRestart ? ui.controller.verificationContext() : undefined;
  const byHand = played?.controls.some(
    ({ op }) => (op.kind === "fault" && op.fault.kind !== "purge") || (op.kind === "status" && op.status === "down"),
  )
    ? played
    : undefined;
  const [told, setTold] = useState<{ of: VerificationContext; windows?: DrillWindow[] }>();
  useEffect(() => {
    if (!byHand) return;
    let gone = false;
    const done = (windows?: DrillWindow[]) => {
      if (!gone) setTold({ of: byHand, windows });
    };
    drillsByHand(byHand, () => gone).then(done, () => done());
    return () => {
      gone = true;
    };
  }, [byHand]);
  const all = byHand && told?.of === byHand ? told : undefined;
  const drills = all?.windows ?? state.run?.drills;
  const result =
    report?.text ??
    runEndResult(
      all?.windows ? { ...state, run: { ...state.run!, drills: all.windows } } : state,
      ui.controller.currentDiagram,
    );
  const note = result ? { text: result, focus: [], atMs: state.run!.time } : state.run?.note;
  const waiting = !!state.run?.waiting;
  const subject = troubleSubject ?? note?.focus[0];
  const subjectNode = subject ? ui.controller.currentDiagram.nodes.find((n) => n.id === subject) : undefined;
  const transform = useStore((s) => s.transform);
  const paneWidth = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const lookup = useStore((s) => s.nodeLookup);
  const drawn = useStore((s) => (s as unknown as SummaryStore).ldSummary);
  const pane = useStore((s) => s.domNode);
  const ref = useRef<HTMLDivElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const [size, setSize] = useState({ w: 420, h: 110 });
  const noteKey = note ? `${note.atMs}:${note.text}` : "";
  const open = expanded && phone && docked;
  const close = () => {
    restoreNoteFocus.current = true;
    setExpanded(false);
  };
  useEffect(() => {
    if (!open) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || modalLayers.top) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      restoreNoteFocus.current = true;
      setExpanded(false);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open, interaction]);

  useLayoutEffect(() => {
    const target = open ? closeRef.current : restoreNoteFocus.current ? expandRef.current : null;
    restoreNoteFocus.current = false;
    if (target) interaction?.dispatch({ type: "dialog.tab", target });
  }, [open, interaction]);

  useLayoutEffect(() => {
    const target = noteNavigation.current;
    noteNavigation.current = null;
    if (open && target)
      interaction?.dispatch({ type: "dialog.tab", target: target.disabled ? (closeRef.current ?? target) : target });
  }, [noteKey, open, interaction]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize((previous) =>
        Math.abs(r.width - previous.w) > 1 || Math.abs(r.height - previous.h) > 1
          ? { w: r.width, h: r.height }
          : previous,
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [noteKey]);

  useLayoutEffect(() => {
    // A pausing presentation note moves keyboard focus to its explicit resume action (focus policy row L2).
    const resume = continueRef.current;
    if (waiting && ui.presenting && resume) interaction?.dispatch({ type: "narration.waiting", resume });
  }, [noteKey, waiting, ui.presenting, interaction]);

  if (!note) return null;
  // The authoring panel covers the right side of the pane.
  const width = paneWidth - (ui.panelOpen ? 408 : 0);

  // Screen-space boxes of every node, and the bounding box of the focused ones.
  const [tx, ty, zoom] = transform;
  // What stands for them on screen: their boundary's card, when it's collapsed.
  const focusIds = new Set(drawn ? drawn.at(note.focus) : note.focus);
  const others: Box[] = [];
  const focused: Box[] = [];
  let box: Box | null = null;
  for (const n of lookup.values()) {
    if (!["diagram", "card"].includes(n.type!) || n.hidden) continue;
    const l = n.internals.positionAbsolute.x * zoom + tx;
    const t = n.internals.positionAbsolute.y * zoom + ty;
    const rect = { l, t, r: l + (n.measured.width ?? 0) * zoom, b: t + (n.measured.height ?? 0) * zoom };
    if (!focusIds.has(n.id)) {
      others.push(rect);
      continue;
    }
    focused.push(rect);
    box = box
      ? {
          l: Math.min(box.l, rect.l),
          t: Math.min(box.t, rect.t),
          r: Math.max(box.r, rect.r),
          b: Math.max(box.b, rect.b),
        }
      : rect;
  }

  let style: CSSProperties;
  let placement: "below" | "above" | "right" | "left" | "free" = "free";
  // Beside the focus, in the free space around it (covering as little of the diagram as it can).
  // The title card and the bottleneck callout float over the canvas too: keep clear of them like
  // the focused nodes (in presentation the title card is large).
  const keepClear = [...focused, ...overlayBoxes(pane)];
  const spot = box && placeNote(box, size, { width, height: height - BOTTOM_RESERVE }, others, keepClear);
  if (spot) {
    placement = spot.placement;
    const vertical = placement === "below" || placement === "above";
    style = {
      left: spot.left,
      top: spot.top,
      [vertical ? "--arrow" : "--arrow-y"]: `${spot.arrow}px`,
    } as CSSProperties;
  } else if (box) {
    const cx = (box.l + box.r) / 2;
    const left = Math.min(Math.max(16, cx - size.w / 2), Math.max(16, width - size.w - 16));
    placement = "below";
    const top = Math.min(box.b + NOTE_GAP, height - BOTTOM_RESERVE - size.h);
    const arrow = Math.min(Math.max(24, cx - left), size.w - 24);
    style = { left, top: Math.max(16, top), "--arrow": `${arrow}px` } as CSSProperties;
  } else {
    // No focus: a caption just above the control bar, clear of the title card.
    const desired = {
      x: Math.max(16, width / 2 - size.w / 2),
      y: height - BOTTOM_RESERVE + 70 - size.h,
      width: size.w,
      height: size.h,
    };
    const obstacles = [...others, ...keepClear].map((b) => ({
      x: b.l,
      y: b.t,
      width: b.r - b.l,
      height: b.b - b.t,
    }));
    // In a short presentation the preferred breathing room may not fit, while
    // the caption itself still fits clear of every card. Prefer that to overlap.
    const offset = freeNoteOffset(desired, { width, height }, obstacles);
    style = { left: desired.x + (offset?.dx ?? 0), top: desired.y + (offset?.dy ?? 0) };
  }

  const hud = pane?.querySelector<HTMLElement>(".lv-hud");
  const hudBox = hud?.getBoundingClientRect();
  const holes = hudBox
    ? [
        ...(pane?.parentElement?.querySelectorAll<HTMLElement>(
          ":is(.react-flow__node-diagram, .react-flow__node-card):not([data-live-dim]):not([data-detail-hidden])",
        ) ?? []),
      ].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - hudBox.left - 2, y: r.top - hudBox.top - 2, width: r.width + 4, height: r.height + 4 };
      })
    : [];

  const notes = state.simulation?.timeline?.filter((step) => step.action.do === "note") ?? [];
  const index = notes.findIndex((n) => n.atMs === note.atMs);
  return (
    <>
      {open &&
        hud &&
        createPortal(
          <>
            <svg width="0" height="0" aria-hidden style={{ position: "absolute" }}>
              <defs>
                <mask
                  id={maskId}
                  maskUnits="userSpaceOnUse"
                  x="0"
                  y="0"
                  width={hudBox?.width ?? 0}
                  height={hudBox?.height ?? 0}
                >
                  <rect width={hudBox?.width ?? 0} height={hudBox?.height ?? 0} fill="white" />
                  {holes.map((rect, index) => (
                    <rect key={index} {...rect} rx={12 * zoom} fill="black" />
                  ))}
                </mask>
              </defs>
            </svg>
            <button
              className="lv-note-scrim"
              data-testid="live-note-scrim"
              aria-label={t("common.close")}
              style={{ maskImage: `url("#${maskId}")` }}
              onClick={close}
            />
          </>,
          hud,
        )}
      <div
        ref={ref}
        className={`lv-note${docked ? " is-docked" : ""}${open ? " is-expanded" : ""} is-${placement}${waiting ? " is-waiting" : ""}${ui.presenting ? " is-presenting" : ""}`}
        style={docked ? undefined : style}
        role={open ? "dialog" : "status"}
        aria-label={open ? state.simulation?.title : undefined}
        aria-live="polite"
        data-testid="live-note"
        data-placement={placement}
        data-waiting={waiting ? "1" : undefined}
        data-editor-overlay
        data-expanded={open ? "1" : "0"}
      >
        {!result && (
          <div className="lv-note-head">
            <LiveIcon name="note" size={13} />
            <span>{state.simulation?.title ?? t("liveView.note")}</span>
            <span className="lv-note-time" data-testid="live-note-time">
              {t("workbench.noteAt", { time: formatClock(note.atMs).replace("s", " s") })}
            </span>
          </div>
        )}
        {(open || report) && (
          <button
            ref={closeRef}
            className="lv-note-close"
            data-testid="live-note-close"
            aria-label={t("common.close")}
            onClick={open ? close : report!.close}
          >
            ×
          </button>
        )}
        <p className="lv-note-text" data-testid={result ? "live-run-result" : "live-note-text"}>
          {note.text}
        </p>
        {result && drills && (
          <DrillReport
            windows={drills}
            diagram={ui.controller.currentDiagram}
            context={report?.context ?? (state.needsRestart ? undefined : () => ui.controller.verificationContext())}
          />
        )}
        {all && !all.windows && (
          <p className="lv-drill-more" data-testid="live-drill-without-hand">
            {t("fault.reportWithoutHand")}
          </p>
        )}
        {result && (state.running ?? state.simulation)?.expectations?.length ? (
          <LatencyBudget
            expectations={(state.running ?? state.simulation)!.expectations!}
            results={state.run!.expectations}
            diagram={ui.controller.currentDiagram}
            nodes={state.snapshot.nodes}
            run={state.needsRestart ? undefined : ui.controller}
            untilMs={state.run!.time}
          />
        ) : null}
        {waiting && (
          <div className="lv-note-actions">
            <button
              ref={continueRef}
              className="lv-note-continue"
              onClick={() => ui.controller.resume()}
              disabled={state.needsRestart}
              data-testid="live-note-continue"
            >
              {t("liveView.continue")} <LiveIcon name="play" size={10} />
            </button>
            <span className="lv-note-hint">
              {tRich("liveView.orPressSpace", { kbd: (chunks) => <kbd>{chunks}</kbd> })}
            </span>
          </div>
        )}
        {docked && subjectNode && ui.canEdit && ui.openNodeDetails && (
          <button
            className="lv-note-details"
            data-testid="live-note-details"
            onClick={() => {
              setExpanded(false);
              ui.openNodeDetails?.(subjectNode.id);
            }}
          >
            {t("workbench.nodeDetails", { name: subjectNode.label || subjectNode.id })} ›
          </button>
        )}
        {phone && docked && !open && (
          <button
            ref={expandRef}
            className="lv-note-expand"
            data-testid="live-note-expand"
            aria-expanded={open}
            onClick={() => setExpanded(true)}
          >
            {t("workbench.readNote")}
          </button>
        )}
        {open && index >= 0 && (
          <div className="lv-note-navigation">
            <button
              data-testid="live-note-earlier"
              disabled={index === 0}
              onClick={(e) => {
                noteNavigation.current = e.currentTarget;
                ui.controller.seek(notes[index - 1].atMs);
              }}
            >
              ‹ {t("workbench.earlier")}
            </button>
            <span>{t("workbench.noteIndex", { index: index + 1, total: notes.length })}</span>
            <button
              data-testid="live-note-later"
              disabled={index === notes.length - 1}
              onClick={(e) => {
                noteNavigation.current = e.currentTarget;
                ui.controller.seek(notes[index + 1].atMs);
              }}
            >
              {t("workbench.later")} ›
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Canvas overlays (title card, bottleneck callout, corner buttons, trace card) in pane coordinates. */
function overlayBoxes(pane: HTMLElement | null): Box[] {
  const wrap = pane?.parentElement;
  if (!pane || !wrap) return [];
  const origin = pane.getBoundingClientRect();
  const out: Box[] = [];
  // Plus the Live toggle and "Exit presentation" in the top-right corner, and the trace card.
  for (const el of wrap.querySelectorAll<HTMLElement>("[data-canvas-overlay], .lv-toggle, .present-exit, .tr-card")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    out.push({ l: r.left - origin.left, t: r.top - origin.top, r: r.right - origin.left, b: r.bottom - origin.top });
  }
  return out;
}
