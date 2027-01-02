import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { t, useLocale } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { lazyComponent } from "../lib/lazyLoad";
import { isolate } from "../live/bidi";
import { compareVersions, countEntries, withoutMoves } from "./compare";
import { CompareFrame } from "./CompareFrame";
import { countWords, groupByKind } from "./exportText";
import type { VersionPair } from "./request";
import type { RunsPanelProps } from "./runs/RunsPanel";
import { StatusBadge } from "./StatusBadge";

/** Compare how they run: its panel, the worker and their words load when it's asked for. */
const RunsPanel = lazyComponent<RunsPanelProps>(
  () =>
    withCatalogs(
      ["compareRuns", "simulation"],
      import("./runs/RunsPanel").then((m) => m.RunsPanel),
    ),
  (_props, { failed, retry }) => (
    <p className="cmp-list" role={failed ? "alert" : "status"} data-testid="compare-runs-loading">
      {failed ? t("fileDialog.loadFailed") : t("compare.runsLoading")}{" "}
      {failed && (
        <button type="button" className="btn" onClick={retry} data-testid="compare-runs-retry">
          {t("common.retry")}
        </button>
      )}
    </p>
  ),
);

export interface CompareViewProps {
  pair: VersionPair;
  onSwap(): void;
  /** Back to choosing what to compare with (missing when it was opened for two given versions). */
  onAnother?: () => void;
  anotherLabel?: string;
  /** What can be done with the older version (the version history's Restore), and why it wasn't. */
  actions?: ReactNode;
  problem?: string;
  onClose(): void;
}

/** Two versions of a diagram: what differs, drawn together and as a list. */
export function CompareView({ pair, onSwap, onAnother, anotherLabel, actions, problem, onClose }: CompareViewProps) {
  useLocale();
  const id = useId();
  const [guess, setGuess] = useState(true);
  const [moves, setMoves] = useState(false);
  const [runs, setRuns] = useState(false);
  /** Swapped, the older version is the other one: what was played says nothing about that. */
  const [swaps, setSwaps] = useState(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  // The button moves up or down as the rest comes and goes. The keyboard stays on it.
  useEffect(() => {
    if (toggled.current) toggle.current?.focus();
  }, [runs]);
  const older = pair.older.diagram;
  const newer = pair.newer.diagram;
  const comparison = useMemo(() => compareVersions(older, newer, guess), [older, newer, guess]);
  // How many a guess would pair, kept while guessing is off so the switch can be turned on again.
  const guessed = useMemo(
    () => (guess ? comparison.guessed : compareVersions(older, newer).guessed),
    [guess, comparison, older, newer],
  );
  const total = useMemo(() => countEntries(comparison.entries), [comparison]);
  const groups = useMemo(
    () => groupByKind(moves ? comparison.entries : withoutMoves(comparison.entries)),
    [comparison, moves],
  );
  const names = { older: pair.older.name, newer: pair.newer.name };
  const counts = countWords(moves ? total : { ...total, moved: 0 });
  return (
    <CompareFrame
      title={t("file.compareTitle")}
      problem={problem}
      comparison={comparison}
      groups={groups}
      names={names}
      canvasLabel={t("compare.canvas")}
      onClose={onClose}
      head={
        <>
          <div className="cmp-versions">
            <p data-testid="compare-older">
              <span>{t("compare.older")}</span> <b title={names.older}>{isolate(names.older)}</b>
            </p>
            <button
              type="button"
              className="icon-btn cmp-swap"
              onClick={() => {
                setSwaps(swaps + 1);
                onSwap();
              }}
              aria-label={t("compare.swap")}
              title={t("compare.swap")}
              data-testid="compare-swap"
            >
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2.5 5.5h10M9.5 2.5l3 3-3 3M13.5 10.5h-10M6.5 7.5l-3 3 3 3" />
              </svg>
            </button>
            <p data-testid="compare-newer">
              <span>{t("compare.newer")}</span> <b title={names.newer}>{isolate(names.newer)}</b>
            </p>
          </div>
          {onAnother && (
            <button type="button" className="btn cmp-another" onClick={onAnother} data-testid="compare-another">
              {anotherLabel ?? t("compare.another")}
            </button>
          )}
          {actions && <div className="cmp-actions">{actions}</div>}
        </>
      }
      panel={runs ? <RunsPanel key={swaps} comparison={comparison} names={names} /> : undefined}
      summary={
        <>
          <button
            ref={toggle}
            type="button"
            className="btn cmp-runs-open"
            title={runs ? undefined : t("compare.runsHint")}
            onPointerEnter={RunsPanel.preload}
            onClick={() => {
              toggled.current = true;
              setRuns(!runs);
            }}
            data-testid={runs ? "compare-runs-back" : "compare-runs-open"}
          >
            {runs ? t("compare.runsBack") : t("compare.runs")}
          </button>
          {!runs && counts.length > 0 && (
            <p className="cmp-counts" data-testid="compare-counts">
              {counts.map(({ status, text }) => (
                <span key={status} data-testid={`compare-count-${status}`}>
                  <StatusBadge status={status} /> {text}
                </span>
              ))}
            </p>
          )}
          {!runs && !groups.length && (
            <div className="cmp-same" data-testid="compare-same">
              <h3>{total.moved ? t("compare.onlyMoves") : t("compare.same")}</h3>
              <p>{total.moved ? t("compare.onlyMovesDesc", { count: total.moved }) : t("compare.sameDesc")}</p>
            </div>
          )}
          {!runs && total.moved > 0 && (
            <label className="cmp-option" title={t("compare.showMovesHint")}>
              <input
                type="checkbox"
                role="switch"
                checked={moves}
                onChange={(e) => setMoves(e.target.checked)}
                data-testid="compare-moves"
              />
              <span>{t("compare.showMoves", { count: total.moved })}</span>
            </label>
          )}
          {!runs && guessed > 0 && (
            <label className="cmp-option">
              <input
                type="checkbox"
                role="switch"
                checked={guess}
                onChange={(e) => setGuess(e.target.checked)}
                aria-describedby={`${id}-guess`}
                data-testid="compare-guess"
              />
              <span>
                {t("compare.guess", { count: guessed })}
                <small id={`${id}-guess`}>{t("compare.guessHint")}</small>
              </span>
            </label>
          )}
        </>
      }
    />
  );
}
