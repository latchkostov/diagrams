import "../../styles/deploy.css";
import { t, useLocale } from "../../i18n";
import { plainPercent } from "../../i18n/plain";
import type { RolloutReadout } from "../../sim/rollout";

/** Dots drawn at most: with more instances each one stands for several. */
const PIPS = 8;

/** How many of `most` dots each count gets: its share, and one at least for whatever there is. */
function spread(counts: number[], most: number): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total <= most) return counts;
  const dots = counts.map((n) => n && Math.max(1, Math.floor((n * most) / total)));
  const over = (i: number) => dots[i] - (counts[i] * most) / total;
  for (let left = most - dots.reduce((sum, n) => sum + n, 0); left; left -= Math.sign(left)) {
    const from = dots.map((_, i) => i).filter((i) => (left > 0 ? counts[i] : dots[i] > 1));
    dots[from.sort((a, b) => (left > 0 ? over(a) - over(b) : over(b) - over(a)))[0]] += Math.sign(left);
  }
  return dots;
}

/** Two versions of a component side by side: a dot for each instance, round and hollow for the old, square and filled
 * for the new, dashed for one that is starting. The words beside them say the same. */
export function RolloutChip({ id, name, rollout: r }: { id: string; name: string; rollout: RolloutReadout }) {
  useLocale();
  const total = r.old + r.fresh;
  const moving = r.endedAt === undefined;
  const share = plainPercent(Math.round(r.share * 100));
  const words = !moving
    ? r.phase === "undone"
      ? r.cause === "slow"
        ? t("deploy.chipSlow")
        : r.cause
          ? t("deploy.chipStuck")
          : t("deploy.chipUndone")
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
  const status =
    r.phase === "undone"
      ? r.cause === "slow"
        ? t("deploy.statusSlow", { name })
        : r.cause
          ? t("deploy.statusStuck", { name })
          : t("deploy.statusUndone", { name })
      : r.phase === "undoing"
        ? t("deploy.statusUndoing", { name })
        : r.phase === "done"
          ? t("deploy.statusDone", { name })
          : t("deploy.statusOut", { name });
  const pips = spread([r.old, r.fresh, r.starting], PIPS).flatMap((count, i) =>
    Array.from({ length: count }, () => ["is-old", "is-new", "is-starting"][i]),
  );
  return (
    <>
      <span
        className={`lv-metric lv-rollout${r.failed > 0 && r.phase !== "undone" ? " is-failover" : ""}`}
        data-testid={`node-rollout-${id}`}
        data-phase={r.phase}
        title={[
          t("deploy.chipServed", { served: Math.round(r.served), failed: Math.round(r.failed) }),
          ...(r.step ? [t("deploy.chipStep", { at: r.step.at, total: r.step.of })] : []),
        ].join(" ")}
      >
        {moving && pips.length > 0 && (
          <span className="lv-rollout-pips" aria-hidden>
            {pips.map((kind, i) => (
              <i key={i} className={kind} data-testid={`rollout-pip-${kind}`} />
            ))}
          </span>
        )}
        {r.failed > 0
          ? t("deploy.chipErrors", { words, percent: plainPercent(Math.round((r.failed / r.served) * 100)) })
          : words}
      </span>
      {/* Said once per change, never with every number. */}
      <span className="sr-only" role="status" data-testid={`node-rollout-status-${id}`}>
        {status}
      </span>
    </>
  );
}
