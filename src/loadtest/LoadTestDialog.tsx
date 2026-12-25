import { useMemo, useRef, useState } from "react";
import { t, useLocale } from "../i18n";
import { downloadBlob, slugify } from "../interop/files";
import { copyText } from "../interop/ui/copyText";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import { notify } from "../interop/ui/toast";
import { useFileDrop } from "../interop/ui/useFileDrop";
import { isolate } from "../live/bidi";
import type { DiagramFile, Simulation } from "../model/types";
import { cleanText } from "../report/clean";
import { Comparison } from "./Comparison";
import { countOf, peakOf } from "./load";
import { LEFT_OUT, planLoadTest, type LoadPlan } from "./plan";
import { playPlanned } from "./playClient";
import { resultsName, runCommand, scriptName, writeScript } from "./script";
import { noteWords, rateWords, sizeWords, unseenWords } from "./words";
import "../styles/load-test.css";

export interface LoadTestDialogProps {
  /** The diagram as it was when the dialog opened. */
  diagram: DiagramFile;
  /** For the files' names. */
  baseName?: string;
  /** The simulation to start with, as it is in the editor: it may not be saved yet. */
  simulation?: Simulation;
  /** A results file that was dropped on the app. */
  file?: File;
  onClose: () => void;
  /** Tests and the Lab. */
  play?: typeof playPlanned;
}

export function LoadTestDialog({
  diagram: given,
  baseName,
  simulation: draft,
  file: first,
  onClose,
  play,
}: LoadTestDialogProps) {
  useLocale();
  // Taking over a measurement changes it.
  const [diagram, setDiagram] = useState(given);
  const simulations = useMemo(() => {
    const saved = diagram.simulations ?? [];
    return draft ? [draft, ...saved.filter((s) => s.id !== draft.id)] : saved;
  }, [diagram, draft]);
  const plans = useMemo(
    () => new Map(simulations.map((s) => [s.id, planLoadTest(diagram, s)] as const)),
    [diagram, simulations],
  );
  const [id, setId] = useState(
    () => draft?.id ?? (simulations.find((s) => plans.get(s.id)!.scenarios.length) ?? simulations[0])?.id,
  );
  const [file, setFile] = useState(first);
  const [results, setResults] = useState(!!first);
  const input = useRef<HTMLInputElement>(null);
  const over = useFileDrop((dropped) => {
    setFile(dropped);
    setResults(true);
  });

  const simulation = simulations.find((s) => s.id === id);
  const plan = simulation && plans.get(simulation.id);
  const base = baseName || slugify(diagram.title);
  const script = useMemo(
    () => (plan?.scenarios.length ? writeScript(plan, diagram, base) : undefined),
    [plan, diagram, base],
  );

  const copy = async () => {
    const ok = await copyText(script!);
    notify(ok ? t("loadTest.copied") : t("loadTest.copyFailed"), { kind: ok ? "success" : "error" });
  };
  const save = () => {
    const name = scriptName(plan!, base);
    downloadBlob(new Blob([script!], { type: "text/javascript;charset=utf-8" }), name, null);
    notify(t("loadTest.saved", { name: isolate(name) }), { kind: "success" });
  };
  const choose = () => input.current?.click();

  return (
    <Dialog
      title={t("loadTest.title")}
      subtitle={t("loadTest.subtitle")}
      icon={<Glyph name="code" />}
      onClose={onClose}
      testId="load-test-dialog"
      width={1040}
      footer={
        script && !results ? (
          <>
            <button type="button" className="btn lt-close" onClick={onClose} data-testid="load-test-close">
              {t("common.close")}
            </button>
            <span className="ix-grow" />
            <button type="button" className="btn" onClick={() => void copy()} data-testid="load-test-copy">
              <Glyph name="copy" size={14} /> {t("loadTest.copy")}
            </button>
            <button type="button" className="btn btn-primary" onClick={save} data-testid="load-test-save">
              <Glyph name="download" size={14} /> {t("loadTest.save")}
            </button>
          </>
        ) : undefined
      }
    >
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const [picked] = e.target.files ?? [];
          if (picked) setFile(picked);
          e.target.value = "";
        }}
        name="load-test-file"
        data-testid="load-test-file"
      />
      {!simulation || !plan ? (
        <>
          {file && (
            <p className="ix-error" role="alert" data-testid="load-test-problem">
              {t("loadTest.nothingToCompare")}
            </p>
          )}
          <p className="lt-text" data-testid="load-test-no-simulations">
            {t("loadTest.noSimulations")}
          </p>
        </>
      ) : (
        <>
          <div className="lt-top">
            {simulations.length > 1 && (
              <label className="lt-field">
                {t("loadTest.simulation")}
                <select
                  className="ix-input"
                  value={id}
                  onChange={(e) => setId(e.currentTarget.value)}
                  data-testid="load-test-simulation"
                >
                  {simulations.map((s) => (
                    <option key={s.id} value={s.id} dir="auto">
                      {cleanText(s.title) || s.id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(script || file) && (
              <div className="ix-seg" role="group" aria-label={t("loadTest.view")}>
                <button
                  type="button"
                  className={results ? undefined : "is-on"}
                  aria-pressed={!results}
                  onClick={() => setResults(false)}
                  data-testid="load-test-view-script"
                >
                  {t("loadTest.viewScript")}
                </button>
                <button
                  type="button"
                  className={results ? "is-on" : undefined}
                  aria-pressed={results}
                  onClick={() => setResults(true)}
                  data-testid="load-test-view-results"
                >
                  {t("loadTest.viewResults")}
                </button>
              </div>
            )}
          </div>
          {results ? (
            <Comparison
              diagram={diagram}
              simulation={simulation}
              simulations={simulations}
              plan={plan}
              file={file}
              fileName={resultsName(plan, base)}
              over={over}
              onChoose={choose}
              onSimulation={setId}
              onAdopted={setDiagram}
              play={play ?? playPlanned}
            />
          ) : script ? (
            <Script plan={plan} diagram={diagram} script={script} base={base} />
          ) : (
            <Nothing plan={plan} diagram={diagram} />
          )}
        </>
      )}
    </Dialog>
  );
}

function List({ title, items, testId, warn }: { title: string; items: string[]; testId: string; warn?: boolean }) {
  if (!items.length) return null;
  return (
    <section className={warn ? "lt-list is-warn" : "lt-list"} data-testid={testId}>
      <h3>{title}</h3>
      <ul>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

const leftOut = (plan: LoadPlan, diagram: DiagramFile) => [
  ...plan.notes.filter((n) => LEFT_OUT.has(n.kind)).map((n) => noteWords(n, diagram)),
  ...plan.checks.flatMap((c) =>
    "why" in c
      ? [t("loadTest.pair", { name: isolate(cleanText(c.expectation.label)), value: unseenWords(c.why) })]
      : [],
  ),
];

function Nothing({ plan, diagram }: { plan: LoadPlan; diagram: DiagramFile }) {
  return (
    <div className="lt-nothing" data-testid="load-test-nothing">
      <p className="lt-strong">{t("loadTest.nothing")}</p>
      <p className="lt-text">{t("loadTest.nothingHelp")}</p>
      <List title={t("loadTest.leftOut")} items={leftOut(plan, diagram)} testId="load-test-left-out" />
    </div>
  );
}

function Script({
  plan,
  diagram,
  script,
  base,
}: {
  plan: LoadPlan;
  diagram: DiagramFile;
  script: string;
  base: string;
}) {
  const label = (tag: string) => isolate([...plan.sources, ...plan.targets].find((x) => x.tag === tag)!.label);
  return (
    <div className="lt-script">
      <div className="lt-about">
        <p className="lt-strong" data-testid="load-test-size">
          {sizeWords(plan)}
        </p>
        <p className="lt-text" data-testid="load-test-permission">
          {t("loadTest.permission")}
        </p>
        <List
          title={t("loadTest.toCheck")}
          items={plan.notes.filter((n) => !LEFT_OUT.has(n.kind)).map((n) => noteWords(n, diagram))}
          testId="load-test-to-check"
          warn
        />
        <List
          title={t("loadTest.included")}
          items={plan.scenarios.map((s) =>
            t("loadTest.flow", {
              from: label(s.source),
              to: label(s.target),
              count: countOf(s.load),
              rate: rateWords(peakOf(s.load)),
            }),
          )}
          testId="load-test-included"
        />
        <List
          title={t("loadTest.checked")}
          items={plan.checks.flatMap((c) => ("why" in c ? [] : [cleanText(c.expectation.label)]))}
          testId="load-test-checked"
        />
        <List title={t("loadTest.leftOut")} items={leftOut(plan, diagram)} testId="load-test-left-out" />
        <section className="lt-list">
          <h3>{t("loadTest.howToRun")}</h3>
          <p className="lt-text">{t("loadTest.runHelp", { file: isolate(resultsName(plan, base)) })}</p>
          <code className="lt-command" dir="ltr" data-testid="load-test-command">
            {runCommand(plan, base)}
          </code>
        </section>
      </div>
      <pre
        className="lt-code"
        dir="ltr"
        role="region"
        aria-label={t("loadTest.preview")}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys scroll it
        tabIndex={0}
        data-testid="load-test-script"
      >
        {script}
      </pre>
    </div>
  );
}
