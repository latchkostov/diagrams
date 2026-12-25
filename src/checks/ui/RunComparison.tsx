import { memo, useState } from "react";
import type { OutcomeSummary } from "../evidence";
import { t, useLocale } from "../../i18n";
import { formatNumber } from "../../i18n/number";

const number = { format: (n: number) => formatNumber(n, { maximumFractionDigits: 3 }) };

function rate(count: number, ms: number) {
  return ms > 0 ? number.format((count * 1000) / ms) : t("checksCard.unavailable");
}

function choices(items: { id: string; title: string }[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { title } of items) {
    if (seen.has(title)) repeated.add(title);
    seen.add(title);
  }
  return items.map(({ id, title }) => (
    <option key={id} value={id} dir="auto">
      {repeated.has(title) ? `${title} (${id})` : title}
    </option>
  ));
}

/** Only the completed runs from this pass. Comparing never starts another simulation. */
export const RunComparison = memo(function RunComparison({ runs }: { runs: ReadonlyMap<string, OutcomeSummary> }) {
  useLocale();
  const [pair, setPair] = useState<[string, string]>();
  const [destination, setDestination] = useState<string>();
  const available = [...runs.values()];
  const a = (pair && runs.get(pair[0])) ?? available[0];
  const b = (pair && pair[1] !== a.id && runs.get(pair[1])) || available.find((run) => run.id !== a.id)!;
  const options = choices(available);
  const shared = a.destinations.flatMap((left) => {
    const right = b.destinations.find((d) => d.id === left.id);
    return right ? [{ id: left.id, title: left.label, left, right }] : [];
  });
  const target = shared.find((d) => d.id === destination) ?? shared[0];

  // Compare matching whole-run windows only. A measured zero is still a sample.
  const latency =
    target &&
    a.playedMs > 0 &&
    a.playedMs === b.playedMs &&
    a.scale === b.scale &&
    target.left.p95Ms !== undefined &&
    target.right.p95Ms !== undefined
      ? [target.left.p95Ms, target.right.p95Ms]
      : undefined;

  function picker(side: "A" | "B", run: OutcomeSummary) {
    return (
      <label>
        {side === "A" ? t("checksCard.runA") : t("checksCard.runB")}
        <select
          data-testid={`checks-compare-${side}`}
          value={run.id}
          onChange={(event) => {
            const id = event.currentTarget.value;
            // Choosing the opposite run swaps the pair, including when there are just two runs.
            if (side === "A") setPair([id, id === b.id ? a.id : b.id]);
            else setPair([id === a.id ? b.id : a.id, id]);
          }}
        >
          {options}
        </select>
      </label>
    );
  }

  function row(id: string, title: string, left: string, right: string) {
    return (
      <tr data-testid={`checks-compare-${id}`}>
        <th scope="row">{title}</th>
        <td>{left}</td>
        <td>{right}</td>
      </tr>
    );
  }

  return (
    <details className="checks-expectations checks-compare" data-testid="checks-compare">
      <summary data-testid="checks-compare-toggle">{t("checksCard.compare")}</summary>
      {picker("A", a)}
      {picker("B", b)}
      {target && (
        <label>
          {t("checksCard.destination")}
          <select
            data-testid="checks-compare-destination"
            value={target.id}
            onChange={(event) => setDestination(event.currentTarget.value)}
          >
            {choices(shared)}
          </select>
        </label>
      )}
      <table aria-label={t("checksCard.completed")} aria-live="polite">
        <thead>
          <tr>
            <th scope="col">{t("autoscaling.metric")}</th>
            <th scope="col">{t("checksCard.runA")}</th>
            <th scope="col">{t("checksCard.runB")}</th>
          </tr>
        </thead>
        <tbody>
          {row("duration", t("checksCard.time"), number.format(a.playedMs / 1000), number.format(b.playedMs / 1000))}
          {row("scale", t("checksCard.perDot"), number.format(a.scale), number.format(b.scale))}
          {row("drops", t("checksCard.drops"), number.format(a.dropped), number.format(b.dropped))}
          {row("drop-rate", t("checksCard.dropRate"), rate(a.dropped, a.playedMs), rate(b.dropped, b.playedMs))}
          {a.unread !== undefined &&
            b.unread !== undefined &&
            row("unread", t("checksCard.unread"), number.format(a.unread), number.format(b.unread))}
          {target &&
            row(
              "processed",
              t("hover.processed"),
              number.format(target.left.processed),
              number.format(target.right.processed),
            )}
          {target &&
            row(
              "throughput",
              t("checksCard.processedRate"),
              rate(target.left.processed, a.playedMs),
              rate(target.right.processed, b.playedMs),
            )}
          {latency &&
            row(
              "p95",
              t("checksCard.p95"),
              number.format(Math.round(latency[0])),
              number.format(Math.round(latency[1])),
            )}
        </tbody>
      </table>
      {a.scale !== b.scale && <div className="checks-failed">{t("checksCard.samplingDiffers")}</div>}
      <div>{t("checksCard.ratesNote")}</div>
      {latency && <div data-testid="checks-compare-latency-note">{t("checksCard.latencyNote")}</div>}
      {!latency && target && <div data-testid="checks-compare-latency-note">{t("checksCard.noLatencyNote")}</div>}
      {a.unread !== undefined && <div>{t("checksCard.unreadNote")}</div>}
      {target ? <div>{t("checksCard.processedNote")}</div> : <div>{t("checksCard.noShared")}</div>}
      {(a.moreDestinations > 0 || b.moreDestinations > 0) && <div>{t("checksCard.firstEight")}</div>}
    </details>
  );
});
