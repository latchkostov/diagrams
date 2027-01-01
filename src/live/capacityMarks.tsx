import { t, useLocale } from "../i18n";
import { tRich } from "../i18n/rich";
import { monoCount } from "./heldCount";
import { assignmentLabel } from "../stencils/brokerVocabulary";
import type { BrokerSpec } from "../model/brokers";
import { memo } from "react";
import type { NodeHeat } from "./capacityModel";

// The capacity heat map: a coloured ring around each node, a compact label in the badge slot under
// it ("82% · 4.1k/s of 5k/s"), "3/6 idle" for consumers starved of partitions, and the bottleneck
// callout. Live mode draws these inside NodeBadges; edit mode uses <CapacityLayer> (./CapacityLayer.tsx).

export function CapacityRing({ heat }: { heat: NodeHeat }) {
  if (heat.level === "idle") return null;
  return (
    <div className={`cap-ring is-${heat.level}`} data-testid={`capacity-ring-${heat.id}`} data-level={heat.level} />
  );
}

export function CapacityChip({ heat }: { heat: NodeHeat }) {
  if (heat.level === "idle" || !heat.text) return null;
  return (
    <span
      className={`cap-chip is-${heat.level}`}
      data-testid={`capacity-label-${heat.id}`}
      data-level={heat.level}
      {...(import.meta.env.VITE_E2E === "1"
        ? { "data-utilization": Number.isFinite(heat.utilization) ? heat.utilization.toFixed(3) : "inf" }
        : {})}
      aria-label={t("liveView.heatLevel", { level: heat.level, name: heat.label, text: heat.text })}
    >
      <i aria-hidden />
      <span className="mono">{heat.text}</span>
    </span>
  );
}

/** "3/6 idle", with a hover explanation (the chip takes the pointer; the rest of the layer doesn't). */
export const IdleChip = memo(function IdleChip({
  id,
  idle,
  replicas,
  assignment,
}: {
  id: string;
  idle: number;
  replicas: number;
  assignment?: BrokerSpec;
}) {
  useLocale();
  if (!(idle > 0)) return null;
  return (
    <span className="cap-idle" data-testid={`capacity-idle-${id}`} data-idle={idle}>
      {tRich("liveView.idleCount", { idle, replicas, b: monoCount })}
      <span className="cap-idle-tip" role="tooltip">
        {assignmentLabel(assignment)} · {t("broker.assigned", { active: replicas - idle, configured: replicas })}
      </span>
    </span>
  );
});
