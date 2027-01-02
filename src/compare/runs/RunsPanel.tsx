import "./runs.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { t, useLocale } from "../../i18n";
import { copyText } from "../../interop/ui/copyText";
import { toast } from "../../interop/ui/toast";
import type { Comparison } from "../compare";
import { runVersions, type RunsEvents } from "./client";
import { isRefused, RUNS, SIDES, trafficKey, trafficsOf, type Side, type Traffic, type Versions } from "./plan";
import { tableOf } from "./table";
import { endText, namesIn, refusalsIn, reportOf, runsMarkdown, trafficName, type Line, type Report } from "./words";

// Compare how they run, in place of the list of differences (docs/research/compare-runs.md). Loaded when it's asked for.

type Ended = Parameters<RunsEvents["end"]>[0];
export type RunsState =
  { status: "running"; done: number; total: number } | { status: "stopped" } | { status: "ended"; end: Ended };

export interface RunsPanelProps {
  comparison: Comparison;
  names: Readonly<Record<Side, string>>;
  /** Tests and the Lab: what plays them. */
  play?: typeof runVersions;
}

const RUNNING: RunsState = { status: "running", done: 0, total: RUNS * SIDES.length };

export function RunsPanel({ comparison, names, play = runVersions }: RunsPanelProps) {
  useLocale();
  const [chosen, setChosen] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<RunsState>(RUNNING);
  const versions = useMemo<Versions>(() => ({ older: comparison.before, newer: comparison.after }), [comparison]);
  const all = useMemo(() => trafficsOf(versions), [versions]);
  const playable = useMemo(() => all.filter((one): one is Traffic => !isRefused(one)), [all]);
  const traffic = playable.find((one) => trafficKey(one) === chosen) ?? playable.at(0);
  const stop = useRef(() => {});

  useEffect(() => {
    if (!traffic) return;
    stop.current = play(versions, traffic.simulation, {
      playing: (done, total) => setState({ status: "running", done, total }),
      end: (end) => setState({ status: "ended", end }),
    });
    return () => stop.current();
  }, [play, versions, traffic, attempt]);

  return (
    <RunsView
      versions={versions}
      names={names}
      all={all}
      traffic={traffic}
      state={state}
      onTraffic={(key) => {
        setState(RUNNING);
        setChosen(key);
      }}
      onCancel={() => {
        stop.current();
        setState({ status: "stopped" });
      }}
      onRun={() => {
        setState(RUNNING);
        setAttempt(attempt + 1);
      }}
    />
  );
}

export interface RunsViewProps {
  versions: Versions;
  names: RunsPanelProps["names"];
  all: ReturnType<typeof trafficsOf>;
  /** None: nothing can be played on both. */
  traffic?: Traffic;
  state: RunsState;
  onTraffic(key: string): void;
  onCancel(): void;
  onRun(): void;
}

export function RunsView({ versions, names, all, traffic, state, onTraffic, onCancel, onRun }: RunsViewProps) {
  useLocale();
  const name = useMemo(() => namesIn(versions), [versions]);
  const report = useMemo(() => {
    if (!traffic || state.status !== "ended" || state.end.end !== "complete") return undefined;
    const table = tableOf(state.end.pairs, traffic.simulation.expectations);
    return table && reportOf(table, state.end.use, traffic, all, name);
  }, [traffic, state, all, name]);
  const playable = all.filter((one): one is Traffic => !isRefused(one));
  const isRunning = !!traffic && state.status === "running";
  const notes = report ? report.notes : isRunning ? [] : refusalsIn(all, name);

  // Cancel gives way to Run again, in the same place, so the keyboard stays on the button.
  const again = !!traffic && !isRunning && !report;
  const status = !traffic
    ? t("compareRuns.nothing")
    : state.status === "running"
      ? t("compareRuns.running", { done: state.done + 1, total: state.total })
      : state.status === "stopped"
        ? t("compareRuns.cancelled")
        : report
          ? report.lead
          : endText(state.end);

  // The button goes when the results come. The keyboard moves on to them, and stays in the dialog.
  const statusLine = useRef<HTMLParagraphElement>(null);
  const before = useRef(!!report);
  const done = !!report;
  useEffect(() => {
    if (done && !before.current && document.activeElement === document.body) statusLine.current?.focus();
    before.current = done;
  }, [done]);

  const copy = async (made: Report, of: Traffic) => {
    if (await copyText(runsMarkdown(made, names, of))) toast.success(t("compareRuns.copied"));
    else toast.error(t("cost.copyFailed"));
  };
  return (
    <>
      <div
        className="cmp-runs"
        data-testid="compare-runs"
        data-status={isRunning ? "running" : report ? "done" : "none"}
      >
        {traffic && playable.length > 1 ? (
          <label className="cmp-runs-traffic">
            <span>{t("compareRuns.traffic")}</span>
            <select
              className="ix-input"
              value={trafficKey(traffic)}
              onChange={(e) => onTraffic(e.target.value)}
              name="compare-runs-traffic"
              data-testid="compare-runs-traffic"
            >
              {playable.map((one) => (
                <option key={trafficKey(one)} value={trafficKey(one)}>
                  {trafficName(one.saved)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          traffic && (
            <p className="cmp-runs-traffic" data-testid="compare-runs-traffic-only">
              <span>{t("compareRuns.traffic")}</span> <strong>{trafficName(traffic.saved)}</strong>
            </p>
          )
        )}
        <div className="cmp-runs-status">
          <p role="status" tabIndex={-1} ref={statusLine} data-testid="compare-runs-status">
            {status}
          </p>
          {(isRunning || again) && (
            <button
              type="button"
              className="btn"
              onClick={isRunning ? onCancel : onRun}
              data-testid={isRunning ? "compare-runs-cancel" : "compare-runs-again"}
            >
              {isRunning ? t("common.cancel") : t("common.tryAgain")}
            </button>
          )}
        </div>
        {report && <Results report={report} />}
        <Notes notes={notes} />
        {report && (
          <details className="cmp-runs-about">
            <summary data-testid="compare-runs-about">{t("compareRuns.about")}</summary>
            {report.about.map((text) => (
              <p key={text}>{text}</p>
            ))}
          </details>
        )}
      </div>
      {report && traffic && (
        <footer className="cmp-foot">
          <div className="cmp-out">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void copy(report, traffic)}
              data-testid="compare-runs-copy"
            >
              {t("compare.copyMarkdown")}
            </button>
          </div>
        </footer>
      )}
    </>
  );
}

function Results({ report }: { report: Report }) {
  return (
    <table className="cmp-runs-table" aria-label={t("compare.runs")} data-testid="compare-runs-table">
      <thead>
        <tr>
          <th scope="col">{t("compareRuns.measured")}</th>
          <th scope="col">{t("compare.older")}</th>
          <th scope="col">{t("compare.newer")}</th>
        </tr>
      </thead>
      <tbody>
        {report.lines.map((line) => (
          <Row key={line.key} line={line} />
        ))}
      </tbody>
      {report.use.length > 0 && (
        <tbody>
          <tr>
            <th scope="rowgroup" colSpan={3} className="cmp-runs-part">
              {t("compareRuns.use")}
            </th>
          </tr>
          {report.use.map((line) => (
            <Row key={line.key} line={line} />
          ))}
        </tbody>
      )}
    </table>
  );
}

const Row = ({ line }: { line: Line }) => (
  <tr data-testid={`compare-runs-row-${line.key}`}>
    <th scope="row">{line.label}</th>
    <td>{line.older}</td>
    <td>{line.newer}</td>
  </tr>
);

function Notes({ notes }: { notes: readonly string[] }) {
  if (!notes.length) return null;
  return (
    <section className="cmp-runs-items" data-testid="compare-runs-notes">
      <h3>{t("compareRuns.notes")}</h3>
      <ul>
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </section>
  );
}
