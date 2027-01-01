import { useEffect, useId, useRef, useState } from "react";
import { t, msg } from "../i18n";
import { inChallenge } from "../challenges/route";
import { useInteraction } from "../canvas/interaction";
import { LiveIcon } from "./icons";
import { PanelIcon } from "./panelIcons";
import type { Trouble, TroubleAction } from "./observedTrouble";
import { planFixLabel } from "../planning/scalingPlanText";
import { applyThreadFix, type ApplyThreadFix } from "./threadFixes";
import { useFloatingPlacement } from "./useFloatingPlacement";

/** The callout's one action for what playback shows, by kind: what to press, and its test id. */
const TROUBLE_ACTIONS: Record<TroubleAction["kind"], { label: () => string; icon?: "plus" | "play" }> = {
  cache: { label: () => t("cache.coalescingAction", { mode: "coalesce" }) },
  resilience: { label: msg("resilience.addBreaker") },
  "scale-threads": { label: msg("autoscaling.scaleBusy") },
  "add-timeout": {
    label: msg("threads.addTimeout"),
  },
  "free-thread": {
    label: msg("threads.freeAction"),
  },
  revive: { label: msg("trouble.restore"), icon: "play" },
  "restore-boundary": { label: msg("trouble.restore"), icon: "play" },
  "clear-fault": { label: msg("fault.clearAction") },
  "add-consumer": { label: msg("trouble.addConsumer"), icon: "plus" },
  "add-dlq": { label: msg("trouble.addDlq"), icon: "plus" },
  events: { label: msg("trouble.events") },
  inputs: { label: msg("trouble.inputs") },
};

interface TroubleProps {
  trouble: Trouble;
  /**
   * Runs the trouble's action, with the button's words (a fix's toast repeats them) and the code that applies a
   * thread fix, which ships in this chunk; omitted where it can't run.
   */
  onAction?: (action: TroubleAction, label: string, applyFix: ApplyThreadFix) => void;
  onDismiss: () => void;
  /** The callout is on screen with this cause (once per cause). */
  onShown?: (key: string) => void;
  /** Floating over the canvas (top centre). */
  floating?: boolean;
  disabledHint?: string;
}

/**
 * What playback shows going wrong (src/live/observedTrouble.ts): a node down, messages lost, a lag that keeps
 * rising. It comes on its own, with one action, and goes when dismissed or when the trouble ends.
 */
export function TroubleCallout({ trouble, onAction, onDismiss, onShown, floating, disabledHint }: TroubleProps) {
  const [expanded, setExpanded] = useState(false);
  const action = TROUBLE_ACTIONS[trouble.action.kind];
  // In a challenge the way to look closer stays, and the fix is for the person to find.
  const puzzle = inChallenge() && trouble.action.kind !== "events" && trouble.action.kind !== "inputs";
  const label =
    trouble.action.kind === "cache" && trouble.action.step === "stale"
      ? t("cache.staleAction")
      : trouble.action.kind === "restore-boundary"
        ? t("fault.restoreNamed", { label: trouble.action.label })
        : trouble.action.kind === "resilience"
          ? resilienceFixLabel(trouble.action.step)
          : trouble.action.kind === "scale-threads"
            ? (planFixLabel(trouble.action.plan) ?? "")
            : trouble.action.kind === "clear-fault"
              ? trouble.action.version
                ? t("fault.rollBackAction")
                : t("fault.clearAction")
              : action.label();
  // On screen: this cause has had its turn this run (one hidden behind a panel or a presentation hasn't).
  useEffect(() => onShown?.(trouble.key), [onShown, trouble.key]);
  const box = useRef<HTMLDivElement>(null);
  const placement = useFloatingPlacement(box, !!floating, 16);
  // Focus inside the callout when it goes (dismissed, revived, the trouble over) returns to the canvas, never <body>
  // (focus policy row L3).
  const focused = useRef(false);
  const interaction = useInteraction();
  const detail =
    trouble.action.kind === "resilience" && !puzzle
      ? t("resilience.fixDescription", { reason: trouble.detail, changes: resilienceFixDetail(trouble.action.step) })
      : trouble.action.kind === "clear-fault" && trouble.action.version
        ? t("fault.deployCause", { label: trouble.action.version })
        : trouble.detail;
  const id = useId();
  // What the replay showed, and what the change costs: never in a challenge, where that would be the answer.
  const challenge = inChallenge();
  const proof = challenge ? undefined : replayProof(trouble.action);
  const givesUp = !challenge && fixCost(trouble.action);
  const stale = trouble.action.kind === "cache" && trouble.action.step === "stale" && !puzzle;
  const described = [proof && id, (givesUp || stale) && `${id}-cost`].filter(Boolean).join(" ");
  useEffect(() => {
    return () => interaction?.dispatch({ type: "callout.closed", hadFocus: focused.current });
  }, [interaction]);
  return (
    <div
      ref={box}
      className={`cap-callout is-over${floating ? " is-floating is-status-strip" : ""}${placement.compact ? " is-compact" : ""}`}
      style={
        floating && "left" in placement.style
          ? {
              ...placement.style,
              insetBlockStart: placement.below ? "var(--callout-top)" : 16,
              insetInlineEnd: "auto",
              marginInline: 0,
              transform: placement.below ? "none" : "translateX(-50%)",
            }
          : undefined
      }
      data-testid="trouble-callout"
      data-kind={trouble.kind}
      data-expanded={expanded ? "1" : "0"}
      data-node={trouble.node}
      data-below={floating && placement.below ? "" : undefined}
      data-canvas-overlay={floating ? "" : undefined}
      data-editor-overlay
      onFocus={() => (focused.current = true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.current = false;
      }}
    >
      <span className="cap-callout-dot" aria-hidden />
      <button
        className="trouble-expand"
        data-testid="trouble-expand"
        aria-label={trouble.headline}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      />
      <div className="cap-callout-text">
        <strong data-testid="trouble-headline">{trouble.headline}</strong>
        {detail && <span data-testid="trouble-detail">{detail}</span>}
        {proof && (
          <span className="trouble-proof" data-testid="trouble-proof" id={id}>
            {proof}
          </span>
        )}
        {givesUp && (
          <span data-testid="trouble-gives-up" id={`${id}-cost`}>
            {givesUp}
          </span>
        )}
        {stale && (
          <span className="trouble-stale-tradeoff" data-testid="trouble-stale-tradeoff" id={`${id}-cost`}>
            {t("cache.staleTradeoff")}
          </span>
        )}
      </div>
      {onAction && !puzzle && (
        <button
          className="btn cap-callout-apply is-fix"
          onClick={() => onAction(trouble.action, label, applyThreadFix)}
          data-testid="trouble-action"
          data-action={trouble.action.kind}
          aria-describedby={described || undefined}
          disabled={!!disabledHint}
          title={disabledHint}
        >
          {action.icon && <PanelIcon name={action.icon} size={13} />}{" "}
          {trouble.action.kind === "add-consumer" ? <span data-testid="trouble-add-consumer">{label}</span> : label}
        </button>
      )}
      <button
        className="icon-btn cap-callout-close"
        onClick={onDismiss}
        aria-label={t("trouble.dismiss")}
        title={t("trouble.dismiss")}
        data-testid="trouble-dismiss"
      >
        <LiveIcon name="close" size={12} />
      </button>
    </div>
  );
}

/** The replay's result in a sentence: what it measured without the change and with it, or that nothing solved it. */
function replayProof(action: TroubleAction): string | undefined {
  if (action.kind === "events") return action.tried ? t("trouble.noneProven", { count: action.tried }) : undefined;
  const m = action.measured;
  if (!m) return;
  switch (action.kind) {
    case "resilience":
      return t("trouble.provenCalls", { ...m });
    case "cache":
      return t("trouble.provenFetches", { ...m });
    default:
      return m.peak ? t("trouble.provenPeak", { ...m }) : t("trouble.provenWaiting", { ...m });
  }
}

/** What the change gives up. Serving stale copies has its own words, which stay visible in a crowded pane. */
function fixCost(a: TroubleAction): string | undefined {
  const fix =
    a.kind === "resilience" || a.kind === "cache"
      ? a.step
      : a.kind === "scale-threads"
        ? a.plan.kind
        : { "add-timeout": "timeout", "free-thread": "thread" }[a.kind as string];
  return fix && fix !== "stale" ? t("trouble.givesUp", { fix }) : undefined;
}

function resilienceFixLabel(step: import("./resilienceFixPlan").ResilienceStep): string {
  switch (step) {
    case "jitter":
      return t("resilience.fixJitter");
    case "budget":
      return t("resilience.fixBudget");
    case "breaker":
      return t("resilience.addBreaker");
    case "shedding":
      return t("resilience.fixShedding");
    case "attempts":
      return t("resilience.fixAttempts");
  }
}

function resilienceFixDetail(step: import("./resilienceFixPlan").ResilienceStep): string {
  switch (step) {
    case "jitter":
      return t("resilience.fixJitterDetail");
    case "budget":
      return t("resilience.fixBudgetDetail");
    case "breaker":
      return t("resilience.fixBreakerDetail");
    case "shedding":
      return t("resilience.fixSheddingDetail");
    case "attempts":
      return t("resilience.fixAttemptsDetail");
  }
}
