import { memo, useState } from "react";
import type { OutcomeSummary } from "../evidence";

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

function rate(count: number, ms: number) {
  return ms > 0 ? number.format((count * 1000) / ms) : "Unavailable";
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
        Run {side}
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
      <summary data-testid="checks-compare-toggle">Compare runs</summary>
      {picker("A", a)}
      {picker("B", b)}
      {target && (
        <label>
          Destination
          <select
            data-testid="checks-compare-destination"
            value={target.id}
            onChange={(event) => setDestination(event.currentTarget.value)}
          >
            {choices(shared)}
          </select>
        </label>
      )}
      <table aria-label="Completed simulations" aria-live="polite">
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">Run A</th>
            <th scope="col">Run B</th>
          </tr>
        </thead>
        <tbody>
          {row("duration", "Time (s)", number.format(a.playedMs / 1000), number.format(b.playedMs / 1000))}
          {row("scale", "Messages / dot", number.format(a.scale), number.format(b.scale))}
          {row("drops", "Drops at all nodes", number.format(a.dropped), number.format(b.dropped))}
          {row("drop-rate", "Drops at all nodes / s", rate(a.dropped, a.playedMs), rate(b.dropped, b.playedMs))}
          {a.unread !== undefined &&
            b.unread !== undefined &&
            row("unread", "Unread at end", number.format(a.unread), number.format(b.unread))}
          {target &&
            row("processed", "Processed", number.format(target.left.processed), number.format(target.right.processed))}
          {target &&
            row(
              "throughput",
              "Processed / s",
              rate(target.left.processed, a.playedMs),
              rate(target.right.processed, b.playedMs),
            )}
          {latency &&
            row(
              "p95",
              "Approx. p95 latency (ms)",
              number.format(Math.round(latency[0])),
              number.format(Math.round(latency[1])),
            )}
        </tbody>
      </table>
      {a.scale !== b.scale && <div className="checks-failed">Sampling differs and can change the results.</div>}
      <div>
        Rates include idle time. A failed request can count at several nodes and on each retry. Drops include planned
        losses and exclude admission rejections.
      </div>
      {latency && (
        <div data-testid="checks-compare-latency-note">
          About 95% of successful deliveries finished processing here within this time of being sent. Timing includes
          waits and retries but excludes animation travel and unfinished work.
        </div>
      )}
      {!latency && target && (
        <div data-testid="checks-compare-latency-note">
          To compare p95, use an asynchronous path to a non-cache destination with samples covering both runs. Durations
          and messages per dot must match.
        </div>
      )}
      {a.unread !== undefined && <div>Unread counts cover brokers with no reader.</div>}
      {target ? (
        <div>Processed counts work at the selected destination. Retries and redeliveries can count again.</div>
      ) : (
        <div>No shared destination to compare.</div>
      )}
      {(a.moreDestinations > 0 || b.moreDestinations > 0) && (
        <div>Only the first eight eligible destinations per run are compared.</div>
      )}
    </details>
  );
});
