import "./runs.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { t, useLocale } from "../../i18n";
import { copyText } from "../../interop/ui/copyText";
import { toast } from "../../interop/ui/toast";
import type { Comparison } from "../compare";
import { runVersions, type RunsEvents } from "./client";
import { judge } from "./judge";
import { isRefused, trafficKey, trafficsOf, type Side, type Traffic, type Versions } from "./plan";
import { endText, namesIn, refusalText, reportOf, runsMarkdown, trafficName, type Line, type Report } from "./words";

// Compare how they run, in place of the list of differences (docs/research/compare-runs.md). Loaded when it's asked for.

type Ended = Parameters<RunsEvents["end"]>[0];
export type RunsState =
  | { status: "running"; done: number; total: number }
  | { status: "stopped"; why: "cancel" | "edit" }
  | { status: "ended"; end: Ended };

export interface RunsPanelProps {
  comparison: Comparison;
  names: Readonly<Record<Side, string>>;
  /** Tests and the Lab: what plays them. */
  play?: typeof runVersions;
}

const RUNNING: RunsState = { status: "running", done: 0, total: 4 };

export function RunsPanel({ comparison, names, play = runVersions }: RunsPanelProps) {
  useLocale();
  // What is played, and what the results are about: the versions as they were when it started.
  const [basis, setBasis] = useState(comparison);
  const [chosen, setChosen] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<RunsState>(RUNNING);
  const versions = useMemo<Versions>(() => ({ older: basis.before, newer: basis.after }), [basis]);
  const all = useMemo(() => trafficsOf(versions), [versions]);
  const playable = useMemo(() => all.filter((one): one is Traffic => !isRefused(one)), [all]);
  const traffic = playable.find((one) => trafficKey(one) === chosen) ?? playable.at(0);
  const changed = comparison !== basis;
  const stop = useRef(() => {});

  useEffect(() => {
    if (!traffic || changed) return;
    stop.current = play(versions, traffic.simulation, {
      playing: (done, total) => setState({ status: "running", done, total }),
      end: (end) => setState({ status: "ended", end }),
    });
    return () => stop.current();
  }, [play, versions, traffic, changed, attempt]);

  const shown: RunsState = changed ? { status: "stopped", why: "edit" } : state;
  return (
    <RunsView
      versions={versions}
      names={names}
      all={all}
      traffic={traffic}
      state={shown}
      guessed={basis.guessed > 0}
      onTraffic={(key) => {
        setState(RUNNING);
        setChosen(key);
      }}
      onCancel={() => {
        stop.current();
        setState({ status: "stopped", why: "cancel" });
      }}
      onRun={() => {
        setState(RUNNING);
        setBasis(comparison);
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
  guessed: boolean;
  onTraffic(key: string): void;
  onCancel(): void;
  onRun(): void;
}

export function RunsView({ versions, names, all, traffic, state, guessed, onTraffic, onCancel, onRun }: RunsViewProps) {
  useLocale();
  const name = useMemo(() => namesIn(versions), [versions]);
  const result = useMemo(() => {
    if (!traffic || state.status !== "ended" || state.end.end !== "complete") return undefined;
    return { judged: judge(state.end.pairs, traffic.simulation.expectations), use: state.end.use };
  }, [traffic, state]);
  const report = traffic && result?.judged && reportOf(result.judged, result.use, traffic, name, guessed);
  const playable = all.filter((one): one is Traffic => !isRefused(one));
  const refused = all.filter(isRefused);
  const running = !!traffic && state.status === "running";

  // Cancel gives way to Run again, in the same place, so the keyboard stays on the button.
  const again = !!traffic && !running && !report;
  const status = !traffic
    ? t("compareRuns.nothing")
    : state.status === "running"
      ? t("compareRuns.running", { done: state.done + 1, total: state.total })
      : state.status === "stopped"
        ? state.why === "edit"
          ? t("compareRuns.edited")
          : t("compareRuns.cancelled")
        : report
          ? report.lead
          : endText(state.end.end === "complete" ? { end: "uneven" } : state.end);

  const copy = async (made: Report, of: Traffic) => {
    if (await copyText(runsMarkdown(made, names, of))) toast.success(t("compareRuns.copied"));
    else toast.error(t("compare.copyFailed"));
  };
  return (
    <>
      <div className="cmp-runs" data-testid="compare-runs" data-status={running ? "running" : report ? "done" : "none"}>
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
              {t("compareRuns.trafficLine", { traffic: trafficName(traffic.saved) })}
            </p>
          )
        )}
        <div className="cmp-runs-status">
          <p role="status" data-testid="compare-runs-status">
            {status}
          </p>
          {(running || again) && (
            <button
              type="button"
              className="btn"
              onClick={running ? onCancel : onRun}
              data-testid={running ? "compare-runs-cancel" : "compare-runs-again"}
            >
              {running ? t("common.cancel") : t("compareRuns.again")}
            </button>
          )}
        </div>
        {report && <Results report={report} />}
        {(report || !traffic || refused.length > 0) && !running && (
          <Items
            heading={t("compareRuns.missing")}
            items={[...(report?.missing ?? []), ...refused.map((one) => refusalText(one, name))]}
            testId="compare-runs-missing"
          />
        )}
        {report && (
          <details className="cmp-runs-about">
            <summary data-testid="compare-runs-about">{t("compareRuns.about")}</summary>
            <p>{t("compareRuns.aboutSame")}</p>
            <p>{t("compareRuns.aboutShort")}</p>
            {report.lines.some((l) => l.key.startsWith("p")) && <p>{t("compareRuns.aboutTimes")}</p>}
            {report.use.length > 0 && <p>{t("compareRuns.aboutUse")}</p>}
            <p>{t("compareRuns.aboutNotReal")}</p>
          </details>
        )}
      </div>
      {report && (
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
    <>
      <table className="cmp-runs-table" data-testid="compare-runs-table">
        <caption className="sr-only">{t("compareRuns.caption")}</caption>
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
      <Items heading={t("compareRuns.remarks")} items={report.remarks} testId="compare-runs-remarks" />
    </>
  );
}

const SIGNS = { better: "✓", worse: "!", same: "=", unclear: "?" } as const;

function Row({ line }: { line: Line }) {
  return (
    <tr data-testid={`compare-runs-row-${line.key}`} data-verdict={line.tone}>
      <th scope="row">
        {line.label}
        {line.verdict && (
          <span className="cmp-runs-verdict">
            <span aria-hidden="true">{SIGNS[line.tone!]}</span> {line.verdict}
          </span>
        )}
        {line.note && <small>{line.note}</small>}
      </th>
      <td>{line.older}</td>
      <td>{line.newer}</td>
    </tr>
  );
}

function Items({ heading, items, testId }: { heading: string; items: readonly string[]; testId: string }) {
  if (!items.length) return null;
  return (
    <section className="cmp-runs-items" data-testid={testId}>
      <h3>{heading}</h3>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
