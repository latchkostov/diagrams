import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import { notify } from "../interop/ui/toast";
import { capacitySaveError } from "../live/capacityPersistence";
import { sourceIds } from "../live/playbackInputs";
import type { DiagramFile, Simulation } from "../model/types";
import { paletteHost } from "../palette/host";
import { formatNumber } from "../i18n/number";
import { LIMITS } from "../interop/native";
import { parseNumber, parseTime, type Decimal, type TimeFormat } from "./cells";
import { clockOffset, TrafficError, type Hint, type Problem, type Reading, type TimeAsk } from "./layout";
import { questions, readingId, type Answers } from "./questions";
import { MAX_FILE_BYTES, readFile, type OpenFile, type Trouble } from "./readFile";
import {
  isLog,
  onlyGrows,
  perSeconds,
  scanRows,
  toCurve,
  totalSeries,
  type Columns,
  type Curve,
  type GapFill,
  type Rows,
} from "./rows";
import { plays, trafficSimulation, withShape, type Play } from "./simulation";
import { busiest, lengthOf, MAX_STAGES, MIN_STAGES, toStages, type Fit } from "./stages";
import { TrafficChart } from "./TrafficChart";
import {
  columnWords,
  dateWords,
  formatWords,
  lengthWords,
  momentWords,
  problemWords,
  rateWords,
  readingWords,
  timesWords,
  totalWords,
} from "./words";
import "../styles/traffic.css";

/** One traffic entry of the simulation editor whose shape the stages replace. */
export interface TrafficTarget {
  simulation: Simulation;
  index: number;
  diagram: DiagramFile;
  onUse(simulation: Simulation): void;
}

interface Props {
  file?: File;
  /** The node the file was dropped on, or the menu was opened on. */
  node?: string;
  target?: TrafficTarget;
  onClose: () => void;
}

const ACCEPT = ".csv,.tsv,.txt,text/csv,text/tab-separated-values";
const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

/** Drop in a CSV of times and requests; its curve becomes ordinary traffic stages (docs/SIMULATIONS.md). */
export function TrafficDialog({ file: first, node, target, onClose }: Props) {
  const [file, setFile] = useState(first);
  const [over, setOver] = useState(false);
  const [read, setRead] = useState<{ file: File; result: OpenFile | Trouble } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canvas = paletteHost.get().canvas;
  const [diagram] = useState(() => target?.diagram ?? canvas?.editor.getDiagram());
  const ready = !!diagram?.nodes.length;

  useEffect(() => {
    if (!file || !ready) return;
    let wanted = true;
    void readFile(file).then((result) => wanted && setRead({ file, result }));
    return () => {
      wanted = false;
    };
  }, [file, ready]);

  // While this is open a dropped file is for it, wherever it lands: the app's own drop target would open it as a diagram.
  useEffect(() => {
    let depth = 0;
    const on = (type: string, run: (e: DragEvent) => void) => {
      const listener = (e: Event) => {
        const drag = e as DragEvent;
        if (!hasFiles(drag)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        run(drag);
      };
      window.addEventListener(type, listener, true);
      return () => window.removeEventListener(type, listener, true);
    };
    const off = [
      on("dragenter", () => setOver(++depth > 0)),
      on("dragleave", () => setOver((depth = Math.max(0, depth - 1)) > 0)),
      on("dragover", (e) => {
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      }),
      on("drop", (e) => {
        depth = 0;
        setOver(false);
        const dropped = e.dataTransfer?.files[0];
        if (dropped) setFile(dropped);
      }),
    ];
    return () => off.forEach((f) => f());
  }, []);

  const result = read && read.file === file ? read.result : null;
  const open = result && typeof result === "object" ? result : null;
  const choose = () => input.current?.click();
  const picker = (
    <input
      ref={input}
      type="file"
      accept={ACCEPT}
      hidden
      onChange={(e) => {
        const [picked] = e.target.files ?? [];
        if (picked) setFile(picked);
        e.target.value = "";
      }}
      name="traffic-file"
      data-testid="traffic-file"
    />
  );
  const shell = (children: ReactNode, footer?: ReactNode) => (
    <Dialog
      title={t("trafficImport.title")}
      subtitle={open?.name}
      icon={<Glyph name="upload" size={17} />}
      onClose={onClose}
      testId="traffic-dialog"
      width={680}
      footer={footer}
    >
      {picker}
      {children}
    </Dialog>
  );

  if (!ready)
    return shell(
      <p className="ti-text" data-testid="traffic-no-diagram">
        {t("trafficImport.noDiagram")}
      </p>,
    );
  if (open && file)
    return (
      <Ready
        // Another file starts from its own proposal.
        key={`${file.name}/${file.size}/${file.lastModified}`}
        open={open}
        node={node}
        target={target}
        diagram={diagram}
        over={over}
        onAnother={choose}
        onClose={onClose}
        shell={shell}
      />
    );
  if (file && !result)
    return shell(
      <p className="ti-text" role="status" data-testid="traffic-reading-file">
        {t("trafficImport.reading", { name: file.name })}
      </p>,
    );
  return shell(
    <>
      {typeof result === "string" && (
        <p className="ix-error" role="alert" data-testid="traffic-problem">
          {result === "tooBig"
            ? t("trafficImport.tooBig", {
                size: formatNumber(MAX_FILE_BYTES / 1e6, { style: "unit", unit: "megabyte" }),
              })
            : problemWords(result)}
        </p>
      )}
      <div className={over ? "ti-pick is-over" : "ti-pick"} data-testid="traffic-pick">
        <button className="btn btn-primary" onClick={choose} data-autofocus data-testid="traffic-choose">
          {t("trafficImport.choose")}
        </button>
        <p>{t("trafficImport.dropHint")}</p>
        <p>{t("trafficImport.onDevice")}</p>
      </div>
    </>,
  );
}

/** What a person answered or changed, and the reading they chose. */
interface Changes extends Answers {
  reading?: string;
}

interface Option {
  id: string;
  reading: Reading;
  hint?: Hint;
  curve: Curve;
}

const playId = (p: Play) => `${p.part}-${p.sec}`;
/** A menu of thousands of names helps nobody; the first ones and "all" stay. */
const MAX_LISTED = 200;

/** The rows, read again when what a person chose changes how. Null: not yet. */
function useRows(open: OpenFile, columns: Columns | undefined) {
  const key = columns && JSON.stringify(columns);
  const [done, setDone] = useState<{ open: OpenFile; key: string; rows: Rows | Problem } | null>(null);
  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    scanRows(open.text, JSON.parse(key) as Columns, stop.signal).then(
      (rows) => stop.signal.aborted || setDone({ open, key, rows }),
      (error: unknown) => {
        if (!stop.signal.aborted)
          setDone({ open, key, rows: error instanceof TrafficError ? error.problem : "noNumbers" });
      },
    );
    return () => stop.abort();
  }, [open, key]);
  return done?.open === open && done.key === key ? done.rows : null;
}

/** Every way to read the numbers, each with the curve it gives. `column`: the numbers are one column's. */
function readings(
  rows: Rows,
  hint: Hint | undefined,
  column: "one" | "several" | "none",
  options: Parameters<typeof toCurve>[2],
): Option[] | Problem {
  const option = (reading: Reading): Option => ({
    id: readingId(reading),
    reading,
    curve: toCurve(rows, reading, options),
  });
  try {
    if (column === "none") return [option({ kind: "rows" })];
    const each = toCurve(rows, { kind: "rate", per: 1 }, options);
    const windows = new Set([1, 60, 3600]);
    if (hint?.reading.kind === "rate") windows.add(hint.reading.per);
    const out: Option[] = [...windows]
      .sort((a, b) => a - b)
      .map((per) => ({ id: `rate-${per}`, reading: { kind: "rate", per }, curve: perSeconds(each, per) }));
    out.push(option({ kind: "count" }));
    if (hint?.reading.kind === "total" || onlyGrows(rows, options?.series)) out.push(option({ kind: "total" }));
    // Rows at any moment can be requests themselves, whatever their numbers are.
    if (column === "one" && isLog(rows, options)) out.push(option({ kind: "rows" }));
    return out.map((o) => (hint && readingId(hint.reading) === o.id ? { ...o, hint } : o));
  } catch (error) {
    return error instanceof TrafficError ? error.problem : "noNumbers";
  }
}

function Ready({
  open,
  node,
  target,
  diagram,
  over,
  onAnother,
  onClose,
  shell,
}: {
  open: OpenFile;
  node?: string;
  target?: TrafficTarget;
  diagram: DiagramFile;
  over: boolean;
  onAnother: () => void;
  onClose: () => void;
  shell: (children: ReactNode, footer?: ReactNode) => ReactNode;
}) {
  const { layout } = open;
  const [changes, setChanges] = useState<Changes>({});
  const [play, setPlay] = useState<string>();
  const [stages, setStages] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const sources = useMemo(() => sourceIds(diagram), [diagram]);
  // Only a node can send: a note, a shape or a group is none, whoever asked.
  const [start, setStart] = useState(() =>
    diagram.nodes.some((n) => n.id === node) ? node! : (sources[0] ?? diagram.nodes[0].id),
  );
  const change = (patch: Changes) => {
    setChanges((c) => ({ ...c, ...patch }));
    setError(null);
  };

  const asked = useMemo(() => questions(layout, changes), [layout, changes]);
  const { time, timeFormat, value, numbers, hint } = asked;
  const rows = useRows(open, asked.columns);
  const read = rows && typeof rows === "object" ? rows : null;
  const names = read?.names ?? [];
  // A series that holds the sum of the others isn't added to them.
  const total = totalSeries(names);
  const chosen = changes.series ?? total;
  const series = chosen < 0 ? undefined : chosen;
  const options = useMemo(
    () =>
      read
        ? readings(read, hint, value === null ? "none" : value === "all" ? "several" : "one", {
            ...asked.options,
            series,
          })
        : (rows as Problem | null),
    [read, rows, hint, value, asked.options, series],
  );
  const list = Array.isArray(options) ? options : null;
  const picked = list?.find((o) => o.id === (changes.reading ?? (hint && readingId(hint.reading))));
  const curve = picked?.curve;
  const silent = !!list && list[0].curve.peak === 0;

  const offset = useMemo(
    () => clockOffset(open.text, layout, time.index, timeFormat),
    [open, layout, time, timeFormat],
  );
  const length = curve ? lengthOf(curve) : 0;
  const ways = useMemo(() => (length ? plays(length) : null), [length]);
  const way = ways && (ways.choices.find((p) => playId(p) === play) ?? ways.usual);
  const wanted = Number(stages);
  const count = stages && Number.isInteger(wanted) && wanted >= MIN_STAGES && wanted <= MAX_STAGES ? wanted : undefined;
  const plan = useMemo(() => {
    if (!curve || !way || !(curve.peak > 0)) return null;
    const span = way.part === "busiest" ? busiest(curve, way.sec) : { from: 0, to: lengthOf(curve) };
    const playMs = Math.round(way.sec * 100) * 10;
    return { span, fit: toStages(curve, span, playMs, count) };
  }, [curve, way, count]);

  const moment = (sec: number) => momentWords(sec, timeFormat, offset, curve ?? list![0].curve);
  const tooFast = !!plan && Math.max(plan.fit.stagesPeak, plan.fit.peak) > LIMITS.maxRatePerSec;
  const apply = () => {
    if (!plan || !curve || !way || tooFast) return;
    const { fit, span } = plan;
    if (target) {
      target.onUse(withShape(target.simulation, target.index, fit, target.diagram));
      onClose();
      return;
    }
    const canvas = paletteHost.get().canvas;
    if (!canvas) return onClose();
    const now = canvas.editor.getDiagram();
    const words = {
      length: lengthWords(length),
      play: lengthWords(way.sec),
      times: timesWords(length / way.sec),
      from: moment(curve.start + span.from),
    };
    const shorter = way.part === "all" && way.sec < length;
    const simulation = trafficSimulation(now, start, fit, {
      description: shorter
        ? t("trafficImport.aboutShorter", words)
        : way.part === "busiest"
          ? t("trafficImport.aboutBusiest", words)
          : t("trafficImport.aboutReal", words),
      start: shorter ? t("trafficImport.noteShorter", words) : t("trafficImport.noteReal", words),
      peak: t("trafficImport.notePeak", { rate: rateWords(fit.stagesPeak), time: moment(curve.start + fit.peakAt) }),
    });
    const simulations = [...(now.simulations ?? []), simulation];
    const problem = capacitySaveError({ ...now, simulations });
    if (problem) return setError(problem);
    canvas.editor.updateMeta({ simulations });
    onClose();
    if (!playSaved(simulation)) notify(t("trafficImport.added", { name: simulation.title }));
  };

  const column = (i: number) => columnWords(layout.columns[i], layout.columns);
  const problem = typeof options === "string" ? options : silent ? "allZero" : null;
  const nodes = [...diagram.nodes].sort((a, b) => Number(sources.includes(b.id)) - Number(sources.includes(a.id)));

  return shell(
    <div className={over ? "ti-ready is-over" : "ti-ready"}>
      <div className="ti-fields">
        <Choice
          label={t("trafficImport.time")}
          testId="traffic-time"
          value={String(time.index)}
          onChange={(v) => change({ time: Number(v), timeFormat: undefined })}
          options={layout.columns
            .filter((c) => c.times.length && c.index !== value)
            .map((c) => [String(c.index), column(c.index)])}
        />
        {time.timeAsk?.quiet && (
          <Choice
            label={t("trafficImport.timeFormat")}
            testId="traffic-time-format"
            value={timeFormat}
            onChange={(v) => change({ timeFormat: v as TimeFormat })}
            options={time.times.map((f) => [f, formatWords(f)])}
          />
        )}
        {numbers.length > 0 && (
          <Choice
            label={t("trafficImport.requests")}
            testId="traffic-column"
            value={value === null ? "none" : String(value)}
            // Another column can count something else: its reading is asked again.
            onChange={(v) =>
              change({
                value: v === "none" ? null : v === "all" ? v : Number(v),
                series: undefined,
                reading: undefined,
                decimal: undefined,
              })
            }
            options={[
              ...(layout.value === null ? [["none", t("trafficImport.noColumn")] as [string, string]] : []),
              ...numbers.map((c): [string, string] => [String(c.index), column(c.index)]),
              ...(numbers.length > 1
                ? [["all", t("trafficImport.allColumns", { count: numbers.length })] as [string, string]]
                : []),
            ]}
          />
        )}
        {names.length > 1 && (
          <Choice
            label={t("trafficImport.series")}
            testId="traffic-series"
            value={String(series ?? "all")}
            onChange={(v) => change({ series: v === "all" ? -1 : Number(v) })}
            options={[
              ["all", t("trafficImport.allSeries", { count: names.length })],
              ...names.slice(0, MAX_LISTED).map((name, i): [string, string] => [String(i), name]),
            ]}
          />
        )}
      </div>
      {time.timeAsk?.what === "date" && (
        <TimeQuestion ask={time.timeAsk} times={time.times} answer={changes.timeFormat} onAnswer={change} />
      )}
      {time.timeAsk?.what === "unit" && (
        <Question
          id="traffic-unit"
          legend={t("trafficImport.whichUnit")}
          note={t("trafficImport.mayBeUnit", { example: time.timeAsk.example })}
          answer={changes.timeFormat}
          onAnswer={(v) => change({ timeFormat: v as TimeFormat })}
          options={time.times.map((f) => ({
            id: f,
            text: formatWords(f),
            // What the file's own cell would be: 300 minutes are 5 hours.
            means: f === "sheet" ? "" : lengthWords(parseTime(time.timeAsk!.example, f, time.decimal)),
          }))}
        />
      )}
      {asked.decimalAsk && (
        <Question
          id="traffic-decimal"
          legend={t("trafficImport.decimal", { example: asked.decimalAsk })}
          note={t("trafficImport.mayBeDecimal")}
          answer={changes.decimal}
          onAnswer={(v) => change({ decimal: v as Decimal })}
          options={([".", ","] as const).map((sign) => {
            const n = parseNumber(asked.decimalAsk!, sign);
            return {
              id: sign,
              text: formatNumber(n, { minimumFractionDigits: n % 1 ? 3 : 0, maximumFractionDigits: 3 }),
            };
          })}
        />
      )}
      {!options && asked.columns && (
        <p className="ti-text" role="status">
          {t("trafficImport.reading", { name: open.name })}
        </p>
      )}
      {problem && (
        <p className="ix-error" role="alert" data-testid="traffic-problem">
          {problemWords(problem)}
        </p>
      )}
      {list && !silent && read && (
        <>
          <Notes
            range={!plan}
            rows={read}
            curve={curve ?? list[0].curve}
            moment={moment}
            onGaps={(gaps) => change({ gaps })}
          />
          <Question
            id="traffic-reading"
            legend={value === null ? t("trafficImport.whichRequests") : t("trafficImport.counts")}
            note={
              hint
                ? t("trafficImport.sign", { sign: hint.sign })
                : value === null
                  ? t("trafficImport.noRequests")
                  : t("trafficImport.unsure", { example: layout.columns[asked.values[0]].example })
            }
            answer={picked?.id}
            onAnswer={(reading) => change({ reading })}
            options={list.map((o) => ({
              id: o.id,
              text: readingWords(o.reading, o.curve.rowSec),
              means: t("trafficImport.result", { rate: rateWords(o.curve.peak), total: totalWords(o.curve.total) }),
            }))}
          />
        </>
      )}
      {plan && curve && way && ways && (
        <>
          <TrafficChart
            fit={plan.fit}
            moment={(s) => moment(curve.start + plan.span.from + s * (plan.span.to - plan.span.from))}
          />
          <p className="ti-text" data-testid="traffic-fit">
            {fitWords(plan.fit)}
          </p>
          <div className="ti-fields ti-plan">
            <Choice
              label={t("trafficImport.playIn")}
              testId="traffic-play-in"
              value={playId(way)}
              onChange={setPlay}
              options={ways.choices.map((p) => [playId(p), playWords(p, length)])}
            />
            <label className="ti-field">
              {t("trafficImport.stages")}
              <input
                type="number"
                min={MIN_STAGES}
                max={MAX_STAGES}
                value={stages ?? plan.fit.shape.stages.length}
                onChange={(e) => setStages(e.target.value)}
                onBlur={() => count === undefined && setStages(undefined)}
                name="traffic-stages"
                data-testid="traffic-stages"
              />
            </label>
            {!target && (
              <Choice
                label={t("trafficImport.startsAt")}
                testId="traffic-node"
                value={start}
                onChange={setStart}
                options={nodes.map((n) => [n.id, n.label || n.id])}
              />
            )}
          </div>
          <p className="ti-text" data-testid="traffic-means">
            {meaning(way, length, moment(curve.start + plan.span.from))}
          </p>
          {tooFast && (
            <p className="ix-error" role="alert" data-testid="traffic-too-fast">
              {t("trafficImport.tooFast", {
                rate: rateWords(plan.fit.peak),
                limit: rateWords(LIMITS.maxRatePerSec),
              })}
            </p>
          )}
        </>
      )}
      {error && (
        <p className="ix-error" role="alert" data-testid="traffic-error">
          {error}
        </p>
      )}
      {/* The chart and its sentences change in silence: what a choice led to is said here. */}
      <p className="sr-only" role="status" data-testid="traffic-summary">
        {plan &&
          way &&
          !tooFast &&
          t("trafficImport.summary", {
            play: lengthWords(way.sec),
            rate: rateWords(plan.fit.stagesPeak),
            percent: percentWords(plan.fit.off),
          })}
      </p>
    </div>,
    <>
      <button className="btn" onClick={onAnother} data-testid="traffic-another">
        {t("trafficImport.another")}
      </button>
      <span className="ix-grow" />
      <button className="btn btn-primary" onClick={apply} disabled={!plan || tooFast} data-testid="traffic-apply">
        {target ? t("trafficImport.use") : t("trafficImport.play")}
      </button>
    </>,
  );
}

function playWords(p: Play, length: number) {
  const play = lengthWords(p.sec);
  if (p.part === "busiest") return t("trafficImport.busiest", { play });
  return p.sec < length
    ? t("trafficImport.shorter", { play, times: timesWords(length / p.sec) })
    : t("trafficImport.realLength", { play });
}

const percentWords = (share: number) => formatNumber(share, { style: "percent", maximumSignificantDigits: 2 });

/** How far the stages are off the file, and what was kept. */
function fitWords(fit: Fit) {
  const percent = percentWords(fit.off);
  return fit.stagesPeak < fit.peak * 0.99
    ? t("trafficImport.fitPeakLost", { percent, rate: rateWords(fit.peak), stages: rateWords(fit.stagesPeak) })
    : t("trafficImport.fit", { percent });
}

/** The one sentence about what the chosen length does to the result. */
function meaning(p: Play, length: number, from: string) {
  if (p.part === "busiest") return t("trafficImport.busiestMeans", { from });
  if (p.sec >= length) return t("trafficImport.realMeans");
  const words = { length: lengthWords(length), play: lengthWords(p.sec) };
  return plays(length).choices.some((c) => c.part === "busiest")
    ? t("trafficImport.shorterMeans", words)
    : t("trafficImport.shorterFileMeans", words);
}

function Notes({
  range,
  rows,
  curve,
  moment,
  onGaps,
}: {
  /** The chart shows from when to when, once there is one. */
  range: boolean;
  rows: Rows;
  curve: Curve;
  moment: (sec: number) => string;
  onGaps: (fill: GapFill) => void;
}) {
  return (
    <>
      <ul className="ti-text ti-notes" data-testid="traffic-notes">
        {range && (
          <li>
            {t("trafficImport.rows", { count: rows.rows })}
            {" · "}
            {t("trafficImport.range", { from: moment(curve.start), to: moment(curve.start + lengthOf(curve)) })}
          </li>
        )}
        {rows.skipped > 0 && <li>{t("trafficImport.skipped", { count: rows.skipped })}</li>}
        {rows.negative > 0 && <li>{t("trafficImport.negative", { count: rows.negative })}</li>}
        {curve.leftOut > 0 && (
          <li data-testid="traffic-left-out">{t("trafficImport.leftOut", { count: curve.leftOut })}</li>
        )}
        {curve.clockChanges.length > 0 && <li>{t("trafficImport.clockChange")}</li>}
        {curve.gaps > 0 && (
          <li>{t("trafficImport.gaps", { count: curve.gaps, time: lengthWords(curve.longestGapSec) })}</li>
        )}
      </ul>
      {curve.gaps > 0 && (
        <div className="ti-fields">
          <Choice
            label={t("trafficImport.gapsAre")}
            testId="traffic-gaps"
            value={curve.gapFill}
            onChange={(v) => onGaps(v as GapFill)}
            options={[
              ["line", t("trafficImport.gapLine")],
              ["zero", t("trafficImport.gapZero")],
            ]}
          />
        </div>
      )}
    </>
  );
}

/** Something the file leaves open, in one of its own cells: nothing is chosen until a person does. */
function Question({
  id,
  legend,
  note,
  options,
  answer,
  onAnswer,
}: {
  id: string;
  legend: string;
  note: string;
  options: { id: string; text: string; means?: string }[];
  answer: string | undefined;
  onAnswer: (id: string) => void;
}) {
  return (
    <fieldset className="ti-readings" data-testid={`${id}s`}>
      <legend>{legend}</legend>
      <p className="ti-text" data-testid={`${id}-note`}>
        {note}
      </p>
      {options.map((o) => (
        <label key={o.id} className={o.id === answer ? "ti-reading is-on" : "ti-reading"}>
          <input
            type="radio"
            name={id}
            checked={o.id === answer}
            onChange={() => onAnswer(o.id)}
            data-testid={`${id}-${o.id === "." ? "dot" : o.id === "," ? "comma" : o.id}`}
          />
          <span>{o.text}</span>
          {o.means && <small>{o.means}</small>}
        </label>
      ))}
    </fieldset>
  );
}

/** "12/01/2026" is two dates. Asked when the curve depends on it; else the note stands beside the choice above. */
function TimeQuestion({
  ask,
  times,
  answer,
  onAnswer,
}: {
  ask: TimeAsk;
  times: TimeFormat[];
  answer: TimeFormat | undefined;
  onAnswer: (answer: Answers) => void;
}) {
  const [monthFirst, dayFirst] = [dateWords(ask.example, "mdy"), dateWords(ask.example, "dmy")];
  const note = t("trafficImport.mayBeDate", { example: ask.example, monthFirst, dayFirst });
  if (ask.quiet)
    return (
      <p className="ti-text" data-testid="traffic-date-note">
        {note}
      </p>
    );
  return (
    <Question
      id="traffic-date"
      legend={t("trafficImport.whichDate")}
      note={note}
      answer={answer}
      onAnswer={(v) => onAnswer({ timeFormat: v as TimeFormat })}
      options={times.map((f) => ({ id: f, text: f === "dmy" ? dayFirst : monthFirst, means: formatWords(f) }))}
    />
  );
}

function Choice({
  label,
  testId,
  value,
  options,
  onChange,
}: {
  label: string;
  testId: string;
  value: string;
  options: [value: string, label: string][];
  onChange: (value: string) => void;
}) {
  return (
    <label className="ti-field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} name={testId} data-testid={testId}>
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** How long the copy an example's first edit makes can take (it is one write to this browser's storage). */
const COPY_MS = 5000;

/**
 * Goes live and plays a simulation that was just saved. The first edit of an example saves an owned copy: the same
 * canvas then shows another document, and the app drops a run meant for the old one, so it is asked for again.
 */
function playSaved(simulation: Simulation): boolean {
  const { canvas } = paletteHost.get();
  if (!paletteHost.runSimulation(simulation.id, canvas?.documentId, simulation)) return false;
  const off = paletteHost.subscribe(() => {
    const now = paletteHost.get().canvas;
    if (!now || now.documentId === canvas?.documentId) return;
    stop();
    if (now.instanceId === canvas?.instanceId) paletteHost.runSimulation(simulation.id, now.documentId, simulation);
  });
  const timer = setTimeout(off, COPY_MS);
  const stop = () => {
    clearTimeout(timer);
    off();
  };
  return true;
}
