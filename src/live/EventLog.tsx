import { msg, t, useLocale } from "../i18n";
import { useMemo } from "react";
import type { LiveState } from "./controller";
import { useLive } from "./context";
import { LiveIcon } from "./icons";
import { formatScale } from "./format";
import { cacheTraceWords } from "../trace/cacheWords";
import { eventWords } from "./eventWords";

const KIND_LABEL: Record<string, string | (() => string)> = {
  inject: msg("liveView.eventIn"),
  deliver: "→",
  process: "✓",
  fail: "✕",
  retry: "↺",
  deadletter: "DLQ",
  drop: msg("liveView.eventDrop"),
  block: msg("liveView.eventBlocked"),
  fallback: msg("liveView.eventFallback"),
  status: "●",
};
const kindLabel = (kind: string) => {
  const label = KIND_LABEL[kind] ?? kind;
  return typeof label === "string" ? label : label();
};

/** The engine's recent events (newest first), optionally filtered to one node. */
export function EventLog({ state }: { state: LiveState }) {
  const locale = useLocale();
  const ui = useLive();
  const nodeId = ui.events.nodeId;
  const d = ui.controller.currentDiagram;
  const labels = useMemo(() => new Map(d.nodes.map((n) => [n.id, n.label])), [d]);
  const rows = useMemo(() => {
    const list = nodeId ? state.snapshot.events.filter((e) => e.nodeId === nodeId) : state.snapshot.events;
    return list.slice(-120).reverse();
  }, [state.snapshot.events, nodeId]);

  return (
    <aside className="lv-events" data-testid="live-events" data-editor-overlay aria-label={t("liveView.eventLog")}>
      <header>
        <strong>{t("liveView.events")}</strong>
        <label className="lv-select lv-events-filter">
          <span className="sr-only">{t("liveView.eventsFilter")}</span>
          <select
            value={nodeId ?? ""}
            onChange={(e) => ui.showEvents(e.target.value || null)}
            data-testid="live-events-filter"
            name="live-events-filter"
          >
            <option value="">{t("liveView.allNodes")}</option>
            {d.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label || n.id}
              </option>
            ))}
          </select>
          <LiveIcon name="chevron" size={11} />
        </label>
        <button
          className="lv-btn"
          onClick={() => ui.showEvents(nodeId, false)}
          aria-label={t("liveView.closeEvents")}
          data-testid="live-events-close"
        >
          <LiveIcon name="close" size={13} />
        </button>
      </header>
      {state.scale > 1 && (
        <p className="lv-events-scale" data-testid="live-events-scale">
          {t("liveView.eventScale", { count: Math.ceil(state.scale), messages: formatScale(state.scale) })}
        </p>
      )}
      <ol className="mono" data-testid="live-events-list">
        {rows.length === 0 && (
          <li className="lv-events-empty">
            {nodeId ? t("liveView.noEventsAt", { name: labels.get(nodeId) || nodeId }) : t("liveView.noEvents")}
          </li>
        )}
        {rows.map((e, i) => {
          const line = e.cache ? cacheTraceWords(e.cache, e.nodeId, d) : eventWords(e, locale, labels.get(e.nodeId));
          return (
            <li key={`${e.time}-${e.messageId ?? ""}-${e.kind}-${i}`} className={`ev-${e.kind}`} data-node={e.nodeId}>
              <span className="lv-ev-time">{(e.time / 1000).toFixed(2)}</span>
              <span className="lv-ev-kind" data-testid="live-event-kind">
                {e.kind === "reject" ? t("admission.rejected") : kindLabel(e.kind)}
              </span>
              <span className="lv-ev-text">{line}</span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
