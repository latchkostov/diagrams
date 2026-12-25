import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { t } from "../i18n";
import { formatBytes, formatDuration, formatList, formatNumber, formatPercent } from "../i18n/format";
import { notify } from "../interop/ui/toast";
import { isolate } from "../live/bidi";
import type { DiagramFile, Simulation } from "../model/types";
import { paletteHost } from "../palette/host";
import { cleanText } from "../report/clean";
import { adoptable, type Adoption, type Change, type NotAdopted } from "./adopt";
import {
  compare,
  isAboutOthers,
  type CheckResult,
  type Comparison as Compared,
  type Finding,
  type Pair,
  type Row,
} from "./compare";
import type { LoadPlan } from "./plan";
import { withoutFaults } from "./faults";
import type { Played } from "./play";
import type { playPlanned } from "./playClient";
import { MAX_RESULTS_BYTES, readResultsFile, ResultsError, type Results, type ResultsProblem } from "./results";
import { rateWords, unseenWords } from "./words";

interface Props {
  diagram: DiagramFile;
  simulation: Simulation;
  simulations: readonly Simulation[];
  plan: LoadPlan;
  file?: File;
  /** What the script calls its results. */
  fileName: string;
  /** A file is being dragged over the page. */
  over: boolean;
  onChoose: () => void;
  onSimulation: (id: string) => void;
  onAdopted: (diagram: DiagramFile) => void;
  play: typeof playPlanned;
}

/** The second half of the dialog: the results file, and the simulation played again beside it. */
export function Comparison(props: Props) {
  const { file, over, onChoose, onSimulation, simulations, simulation } = props;
  const [read, setRead] = useState<{ file: File; results: Results | ResultsProblem } | null>(null);
  useEffect(() => {
    if (!file) return;
    let wanted = true;
    readResultsFile(file).then(
      (results) => {
        if (!wanted) return;
        setRead({ file, results });
        // The file knows which simulation it is about.
        const id = results.own?.simulation.id;
        if (id !== undefined && simulations.some((s) => s.id === id)) onSimulation(id);
      },
      (error: unknown) =>
        wanted && setRead({ file, results: error instanceof ResultsError ? error.problem : "unreadable" }),
    );
    return () => {
      wanted = false;
    };
    // The simulations are looked at once, when the file has been read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  const results = read && read.file === file ? read.results : null;

  if (file && !results)
    return (
      <p className="lt-text" role="status">
        {t("loadTest.reading")}
      </p>
    );
  if (!results || typeof results === "string")
    return (
      <>
        {results && (
          <p className="ix-error" role="alert" data-testid="load-test-problem">
            {problemWords(results)}
          </p>
        )}
        <div className={over ? "lt-pick is-over" : "lt-pick"} data-testid="load-test-pick">
          <button type="button" className="btn btn-primary" onClick={onChoose} data-testid="load-test-choose">
            {t("loadTest.choose")}
          </button>
          <p>{t("loadTest.dropHint", { file: isolate(props.fileName) })}</p>
          <p>{t("loadTest.otherFiles")}</p>
          <p>{t("loadTest.onDevice")}</p>
        </div>
      </>
    );
  const own = results.own;
  const title = own && isolate(own.simulation.title || own.simulation.id);
  const other =
    own && own.simulation.id !== simulation.id
      ? simulations.some((s) => s.id === own.simulation.id)
        ? t("loadTest.anotherSimulation", { title: title! })
        : t("loadTest.otherSimulation", { title: title! })
      : isAboutOthers(props.plan, results)
        ? t("loadTest.otherDiagram")
        : undefined;
  return (
    <div className={over ? "lt-results is-over" : "lt-results"}>
      <div className="lt-file">
        <span className="lt-text" dir="auto" data-testid="load-test-file-name">
          {cleanText(file!.name)}
        </span>
        <button type="button" className="btn" onClick={onChoose} data-testid="load-test-another">
          {t("loadTest.another")}
        </button>
      </div>
      {other ? (
        <p className="ix-error" role="alert" data-testid="load-test-other-simulation">
          {other}
        </p>
      ) : (
        <Played key={simulation.id} {...props} results={results} />
      )}
    </div>
  );
}

function problemWords(problem: ResultsProblem): string {
  switch (problem) {
    case "tooBig":
      return t("loadTest.problem.tooBig", { size: formatBytes(MAX_RESULTS_BYTES) });
    case "unreadable":
      return t("loadTest.problem.unreadable");
    case "notJson":
      return t("loadTest.problem.notJson");
    case "stream":
      return t("loadTest.problem.stream");
    case "notK6":
      return t("loadTest.problem.notK6");
    case "noRequests":
      return t("loadTest.problem.noRequests");
  }
}

function Played({ diagram, simulation, plan, results, play, onAdopted }: Props & { results: Results }) {
  const hasFaults = plan.notes.some((n) => n.kind === "step");
  const [faults, setFaults] = useState(false);
  const [tries, setTries] = useState(0);
  const played = useMemo(() => (faults ? simulation : withoutFaults(simulation)), [faults, simulation]);
  const [run, setRun] = useState<{ of: Simulation; diagram: DiagramFile; played: Played | "failed" } | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    const done = (result: Played | "failed") => {
      if (!stop.signal.aborted) setRun({ of: played, diagram, played: result });
    };
    try {
      play(diagram, played, stop.signal).then(done, () => done("failed"));
    } catch {
      queueMicrotask(() => done("failed"));
    }
    return () => stop.abort();
  }, [diagram, played, play, tries]);
  const planned = run && run.of === played && run.diagram === diagram ? run.played : null;
  const compared = useMemo(
    () => (planned && planned !== "failed" ? compare(plan, results, planned) : null),
    [plan, results, planned],
  );
  const adoption = useMemo(
    () => (planned && planned !== "failed" ? adoptable(diagram, simulation, plan, results, planned) : null),
    [diagram, simulation, plan, results, planned],
  );

  const checkbox = hasFaults && (
    <label className="ix-check">
      <input
        type="checkbox"
        checked={faults}
        onChange={(e) => setFaults(e.currentTarget.checked)}
        data-testid="load-test-faults"
      />
      {t("loadTest.faultsToo")}
    </label>
  );
  if (planned === "failed")
    return (
      <>
        <p className="ix-error" role="alert" data-testid="load-test-play-failed">
          {t("loadTest.playFailed")}
        </p>
        {checkbox}
        <button
          type="button"
          className="btn lt-start"
          onClick={() => {
            setRun(null);
            setTries((n) => n + 1);
          }}
          data-testid="load-test-try-again"
        >
          {t("loadTest.tryAgain")}
        </button>
      </>
    );
  const decided = compared?.checks.filter((c) => c.measured) ?? [];
  return (
    <>
      <p
        className={compared ? "sr-only" : "lt-text"}
        role="status"
        data-testid="load-test-status"
        data-ready={!!compared}
      >
        {compared
          ? t("loadTest.ready", {
              total: decided.length,
              passed: decided.filter((c) => c.measured === "pass").length,
            })
          : t("loadTest.playing")}
      </p>
      {checkbox}
      {compared && adoption && (
        <Results compared={compared} adoption={adoption} diagram={diagram} onAdopted={onAdopted} />
      )}
    </>
  );
}

function Results({
  compared,
  adoption,
  diagram,
  onAdopted,
}: {
  compared: Compared;
  adoption: ReturnType<typeof adoptable>;
  diagram: DiagramFile;
  onAdopted: (diagram: DiagramFile) => void;
}) {
  const { match, rows, totalsOnly, checks, findings } = compared;
  return (
    <>
      {match !== "same" && (
        <p className="lt-note" data-testid="load-test-match">
          {totalsOnly
            ? t("loadTest.totalsOnly")
            : match === "changed"
              ? t("loadTest.changed")
              : t("loadTest.unknownFile")}
        </p>
      )}
      {!totalsOnly && rows.map((row) => <Source key={row.tag} row={row} />)}
      {findings.length > 0 && (
        <section className="lt-section" data-testid="load-test-findings">
          <h3>{t("loadTest.explains")}</h3>
          <ul>
            {findings.map((f, i) => (
              <li key={i} data-testid={`load-test-finding-${f.kind}`}>
                {findingWords(f)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {checks.length > 0 && <Checks checks={checks} />}
      <Adopt adoption={adoption} diagram={diagram} onAdopted={onAdopted} />
    </>
  );
}

const DASH = "–";
const signed = (options: Intl.NumberFormatOptions) => ({ signDisplay: "exceptZero", ...options }) as const;
const time = (ms: number | undefined) => (ms === undefined ? DASH : formatDuration(ms));
const rate = (n: number | undefined) =>
  n === undefined ? DASH : formatNumber(n, { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 });
const percent = (n: number | undefined) => (n === undefined ? DASH : formatPercent(n, n > 0 && n < 0.1 ? 1 : 0));

function differenceWords(pair: Pair, kind: "time" | "rate" | "errors"): string {
  if (!pair.difference) return DASH;
  if (pair.difference === "same") return t("loadTest.same");
  const by = pair.measured! - pair.planned!;
  if (kind === "errors")
    return t("loadTest.points", { points: formatNumber(by * 100, signed({ maximumFractionDigits: 1 })) });
  // Nothing planned has no percentage.
  if (kind === "rate" && !(pair.planned! > 0))
    return t("cache.perSecond", { rate: formatNumber(by, signed({ maximumFractionDigits: 2 })) });
  if (kind === "rate" || pair.planned! >= 1000)
    return formatNumber(by / pair.planned!, signed({ style: "percent", maximumFractionDigits: 0 }));
  return formatNumber(
    by,
    signed({ style: "unit", unit: "millisecond", unitDisplay: "short", maximumFractionDigits: 0 }),
  );
}

function Source({ row }: { row: Row }) {
  const lines: [
    id: string,
    name: string,
    pair: Pair,
    words: (n: number | undefined) => string,
    kind: "time" | "rate" | "errors",
  ][] = [
    ["rate", t("loadTest.rate"), row.rate, rate, "rate"],
    ["p50", t("loadTest.p50"), row.p50, time, "time"],
    ["p95", t("loadTest.p95"), row.p95, time, "time"],
    ["errors", t("loadTest.errors"), row.errors, percent, "errors"],
  ];
  return (
    <section className="lt-section" data-testid={`load-test-source-${row.tag}`}>
      <table className="lt-table">
        <caption>
          <bdi>{row.label}</bdi>
        </caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">{t("loadTest.measure")}</span>
            </th>
            <th scope="col">{t("loadTest.planned")}</th>
            <th scope="col">{t("loadTest.measured")}</th>
            <th scope="col">{t("loadTest.difference")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(([id, name, pair, words, kind]) => (
            <tr key={id} data-testid={`load-test-${row.tag}-${id}`} data-difference={pair.difference}>
              <th scope="row">{name}</th>
              <td>{words(pair.planned)}</td>
              <td>{words(pair.measured)}</td>
              <td className={pair.difference && pair.difference !== "same" ? "is-off" : undefined}>
                {differenceWords(pair, kind)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {row.requests.length > 0 && (
        <details>
          <summary data-testid={`load-test-${row.tag}-requests`}>{t("loadTest.byRequest")}</summary>
          <div className="lt-scroll">
            <table className="lt-table lt-requests">
              <thead>
                <tr>
                  <th scope="col">{t("loadTest.request")}</th>
                  <th scope="col">{t("loadTest.rate")}</th>
                  <th scope="col">{t("loadTest.p50")}</th>
                  <th scope="col">{t("loadTest.p95")}</th>
                  <th scope="col">{t("loadTest.errors")}</th>
                </tr>
              </thead>
              <tbody>
                {row.requests.map((r) => (
                  <tr key={r.tag} data-testid={`load-test-request-${r.tag}`}>
                    <th scope="row">
                      <bdi dir="ltr">{r.label}</bdi>
                    </th>
                    <td>{rate(r.rate.measured)}</td>
                    <td>{time(r.p50.measured)}</td>
                    <td>{time(r.p95.measured)}</td>
                    <td>{percent(r.errors.measured)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

function valueWords({ seen, value }: CheckResult): string {
  if (seen === "p95" || seen === "p50") return formatDuration(value!);
  return seen === "rate" ? rateWords(value!) : formatNumber(value!);
}

function Checks({ checks }: { checks: CheckResult[] }) {
  const verdict = (v: "pass" | "fail") => (v === "pass" ? t("loadTest.passed") : t("loadTest.missed"));
  return (
    <section className="lt-section">
      <table className="lt-table lt-checks" data-testid="load-test-checks">
        <caption>{t("loadTest.expectations")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("loadTest.expectation")}</th>
            <th scope="col">{t("loadTest.planned")}</th>
            <th scope="col">{t("loadTest.measured")}</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((c, i) => (
            <tr
              key={i}
              data-testid={`load-test-check-${i}`}
              data-measured={c.measured ?? "none"}
              data-planned={c.planned}
            >
              <th scope="row">
                <bdi>{cleanText(c.expectation.label)}</bdi>
              </th>
              <td className={c.planned && `is-${c.planned}`}>
                {c.planned ? verdict(c.planned) : t("loadTest.notDecided")}
              </td>
              <td className={c.measured && `is-${c.measured}`}>
                {c.measured
                  ? t("loadTest.resultValue", { result: verdict(c.measured), value: isolate(valueWords(c)) })
                  : c.why === "file"
                    ? t("loadTest.unseen.file")
                    : unseenWords(c.why!)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function findingWords(f: Finding): string {
  switch (f.kind) {
    case "cutShort":
      return t("loadTest.finding.cutShort", { ran: formatDuration(f.ranMs), planned: formatDuration(f.plannedMs) });
    case "notSent":
      return t("loadTest.finding.notSent", { count: f.count });
    case "fewer":
      return t("loadTest.finding.fewer", { source: isolate(f.source) });
    case "slower":
      return t("loadTest.finding.slower", { source: isolate(f.source) });
    case "tail":
      return t("loadTest.finding.tail", { source: isolate(f.source) });
    case "faster":
      return t("loadTest.finding.faster", { source: isolate(f.source) });
    case "quickErrors":
      return t("loadTest.finding.quickErrors", { source: isolate(f.source) });
    case "moreErrors":
      return t("loadTest.finding.moreErrors", { source: isolate(f.source) });
    case "fewerErrors":
      return t("loadTest.finding.fewerErrors", { source: isolate(f.source) });
    case "notAccepted":
      return t("loadTest.finding.notAccepted", { count: f.count });
    case "refused":
      return t("loadTest.finding.refused", { count: f.count });
    case "failed":
      return t("loadTest.finding.failed", { count: f.count });
    case "timedOut":
      return t("loadTest.finding.timedOut", { count: f.count });
    case "fewAnswers":
      return t("loadTest.finding.fewAnswers", { source: isolate(f.source) });
    case "partly":
      return t("loadTest.finding.partly", { source: isolate(f.source) });
    case "noTimes":
      return t("loadTest.finding.noTimes");
    case "same":
      return t("loadTest.finding.same");
  }
}

function changeWords({ setting, from, to }: Change): string {
  const [name, words] =
    setting === "latencyMs"
      ? [t("loadTest.latency"), formatDuration]
      : [setting === "jitter" ? t("loadTest.jitter") : t("loadTest.failureRate"), (n: number) => formatPercent(n, 1)];
  return from === undefined
    ? t("loadTest.changeNew", { setting: name, to: isolate(words(to)) })
    : t("loadTest.change", { setting: name, from: isolate(words(from)), to: isolate(words(to)) });
}

function notAdoptedWords(why: NotAdopted, names: string): string {
  switch (why) {
    case "behind":
      return t("loadTest.notAdopted.behind", { names });
    case "settings":
      return t("loadTest.notAdopted.settings", { names });
    case "few":
      return t("loadTest.notAdopted.few", { names });
    case "waits":
      return t("loadTest.notAdopted.waits", { names });
    case "mixed":
      return t("loadTest.notAdopted.mixed", { names });
    case "file":
      return t("loadTest.notAdopted.file", { names });
    case "changed":
      return t("loadTest.notAdopted.changed", { names });
  }
}

/** Writes the settings into the open diagram as one undo step. False when there's none, or it refused. */
function apply(adoptions: Adoption[], diagram: DiagramFile): DiagramFile | null {
  const canvas = paletteHost.get().canvas;
  if (!canvas) return null;
  const changes = new Map(adoptions.map((a) => [a.node, Object.fromEntries(a.changes.map((c) => [c.setting, c.to]))]));
  // Flushed, because the editor's diagram is the one it last drew.
  flushSync(() => canvas.editor.setNodesProps([...changes.keys()], (_, id) => changes.get(id) ?? {}));
  const now = canvas.editor.getDiagram();
  const took = [...changes].every(([id, patch]) => {
    const props = now.nodes.find((n) => n.id === id)?.props;
    return Object.entries(patch).every(([key, value]) => props?.[key] === value);
  });
  return took && now !== diagram ? now : null;
}

function Adopt({
  adoption: { adoptions, refused },
  diagram,
  onAdopted,
}: {
  adoption: ReturnType<typeof adoptable>;
  diagram: DiagramFile;
  onAdopted: (diagram: DiagramFile) => void;
}) {
  const reasons = new Map<NotAdopted, string[]>();
  for (const r of refused) reasons.set(r.why, [...(reasons.get(r.why) ?? []), isolate(r.label)]);
  const count = adoptions.reduce((sum, a) => sum + a.changes.length, 0);
  if (!adoptions.length && !refused.length) return null;
  return (
    <section className="lt-section" data-testid="load-test-adopt">
      <h3>{t("loadTest.adopt")}</h3>
      {adoptions.length > 0 && (
        <>
          <p className="lt-text">{t("loadTest.adoptHelp")}</p>
          <dl className="lt-changes">
            {adoptions.map((a) => (
              <div key={a.node}>
                <dt>
                  <bdi>{a.label}</bdi>
                </dt>
                {a.changes.map((c) => (
                  <dd key={c.setting} data-testid={`load-test-change-${c.setting}`}>
                    {changeWords(c)}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
          <button
            type="button"
            className="btn btn-primary lt-start"
            onClick={() => {
              const now = apply(adoptions, diagram);
              if (!now) return;
              notify(t("loadTest.adopted", { count }), { kind: "success" });
              onAdopted(now);
            }}
            data-testid="load-test-adopt-apply"
          >
            {t("loadTest.adoptApply", { count })}
          </button>
        </>
      )}
      {[...reasons].map(([why, names]) => (
        <p key={why} className="lt-text" data-testid={`load-test-not-adopted-${why}`}>
          {notAdoptedWords(why, formatList(names))}
        </p>
      ))}
    </section>
  );
}
