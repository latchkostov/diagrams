import "../sim/cache/cacheRuntime";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { sendsTraffic } from "../checks/outageRuns";
import { OutageRuns } from "../checks/outageRuns";
import { costReport } from "../cost/usage";
import { t, useLocale } from "../i18n";
import { formatPercent } from "../i18n/format";
import { slugify } from "../interop/files";
import { diagramToMermaid } from "../interop/mermaid/write";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import { emptyInputs, freePlaySimulation } from "../live/capacityModel";
import { capacityView } from "../live/capacityView";
import type { Workload } from "../live/trafficCheckWords";
import type { DiagramFile } from "../model/types";
import { cleanText, withCleanLabels } from "./clean";
import { SECTIONS, type OptionalSection } from "./document";
import { PaperActions, Preview } from "./Paper";
import { buildReport, contents, inMermaid, sectionTitle, type Outcome } from "./sections";
import { jobOf, ReportWork, type Job, type Workers } from "./work";
import { reportWorkers } from "./workers";
import { usePaper } from "./usePaper";
import "../styles/report.css";

declare const __BUILD_SHA__: string;

const OPTIONAL = SECTIONS.filter((id): id is OptionalSection => id !== "limits");
/** What GitHub draws: Mermaid's own default limits. */
const MERMAID = { edges: 500, characters: 50_000 };

export interface ReportDialogProps {
  /** The diagram as it was when the dialog opened: everything in the report is about this one. Another needs a `key`. */
  diagram: DiagramFile;
  /** For the file's name. */
  baseName?: string;
  /** Whether the canvas still shows that diagram, for its picture. */
  unchanged?: () => boolean;
  onClose: () => void;
  /** Tests and the Lab: how the pieces are worked out. */
  workers?: Partial<Workers>;
  now?: Date;
}

const nothingIn = (d: DiagramFile) => !Object.values(contents(d)).some(Boolean);

/** Why a section has nothing to show whatever is worked out, or undefined. "": the dialog says so for all of them. */
function unavailable(id: OptionalSection, d: DiagramFile): string | undefined {
  if (nothingIn(d)) return "";
  if (!d.nodes.length) {
    const has = contents(d);
    return (id === "picture" || id === "components") && has[id] ? undefined : t("report.noComponents");
  }
  return id === "simulations" && !d.simulations?.length ? t("report.noneSaved") : undefined;
}

const outcomeOf = <T,>(job: Job<T>): Outcome<T> =>
  job.status === "done"
    ? { ok: job.value }
    : job.status === "failed"
      ? { failed: job.why ?? t("report.failedGeneral") }
      : undefined;

function mermaidOf(d: DiagramFile): string | undefined {
  if (d.edges.length > MERMAID.edges || !inMermaid(d)) return undefined;
  // The report has the title already, and Mermaid would draw it again.
  const text = diagramToMermaid({ ...withCleanLabels(d), title: "" }, { metadata: false });
  return text.length > MERMAID.characters ? undefined : text;
}

/**
 * File ▸ Export as ▸ Review report…: what the panels know about this diagram, as one document. The work starts with
 * the dialog, because its preview is what one opens it for; it runs in the workers those panels use.
 */
export function ReportDialog({ diagram, baseName, unchanged, onClose, workers, now }: ReportDialogProps) {
  useLocale();
  const saved = diagram.simulations ?? [];
  const [opened] = useState(() => now ?? new Date());
  const [chosen, setChosen] = useState<ReadonlySet<OptionalSection>>(() => new Set(OPTIONAL));
  // Where What breaks first starts: the diagram's own rates if anything is sent, or the first simulation.
  const [traffic, setTraffic] = useState(() => new OutageRuns().traffic(diagram, sendsTraffic(diagram)));
  const [work] = useState(
    () =>
      new ReportWork({
        ...reportWorkers(diagram, () => unchanged?.() ?? true),
        ...workers,
      }),
  );
  const jobs = useSyncExternalStore(work.subscribe, work.get);
  const include = useMemo(
    () => new Set([...chosen].filter((id) => unavailable(id, diagram) === undefined)),
    [chosen, diagram],
  );
  const simulation = useMemo(
    () => diagram.simulations?.find((s) => s.id === traffic) ?? freePlaySimulation(diagram, emptyInputs()),
    [diagram, traffic],
  );
  const workload = useMemo((): Workload => [diagram, simulation], [diagram, simulation]);
  useEffect(() => {
    work.want(include, { traffic, workload });
  }, [work, include, traffic, workload]);
  useEffect(() => () => work.stop(), [work]);

  // Asked for only by a section that's ticked, and once for each traffic.
  const analysis = useMemo(() => {
    let capacity: ReturnType<typeof capacityView> | undefined;
    let cost: ReturnType<typeof costReport> | undefined;
    return {
      capacity: () => (capacity ??= capacityView(diagram, simulation)),
      cost: () => (cost ??= costReport(diagram, simulation)),
    };
  }, [diagram, simulation]);
  const mermaid = useMemo(() => mermaidOf(diagram), [diagram]);
  const empty = nothingIn(diagram);
  const document = buildReport({
    diagram,
    private: !!diagram.private,
    now: opened,
    build: __BUILD_SHA__.slice(0, 7),
    include,
    traffic,
    workload,
    ...analysis,
    headroom: outcomeOf(jobs.headroom),
    checks: outcomeOf(jobs.checks),
    evidence: outcomeOf(jobs.simulations),
    outages: outcomeOf(jobs.outages),
    picture: outcomeOf(jobs.picture),
    mermaid,
  });
  const paper = usePaper(document);

  const states = [...include].flatMap((id) => {
    const job = jobOf(id);
    return job ? [jobs[job].status] : [];
  });
  const open = states.filter((s) => s === "idle" || s === "running").length;
  const failed = states.filter((s) => s === "failed").length;
  const ready = !empty && open === 0;
  const status = empty
    ? t("report.nothingToReport")
    : open
      ? t("report.statusWorking", { count: open })
      : failed
        ? t("report.statusPartly", { count: failed })
        : t("report.statusReady");

  return (
    <Dialog
      title={t("report.title")}
      subtitle={t("report.subtitle")}
      icon={<Glyph name="clipboard" />}
      onClose={onClose}
      testId="report-dialog"
      width={1040}
      footer={
        <PaperActions
          paper={paper}
          ready={ready}
          fileName={`${baseName || slugify(document.title)}-review`}
          copied={t("report.copied")}
          onClose={onClose}
        />
      }
    >
      <div className="report">
        <div className="report-options">
          <fieldset className="report-sections">
            <legend>{t("report.include")}</legend>
            {OPTIONAL.map((id) => {
              const none = unavailable(id, diagram);
              const job = jobOf(id);
              return (
                <SectionRow
                  key={id}
                  id={id}
                  title={sectionTitle(id, diagram)}
                  none={none}
                  checked={none === undefined && chosen.has(id)}
                  job={include.has(id) && job ? jobs[job] : undefined}
                  onChange={(on) =>
                    setChosen((now) => {
                      const next = new Set(now);
                      if (on) next.add(id);
                      else next.delete(id);
                      return next;
                    })
                  }
                  onRetry={() => job && work.retry(job)}
                />
              );
            })}
          </fieldset>
          {saved.length > 0 && diagram.nodes.length > 0 && (
            <label className="report-traffic">
              <span>{t("report.assumedTraffic")}</span>
              <select
                className="ix-input"
                data-testid="report-traffic"
                value={traffic === null ? "" : `sim:${traffic}`}
                onChange={(e) => setTraffic(e.currentTarget.value ? e.currentTarget.value.slice(4) : null)}
              >
                <option value="">{t("whatBreaks.ownRates")}</option>
                {saved.map((s) => (
                  <option key={s.id} value={`sim:${s.id}`} dir="auto">
                    {cleanText(s.title)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="report-note" data-testid="report-privacy">
            {t("report.privacyNote")}
          </p>
          {include.has("picture") && window.document.documentElement.dataset.theme === "dark" && (
            <p className="report-note" data-testid="report-dark">
              {t("report.darkPicture")}
            </p>
          )}
          <p className="report-status" role="status" data-testid="report-status" data-ready={ready}>
            {status}
          </p>
        </div>
        {!empty && <Preview paper={paper} label={t("report.preview")} />}
      </div>
    </Dialog>
  );
}

function SectionRow({
  id,
  title,
  none,
  checked,
  job,
  onChange,
  onRetry,
}: {
  id: OptionalSection;
  title: string;
  none?: string;
  checked: boolean;
  job?: Job<unknown>;
  onChange: (on: boolean) => void;
  onRetry: () => void;
}) {
  const about = useId();
  const state = none ?? (job && jobState(id, job));
  return (
    <div className="report-section" data-testid={`report-section-${id}`} data-status={job?.status}>
      <label className="ix-check">
        <input
          type="checkbox"
          checked={checked}
          disabled={none !== undefined}
          aria-describedby={state ? about : undefined}
          onChange={(e) => onChange(e.currentTarget.checked)}
          data-testid={`report-include-${id}`}
        />
        {title}
      </label>
      {state && (
        <span id={about} className={job?.status === "failed" ? "is-failed" : undefined}>
          {state}
        </span>
      )}
      {job?.status === "failed" && (
        <button type="button" className="link-btn" onClick={onRetry} data-testid={`report-retry-${id}`}>
          {t("report.tryAgain")}
        </button>
      )}
    </div>
  );
}

function jobState(id: OptionalSection, job: Job<unknown>): string {
  switch (job.status) {
    case "idle":
      return t("report.waiting");
    case "failed":
      return t("report.notDone");
    case "done":
      return "";
    case "running": {
      const { done, total } = job;
      if (done === undefined || total === undefined) return t("report.working");
      if (id === "picture") return formatPercent(done / total);
      return id === "simulations" ? t("report.playing", { index: done, total }) : t("report.tried", { done, total });
    }
  }
}
