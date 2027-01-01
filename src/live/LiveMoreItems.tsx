import { Icon } from "../components/Icon";
import { usePhone } from "../lib/usePhone";
import { InFlight } from "./InFlight";
import { SPEEDS } from "./controller";
import { formatSpeed } from "./format";
import { useEffect, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { useInteraction, type MenuCloseReason } from "../canvas/interaction";
import { msg, t, useLocale } from "../i18n";
import type { LiveState } from "./controller";
import { useLive, type TraceChoice } from "./context";
import { LiveIcon } from "./icons";
import { PanelIcon } from "./panelIcons";
import { liveMutationGuard } from "./liveActions";
import { preloadSlowMotion } from "./slowmo/door";

const TRACE_CHOICES = [
  ["slowmo", msg("liveView.traceSlowmo")],
  ["next", msg("liveView.traceNext")],
  ["slowest", msg("liveView.traceSlowest")],
  ["deadletter", msg("liveView.traceDeadLettered")],
] as const satisfies readonly (readonly [TraceChoice, () => string])[];

export function LiveMoreItems({
  state,
  close,
  traceOpen,
  setTraceOpen,
}: {
  state: LiveState;
  close(reason: MenuCloseReason): void;
  traceOpen: boolean;
  setTraceOpen: Dispatch<SetStateAction<boolean>>;
}) {
  useLocale();
  const phone = usePhone();
  const interaction = useInteraction();
  const ui = useLive();
  const ai = phone ? ui.action("canvas.ai-panel") : undefined;
  const c = ui.controller;
  const waiting = !!state.run?.waiting;
  const slowStatus = useSyncExternalStore(ui.slowmo.subscribe, ui.slowmo.getState, ui.slowmo.getState).status;
  const slowOn = slowStatus === "on";
  useEffect(preloadSlowMotion, []);
  const mutations = liveMutationGuard(() => ui.slowmo.active);
  const traffic = ui.action("sim.traffic");
  const pick =
    (fn: () => void, keepOpen = false) =>
    () => {
      fn();
      if (!keepOpen) {
        close("pick");
        setTraceOpen(false);
      }
    };
  return (
    <div
      className="lv-more-menu"
      role="menu"
      tabIndex={-1}
      data-testid="live-more-menu"
      onKeyDown={(e) => {
        if (e.target instanceof Element && e.target.closest("select, input, textarea, [contenteditable]")) return;
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        if (items[next]) interaction?.dispatch({ type: "dialog.tab", target: items[next] });
      }}
    >
      {phone && (
        <>
          <button
            role="menuitemcheckbox"
            aria-checked={ui.capacityOpen}
            data-testid="live-capacity"
            onClick={() => {
              ui.openCapacity(!ui.capacityOpen);
              close("pick");
            }}
          >
            <LiveIcon name="gauge" size={14} />
            <span>{t("broker.inputs")}</span>
          </button>
          <InFlight state={state} />
          <label className="lv-select" title={t("liveView.speedHint")}>
            <span>{t("workbench.speed")}</span>
            <select
              data-testid="live-speed"
              value={String(state.speed)}
              onChange={(e) => ui.controller.setSpeed(Number(e.target.value))}
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {formatSpeed(s)}
                </option>
              ))}
            </select>
          </label>
          {ai && (
            <button
              role="menuitem"
              data-testid="live-ai-panel"
              disabled={ai.disabled}
              onClick={() => {
                ai.run?.();
                close("pick");
              }}
            >
              <Icon name="ai" size={14} />
              <span>{ai.label}</span>
            </button>
          )}
        </>
      )}

      <button
        role="menuitemcheckbox"
        aria-checked={state.traffic}
        onClick={pick(() => (traffic ? traffic.run?.() : c.setTraffic(!state.traffic)), true)}
        disabled={traffic?.disabled ?? !mutations.enabled()}
        title={traffic?.hint ?? mutations.hint()}
        data-testid="live-traffic"
      >
        <PanelIcon name="traffic" size={14} />
        <span>{t("liveView.continuousTraffic")}</span>
        <i className={`lv-switch${state.traffic ? " is-on" : ""}`} aria-hidden />
      </button>
      {slowOn ? (
        <button role="menuitem" onClick={pick(() => ui.slowmo.step(1), true)} data-testid="live-step">
          <PanelIcon name="step" size={14} />
          <span>{t("liveView.nextHop")}</span>
          <kbd>→</kbd>
        </button>
      ) : (
        <button
          role="menuitem"
          onClick={pick(() => c.step(), true)}
          disabled={state.needsRestart || waiting || !!state.run?.done || slowStatus === "capturing"}
          data-testid="live-step"
        >
          <PanelIcon name="step" size={14} />
          <span>{t("liveView.stepQuarter")}</span>
        </button>
      )}
      <button
        role="menuitemcheckbox"
        aria-checked={ui.events.open}
        onClick={pick(() => ui.showEvents(ui.events.nodeId, !ui.events.open))}
        data-testid="live-events-toggle"
      >
        <LiveIcon name="events" size={14} />
        <span>{t("liveView.eventLog")}</span>
      </button>
      {/* The same three ways in as the right-click's "Trace a message ▸", unfolded in place. */}
      <button
        role="menuitem"
        aria-expanded={traceOpen}
        onClick={() => setTraceOpen((o) => !o)}
        data-testid="live-trace-message"
      >
        <PanelIcon name="trace" size={14} />
        <span>{t("liveView.traceMessage")}</span>
        <i className={`lv-more-fold${traceOpen ? " is-open" : ""}`} aria-hidden>
          <LiveIcon name="chevron" size={12} />
        </i>
      </button>
      {traceOpen && (
        <div className="lv-more-sub" role="group" aria-label={t("liveView.traceMessage")}>
          {TRACE_CHOICES.map(([which, label]) => (
            <button
              key={which}
              role="menuitem"
              onClick={pick(() => ui.startTrace(which))}
              data-testid={`live-trace-${which}`}
            >
              <span>{label()}</span>
            </button>
          ))}
        </div>
      )}
      <button role="menuitem" onClick={pick(() => ui.openRecord())} data-testid="live-record">
        <PanelIcon name="record" size={14} />
        <span>{t("liveView.recordVideo")}</span>
      </button>
      {ui.canEdit && !ui.presenting && (
        <button
          role="menuitem"
          onClick={pick(() => ui.openPanel(state.simulation ?? undefined))}
          disabled={!mutations.enabled()}
          title={mutations.hint()}
          data-testid="live-edit-sims"
        >
          <PanelIcon name="edit" size={14} />
          <span>{state.simulation ? t("liveView.editSimulation") : t("liveView.simulations")}</span>
        </button>
      )}
      <div className="lv-more-hint">{mutations.hint() ?? t("liveMenu.faultHint")}</div>
    </div>
  );
}
