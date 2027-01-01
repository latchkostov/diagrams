import { ADMISSION_PRESETS, ADMISSION_REVISION } from "../model/admissionPresets";
import type { SimRole } from "../model/types";
import type { ResolvedProps } from "../sim/defaults";
import type { NodeSimProps } from "../sim/types";
import { resolvePreset, type Preset } from "./profiles";

// Where a component's settings come from: the citations and caveats the inspector shows. Kept apart from the presets
// (./profiles.ts) so that playback carries the numbers, not the words.

export type EvidenceClass = "default" | "quota" | "benchmark" | "assumption" | "unverified";
export interface SettingEvidence {
  key: keyof NodeSimProps;
  evidence: EvidenceClass;
  unit?: "msg/s" | "ms" | "slots/replica" | "replicas" | "%" | "connections" | "queries" | "Gbps" | "kB";
  note: string;
  url?: string;
  checked?: string;
}

/** P1 publishes existing lesson assumptions only: no unverified vendor number becomes a default. */
export const PROCESSOR_SOURCES: readonly SettingEvidence[] = (
  [
    ["replicas", "replicas"],
    ["concurrency", "slots/replica"],
    ["latencyMs", "ms"],
    ["failureRate", "%"],
  ] as const
).map(([key, unit]) => ({
  key,
  unit,
  evidence: "assumption",
  note: "Editable lesson value; measure your workload.",
}));

function presetSources({ id }: Preset, stencil: string | undefined): readonly SettingEvidence[] {
  if (Object.hasOwn(ADMISSION_PRESETS, id)) {
    const url =
      id === "lambda-account"
        ? "https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html"
        : id.startsWith("stripe-")
          ? "https://docs.stripe.com/rate-limits"
          : id === "api-gateway-account"
            ? "https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html"
            : undefined;
    return [
      {
        key: "api",
        unit: undefined,
        evidence: url ? "quota" : "assumption",
        checked: ADMISSION_REVISION,
        url,
        note: url
          ? "Account scope; tier, Region and account exceptions apply. Token-bucket burst is a modelling assumption unless documented."
          : "Limits unknown; enter measured or contracted budgets.",
      },
      { key: "latencyMs", unit: "ms", evidence: "assumption", note: "Editable mean duration; measure your workload." },
    ];
  }
  if (id !== "device-size") return PROCESSOR_SOURCES;
  return [
    {
      key: "gbps",
      unit: "Gbps",
      evidence: stencil?.startsWith("generic.") ? "assumption" : "benchmark",
      note: "Existing approximate device size preset; workload conditions apply.",
      url: "docs/research/network-infrastructure.md",
    },
    { key: "latencyMs", unit: "ms", evidence: "assumption", note: "Existing editable transit service time." },
    {
      key: "messageKB",
      unit: "kB",
      evidence: "assumption",
      note: "Average payload used for the throughput conversion.",
    },
  ];
}

/** The evidence for what `resolveProps` made of `authored`. */
export function settingEvidence(
  { profile, device }: Pick<ResolvedProps, "profile" | "device">,
  role: SimRole,
  stencil: string | undefined,
  authored: Record<string, unknown>,
): SettingEvidence[] {
  const preset = profile.preset
    ? resolvePreset(stencil, profile.preset, profile.presetRevision, authored.size)
    : device && resolvePreset(stencil, "device-size", "1", device.size);
  const sources = preset ? presetSources(preset, stencil) : role === "processor" ? PROCESSOR_SOURCES : [];
  return sources.map((source) => ({
    ...source,
    ...(authored[source.key] !== undefined &&
    JSON.stringify(authored[source.key]) !== JSON.stringify(preset?.values[source.key])
      ? { evidence: "assumption" as const, note: "Configured workload assumption." }
      : {}),
  }));
}
