import type { CSSProperties } from "react";
import { t, useLocale } from "../../i18n";
import type { SlowSession } from "./session";

/** Replay readouts load on use; play controls, screen-reader captions and Esc stay outside this chunk. */
export function SlowTimeline({ slow, state: s }: { slow: SlowSession; state: ReturnType<SlowSession["getState"]> }) {
  useLocale();
  const script = s.script;
  if (!script) return null;
  const total = Math.max(1, script.duration);
  const pct = (ms: number) => `${((ms / total) * 100).toFixed(3)}%`;
  const seconds = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(2)} s`;
  return (
    <>
      <span
        className="lv-clock mono"
        data-testid="live-clock"
        data-mode="slowmo"
        data-ms={Math.round(s.real)}
        title={t("liveView.journeyTime")}
      >
        {t("liveView.journeyClock", { now: seconds(s.real), total: seconds(script.realTotal) })}
      </span>
      <div
        className="lv-timeline lv-slowmo-timeline"
        data-testid="slowmo-timeline"
        style={{ "--p": pct(s.t) } as CSSProperties}
      >
        <div className="lv-track" aria-hidden>
          <span className="lv-fill" />
        </div>
        {script.stops.map((at) => (
          <span key={at} className="lv-slowmo-tick" style={{ left: pct(at) }} aria-hidden />
        ))}
        <span className="lv-playhead" aria-hidden />
        <input
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round((s.t / total) * 1000)}
          aria-label={t("liveView.slowTime")}
          aria-valuetext={t("liveView.slowTimeValue", { now: seconds(s.real), total: seconds(script.realTotal) })}
          data-testid="slowmo-timeline-input"
          name="slowmo-timeline"
          onChange={(e) => slow.seek((Number(e.target.value) / 1000) * total)}
        />
      </div>
    </>
  );
}
