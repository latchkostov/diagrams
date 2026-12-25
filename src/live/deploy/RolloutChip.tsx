import "../../styles/deploy.css";
import { t, useLocale } from "../../i18n";
import { plainPercent } from "../../i18n/plain";
import type { RolloutReadout } from "../../sim/rollout";

/** Dots drawn at most: with more instances each one stands for several. */
const PIPS = 8;

/** Two versions of a component side by side: a dot for each instance, round and hollow for the old, square and filled
 * for the new, dashed for one that is starting. The words beside them say the same. */
export function RolloutChip({ id, name, rollout: r }: { id: string; name: string; rollout: RolloutReadout }) {
  useLocale();
  const total = r.old + r.fresh;
  const moving = r.endedAt === undefined;
  const share = plainPercent(Math.round(r.share * 100));
  const words = !moving
    ? r.phase === "undone"
      ? t("deploy.chipUndone")
      : r.bad
        ? t("deploy.chipBad")
        : t("deploy.chipOut")
    : r.phase === "undoing"
      ? t("deploy.chipUndoing", { fresh: r.fresh })
      : total
        ? t("deploy.chipInstances", { fresh: r.fresh, total, share })
        : r.starting
          ? t("deploy.chipStarting")
          : t("deploy.chipTraffic", { share });
  const errors =
    r.failed > 0 && t("deploy.chipErrors", { percent: plainPercent(Math.round((r.failed / r.served) * 100)) });
  const status =
    r.phase === "undone"
      ? t("deploy.statusUndone", { name })
      : r.phase === "undoing"
        ? t("deploy.statusUndoing", { name })
        : r.phase === "done"
          ? t("deploy.statusDone", { name })
          : t("deploy.statusOut", { name });
  const all = [
    ...Array.from({ length: r.old }, () => "is-old"),
    ...Array.from({ length: r.fresh }, () => "is-new"),
    ...Array.from({ length: r.starting }, () => "is-starting"),
  ];
  const pips =
    all.length <= PIPS ? all : Array.from({ length: PIPS }, (_, i) => all[Math.floor(((i + 0.5) * all.length) / PIPS)]);
  return (
    <>
      <span
        className={`lv-metric lv-rollout${r.failed > 0 && r.phase !== "undone" ? " is-failover" : ""}`}
        data-testid={`node-rollout-${id}`}
        data-phase={r.phase}
        title={t("deploy.chipServed", { served: Math.round(r.served), failed: Math.round(r.failed) })}
      >
        {moving && pips.length > 0 && (
          <span className="lv-rollout-pips" aria-hidden>
            {pips.map((kind, i) => (
              <i key={i} className={kind} />
            ))}
          </span>
        )}
        {words}
        {errors && ` · ${errors}`}
      </span>
      {/* Said once per change, never with every number. */}
      <span className="sr-only" role="status" data-testid={`node-rollout-status-${id}`}>
        {status}
      </span>
    </>
  );
}
