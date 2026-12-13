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
    return right ? [{ id: left.id, title: left.label, left: left.processed, right: right.processed }] : [];
  });
  const target = shared.find((d) => d.id === destination) ?? shared[0];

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
          {target && row("processed", "Processed", number.format(target.left), number.format(target.right))}
          {target && row("throughput", "Processed / s", rate(target.left, a.playedMs), rate(target.right, b.playedMs))}
        </tbody>
      </table>
      {a.scale !== b.scale && <div className="checks-failed">Sampling differs and can change the results.</div>}
      <div>
        Rates include idle time. A failed request can count at several nodes and on each retry. Drops include planned
        losses and exclude admission rejections.
      </div>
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
