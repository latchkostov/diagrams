import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useCommentsPanel } from "../../canvas/comments/panel";
import { Segmented } from "../../canvas/inspector/fields";
import type { EditorApi } from "../../editor/types";
import { t, useLocale } from "../../i18n";
import { HELP_RUNS, runsFor, type HelpChange, type HelpTrouble } from "../helpPlan";
import { helpDone, helpRuns, type HelpView } from "../helpRuns";
import { helpLine, helpSkipped, helpStatus, helpTitle, slowdownDid } from "../helpWords";
import { OUTAGE_MS, SLOW_TIMES, type OutageOutcome } from "../outagePlan";
import { tryHelp } from "./tryHelp";

// What would help?, under an outage in What breaks first?: what each change did to the same outage. Loaded when it's first
// asked for. Design: docs/research/what-would-help.md.

export interface HelpListViewProps {
  view: HelpView;
  /** What the component goes through; or the connection, when it's cut. */
  trouble?: HelpTrouble;
  /** Without it there's no choice of trouble. */
  onTrouble?(trouble: HelpTrouble): void;
  /** The results aren't about the diagram as it is now. */
  stale: boolean;
  /** Without it there's no Try it: this person may only look. */
  onTry?(change: HelpChange): void;
  onRun(): void;
  onStop(): void;
}

export function HelpListView({ view, trouble = "down", onTrouble, stale, onTry, onRun, onStop }: HelpListViewProps) {
  useLocale();
  const id = useId();
  const status = useRef<HTMLParagraphElement>(null);
  const { running, tried, early } = view;
  const changes = tried?.choice.changes ?? [];
  const goesOn = !running && !stale && !!early && early !== "tooBig" && early !== "traffic" && early !== "unsupported";
  // Stop goes when everything is tried. Focus that was on it stays here, on what it said.
  const hadFocus = useRef(false);
  const shows = running || goesOn;
  useEffect(() => {
    if (!shows && hadFocus.current) status.current?.focus();
    if (!shows) hadFocus.current = false;
  }, [shows]);
  const untried = changes.filter((c) => !running && !helpDone(tried).includes(c.kind));
  const did = tried && slowdownDid(tried);
  return (
    <div className="checks-help" data-testid="checks-help" data-status={running ? "running" : (early ?? "done")}>
      {onTrouble && (
        <Segmented<HelpTrouble>
          value={trouble}
          label={t("whatHelps.trouble")}
          testId="checks-help-trouble"
          options={[
            { value: "down", label: t("whatHelps.down") },
            { value: "slow", label: t("whatHelps.slow", { times: SLOW_TIMES }) },
          ]}
          onChange={onTrouble}
        />
      )}
      <div className="checks-sims-row">
        <p
          className="checks-sims-text"
          role="status"
          aria-live="polite"
          tabIndex={-1}
          ref={status}
          data-testid="checks-help-status"
        >
          {stale && !running && early !== "edit" ? t("whatHelps.stale") : helpStatus(view, trouble)}
        </p>
        {shows && (
          <button
            type="button"
            className="link-btn checks-sims-action"
            data-testid={running ? "checks-help-stop" : "checks-help-rest"}
            title={running ? t("whatHelps.stopHint") : t("whatBreaks.restHint")}
            onFocus={() => (hadFocus.current = true)}
            onBlur={(e) => (hadFocus.current = !e.currentTarget.isConnected)}
            onClick={running ? onStop : onRun}
          >
            {running ? t("whatBreaks.stop") : t("whatBreaks.rest")}
          </button>
        )}
      </div>
      {did && (
        <p className="checks-breaks-note" data-testid="checks-help-did">
          {did}
        </p>
      )}
      {tried && changes.length > 0 && (
        <p className="checks-breaks-note" id={id}>
          {trouble === "slow" ? t("whatHelps.columnSlow") : t("whatHelps.column")}
        </p>
      )}
      {tried && changes.length > 0 && (
        // An explicit role keeps list semantics in Safari once list-style is none.
        // eslint-disable-next-line jsx-a11y/no-redundant-roles
        <ul role="list" className="checks-help-rows" aria-labelledby={id} data-testid="checks-help-rows">
          {changes.map((change) => {
            const line = helpLine(tried, change);
            if (!line) return null;
            const title = helpTitle(change);
            return (
              <li key={change.kind} className="checks-help-row" data-testid={`checks-help-row-${change.kind}`}>
                <div className="checks-help-head">
                  <strong>{title}</strong>
                  <span
                    className="checks-breaks-share"
                    aria-hidden="true"
                    data-testid={`checks-help-result-${change.kind}`}
                  >
                    {line.result}
                  </span>
                  <span className="sr-only">: {line.spoken}</span>
                </div>
                <ul>
                  {line.details.map((d) => (
                    <li key={d.key} data-testid={`checks-help-${d.key}-${change.kind}`}>
                      {d.text}
                    </li>
                  ))}
                </ul>
                {onTry && (
                  // aria-disabled, not disabled: pressing it makes the results out of date, and focus must not be lost.
                  <button
                    type="button"
                    className="btn checks-breaks-play"
                    data-testid={`checks-help-try-${change.kind}`}
                    aria-disabled={stale || undefined}
                    aria-label={t("whatHelps.tryNamed", { change: title })}
                    title={stale ? t("whatBreaks.playStale") : t("whatHelps.tryHint")}
                    onClick={() => !stale && onTry(change)}
                  >
                    {t("whatHelps.try")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {tried && !running && (untried.length > 0 || tried.choice.skipped.length > 0) && (
        <div className="checks-breaks-note" data-testid="checks-help-untried">
          {t("whatBreaks.untried")}
          <ul>
            {untried.map((c) => (
              <li key={c.kind}>{helpTitle(c)}</li>
            ))}
            {tried.choice.skipped.map((s) => (
              <li key={s.kind}>{helpSkipped(s)}</li>
            ))}
          </ul>
        </div>
      )}
      <details className="checks-breaks-about">
        <summary data-testid="checks-help-about">{t("whatHelps.about")}</summary>
        <p>{t("whatHelps.aboutNotAdvice")}</p>
        {trouble === "down" ? (
          <>
            <p>{t("whatHelps.aboutRuns", { runs: HELP_RUNS, seconds: OUTAGE_MS / 1000 })}</p>
            <p>{t("whatHelps.aboutOutage")}</p>
          </>
        ) : (
          <>
            <p>{t("whatHelps.aboutManyRuns", { runs: runsFor(trouble), seconds: OUTAGE_MS / 1000 })}</p>
            <p>{t("whatHelps.aboutNoTimes")}</p>
          </>
        )}
        <p>{t("whatHelps.aboutAlone")}</p>
      </details>
    </div>
  );
}

export interface HelpListProps {
  editor: EditorApi;
  outcome: OutageOutcome;
  /** The ranking's traffic: a saved simulation's id, or null for the diagram's own rates. */
  traffic: string | null;
  stale: boolean;
  /** Whether the ranking is about an older diagram than this moment's. */
  isStale(): boolean;
  /** Filled while it shows: how Esc stops it before anything else. */
  stopRef: { current: (() => boolean) | null };
}

export function HelpList({ editor, outcome, traffic, stale, isStale, stopRef }: HelpListProps) {
  const [chosen, setChosen] = useState<"down" | "slow">("down");
  const trouble = outcome.connection ? "cut" : chosen;
  const view = useSyncExternalStore(helpRuns.subscribe, () => helpRuns.get(outcome, trouble));
  // Who may edit here: false for somebody who may only view the room (src/canvas/comments/CommentsHost.tsx).
  const canEdit = useCommentsPanel().write;
  /** False: the diagram isn't the ranking's just now, so there's nothing to play. */
  const run = () => {
    if (isStale()) return false;
    helpRuns.start(outcome, editor.getDiagram(), traffic, trouble);
    return true;
  };
  const latest = useRef(run);
  useEffect(() => void (latest.current = run));
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    stopRef.current = () => helpRuns.stop();
    return () => {
      stopRef.current = null;
      // Nothing plays where nobody can see it or stop it.
      helpRuns.stop("closed");
    };
  }, [outcome, trouble, stopRef]);
  // It starts by itself when it's opened, or once an Undo makes the ranking current again.
  useEffect(() => {
    if (stale) return void helpRuns.stop("edit");
    const before = helpRuns.get(outcome, trouble);
    if (!before || before.early === "closed") setRefused(!latest.current());
  }, [outcome, trouble, stale]);
  return (
    <HelpListView
      view={view ?? (stale || refused ? { running: false, early: "closed" } : { running: true })}
      trouble={trouble}
      onTrouble={outcome.connection ? undefined : (to) => setChosen(to === "slow" ? "slow" : "down")}
      stale={stale}
      onRun={run}
      onStop={() => helpRuns.stop()}
      onTry={canEdit ? (change) => !isStale() && tryHelp(editor, change) : undefined}
    />
  );
}
