import type { LiveState } from "./controller";
import { t } from "../i18n";
import { formatCount, formatScale } from "./format";

export function InFlight({ state }: { state: LiveState }) {
  return (
    <span
      className="lv-stat"
      data-testid="live-in-system"
      data-count={state.snapshot.inSystem}
      title={
        state.scale > 1
          ? t("liveView.inSystemScale", { count: Math.ceil(state.scale), scale: formatScale(state.scale) })
          : t("liveView.inSystem")
      }
    >
      {t("hover.inFlight")} <strong>{formatCount(state.snapshot.inSystem)}</strong>
    </span>
  );
}
