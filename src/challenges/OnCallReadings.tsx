import { useMemo, useSyncExternalStore } from "react";
import { t } from "../i18n";
import type { LiveState } from "../live/controller";
import type { DiagramFile } from "../model/types";
import { readings, type Reading } from "./readings";
import type { Played } from "./sealed";

/** Once a second: Live publishes eight times as often, and a number that moves that fast can't be read. */
function everySecond({ controller }: Played) {
  let held: LiveState | undefined;
  return () => {
    const now = controller.getState();
    const second = (s: LiveState) => Math.floor(s.snapshot.time / 1_000);
    if (!held || second(held) !== second(now)) held = now;
    return held;
  };
}

/** The numbers of one component or connection while the system runs. */
export function OnCallReadings({
  played,
  diagram,
  id,
  usual,
}: {
  played: Played;
  diagram: DiagramFile;
  id: string;
  /** What to put beside each number: the same when nothing is wrong. */
  usual?: Record<string, number>;
}) {
  const snapshot = useMemo(() => everySecond(played), [played]);
  const state = useSyncExternalStore(played.controller.subscribe, snapshot);
  return <ReadingList rows={readings(diagram, state, played.crossings, id, usual)} />;
}

export const ReadingList = ({ rows }: { rows: readonly Reading[] }) => (
  <dl className="on-call-readings" aria-label={t("challenge.onCall.numbers")} data-testid="on-call-readings">
    {rows.map(({ key, label, value, usual }) => (
      <div key={key}>
        <dt>{label}</dt>
        {/* "20/s" keeps its order in a right-to-left panel. */}
        <dd dir="auto" data-testid={`on-call-reading-${key}`}>
          {value}
        </dd>
        {usual !== undefined && (
          <dd className="on-call-usual" data-testid={`on-call-usual-${key}`}>
            {t("challenge.own.usual", { value: usual })}
          </dd>
        )}
      </div>
    ))}
  </dl>
);
