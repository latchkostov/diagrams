import type { ReactNode } from "react";
import { RequestGroup } from "./RequestGroup";
import { Field, Segmented } from "./fields";
import { SimInput } from "./SimulationFields";
import { SIM_LIMITS } from "../../model/simLimits";
import { FALLBACK_LATENCY_MS } from "../../sim/fallback";
import { t } from "../../i18n";
import type { FallbackPolicy } from "../../model/admission";

/** One switch, and its time once it's on. Ships with Request fields, like the breaker beside it. */
export function FallbackFields({
  fallback,
  origin,
  set,
}: {
  fallback?: FallbackPolicy | null;
  origin?: ReactNode;
  set: (fallback: FallbackPolicy | null) => void;
}) {
  return (
    <RequestGroup name="fallback" title={t("fallback.title")} description={t("fallback.hint")} origin={origin}>
      <Field group label={t("fallback.title")} hint={t("fallback.hint")}>
        <Segmented
          testId="inspector-field-fallback"
          label={t("fallback.title")}
          value={fallback ? "on" : "off"}
          options={[
            { value: "off", label: t("resilience.off") },
            { value: "on", label: t("resilience.on") },
          ]}
          onChange={(value) => set(value === "on" ? (fallback ?? {}) : null)}
        />
      </Field>
      {fallback && (
        <SimInput
          visibleHint
          name="fallback-latencyMs"
          integer
          field={{
            label: t("fallback.latency"),
            kind: "number",
            unit: "ms",
            min: 0,
            max: SIM_LIMITS.timeMs,
            step: 1,
            placeholder: String(FALLBACK_LATENCY_MS),
            hint: t("fallback.latencyHint"),
          }}
          value={fallback.latencyMs}
          onChange={(v) => {
            if (v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= SIM_LIMITS.timeMs))
              set({ ...fallback, latencyMs: v as number | undefined });
          }}
        />
      )}
    </RequestGroup>
  );
}
