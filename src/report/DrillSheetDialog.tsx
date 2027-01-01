import { useEffect, useMemo, useRef, useState } from "react";
import { replayOutage, ReplayFailure, type PlayReplay, type Replay } from "../checks/outageReplay";
import { targetOf, type OutageOutcome } from "../checks/outagePlan";
import { t, useLocale } from "../i18n";
import { slugify } from "../interop/files";
import { Dialog } from "../interop/ui/Dialog";
import { Glyph } from "../interop/ui/glyphs";
import type { DiagramFile } from "../model/types";
import { buildDrillSheet, drillName } from "./drillSheet";
import { PaperActions, Preview } from "./Paper";
import { usePaper } from "./usePaper";
import "../styles/report.css";

declare const __BUILD_SHA__: string;

export interface DrillSheetDialogProps {
  /** As it was when the button was pressed: the sheet is about this one. */
  diagram: DiagramFile;
  /** The outage in the ranking. It's played again, for when things happen in it. */
  outcome: OutageOutcome;
  within?: string;
  traffic: string | null;
  /** The diagram on the canvas is no longer that one. */
  changed: boolean;
  onClose: () => void;
  /** Tests and the Lab: how it's played, and today. */
  play?: PlayReplay;
  now?: Date;
}

const nameForFile = (name: string, id: string) => slugify(/[a-z0-9]/i.test(name) ? name : id);

/** Drill sheet… in the open row of an outage (docs/research/drill-sheet.md): the page, to print, save or copy. */
export function DrillSheetDialog({
  diagram,
  outcome,
  within,
  traffic,
  changed,
  onClose,
  play = replayOutage,
  now,
}: DrillSheetDialogProps) {
  useLocale();
  const [opened] = useState(() => now ?? new Date());
  const [result, setResult] = useState<{ ok: Replay } | { failed: string }>();
  const [attempt, setAttempt] = useState(0);
  const status = useRef<HTMLParagraphElement>(null);
  const name = useMemo(() => drillName(diagram, { outcome, within }), [diagram, outcome, within]);
  useEffect(() => {
    const stop = new AbortController();
    play(diagram, { target: targetOf(outcome), name, traffic, signal: stop.signal }).then(
      (ok) => !stop.signal.aborted && setResult({ ok }),
      (err: unknown) =>
        !stop.signal.aborted &&
        setResult({ failed: err instanceof ReplayFailure ? err.message : t("whatBreaks.failed") }),
    );
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once each time it's asked: the diagram is the one it opened with
  }, [attempt]);

  const replay = result && "ok" in result ? result.ok : undefined;
  const paper = usePaper(
    replay &&
      buildDrillSheet({ ...replay, diagram, within, traffic, changed, now: opened, build: __BUILD_SHA__.slice(0, 7) }),
  );
  const failed = result && "failed" in result ? result.failed : undefined;
  return (
    <Dialog
      title={t("drillSheet.title")}
      subtitle={t("drillSheet.subtitle")}
      icon={<Glyph name="clipboard" />}
      onClose={onClose}
      testId="drill-sheet-dialog"
      width={1040}
      footer={
        <PaperActions
          paper={paper}
          ready={!!replay}
          fileName={`${slugify(diagram.title)}-drill-${nameForFile(name, outcome.node)}`}
          copied={t("drillSheet.copied")}
          onClose={onClose}
        />
      }
    >
      <div className="report">
        <div className="report-options">
          <p
            className={failed ? "report-status is-failed" : "report-status"}
            role="status"
            data-testid="drill-sheet-status"
            tabIndex={-1}
            ref={status}
            data-changed={changed}
            data-status={replay ? "ready" : failed ? "failed" : "playing"}
          >
            {failed ?? (!replay ? t("drillSheet.playing") : changed ? t("drillSheet.changed") : t("drillSheet.ready"))}
          </p>
          {failed && (
            <button
              type="button"
              className="btn drill-sheet-retry"
              onClick={() => {
                // This button goes away.
                status.current?.focus();
                setResult(undefined);
                setAttempt(attempt + 1);
              }}
              data-testid="drill-sheet-retry"
            >
              {t("report.tryAgain")}
            </button>
          )}
          <p className="report-note">{t("drillSheet.byHand")}</p>
          <p className="report-note" data-testid="drill-sheet-privacy">
            {t("drillSheet.privacyNote")}
          </p>
        </div>
        {replay ? (
          <Preview paper={paper} label={t("drillSheet.preview")} />
        ) : (
          <div className="report-preview" aria-hidden="true" />
        )}
      </div>
    </Dialog>
  );
}
