import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { msg, t } from "../i18n";
import type { DiagramFile } from "../model/types";
import { suspectName, suspects } from "./incident";
import { isOpen, type Investigation } from "./investigation";
import { TROUBLES, type Incident, type Trouble } from "./types";

const TROUBLE: Record<Trouble, () => string> = {
  slow: msg("challenge.onCall.slow"),
  errors: msg("challenge.onCall.errors"),
  cut: msg("challenge.onCall.cut"),
};

/** What users see, the numbers of what you look at, and your answer. The same place and look as a challenge's panel. */
export function OnCallPanel({
  id,
  incident,
  diagram,
  investigation,
  hidden,
  readings,
  watching,
  onWatch,
  onCopyLink,
  allFound,
  onNext,
}: {
  id: string;
  incident: Incident;
  diagram: DiagramFile;
  investigation: Investigation;
  hidden: boolean;
  /** The numbers of what you look at, as they are now (./OnCallReadings.tsx). */
  readings(id: string): ReactNode;
  /** It's being shown from before the fault. */
  watching: boolean;
  onWatch(): void;
  onCopyLink(): void;
  /** Every cause was found, this one too. */
  allFound: boolean;
  /** Absent when there's no other one left to find. */
  onNext?(): void;
}) {
  const state = useSyncExternalStore(investigation.subscribe, investigation.getSnapshot);
  const { looking, trouble, finding, missing, hints } = state;
  const open = isOpen(state);
  const name = looking ? suspectName(diagram, looking) : undefined;
  const { components, connections } = suspects(diagram);
  const end = useRef<HTMLHeadingElement>(null);
  const result = useRef<HTMLDivElement>(null);
  /** The button that was pressed goes: the keyboard's place moves to what it brought. */
  const answered = (act: () => void) => {
    act();
    requestAnimationFrame(() => {
      if (end.current) end.current.focus();
      else result.current?.scrollIntoView({ block: "nearest" });
    });
  };
  const words = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) words.current?.scrollTo({ top: 0 });
  }, [open]);
  return (
    <section
      id={id}
      className="challenge-panel"
      aria-label={t("challenge.onCall.chip")}
      hidden={hidden}
      data-testid="on-call-panel"
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Native scroll keys must stay in the panel, away from canvas shortcuts. */}
      <div
        ref={words}
        className="challenge-words"
        role="region"
        aria-label={incident.title()}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Overflowing text needs a keyboard scroll target.
        tabIndex={0}
        data-testid="on-call-words"
        onKeyDown={(event) => {
          if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key))
            event.stopPropagation();
        }}
      >
        {open && (
          <div className="challenge-solved" data-testid="on-call-end">
            <h2 ref={end} tabIndex={-1} data-testid="on-call-end-title">
              {finding?.found && <Icon name="check" size={16} />}
              {finding?.found ? t("challenge.onCall.found") : t("challenge.onCall.shown")}
            </h2>
            <p data-testid="on-call-cause">
              {t("challenge.onCall.cause", { name: suspectName(diagram, incident.cause.at)! })}
            </p>
            <p data-testid="on-call-lesson">{incident.lesson()}</p>
            <p className="challenge-quiet" data-testid="on-call-opened">
              {t("challenge.onCall.opened", { count: state.opened.length })}
            </p>
            <div className="challenge-row">
              {onNext && (
                <button className="btn btn-primary" data-testid="on-call-next" onClick={onNext}>
                  {t("challenge.onCall.next")}
                </button>
              )}
              {allFound && <p data-testid="on-call-all-found">{t("challenge.onCall.allFound")}</p>}
              <button className="btn" data-testid="on-call-watch" onClick={onWatch}>
                {t("challenge.onCall.watch")}
              </button>
            </div>
            <div role="status" data-testid="on-call-watching">
              {watching && <p className="challenge-quiet">{t("challenge.onCall.watching")}</p>}
            </div>
          </div>
        )}
        <p data-testid="on-call-problem">{incident.problem()}</p>
        <h2>
          <label htmlFor={`${id}-look`}>{t("challenge.onCall.look")}</label>
        </h2>
        <select
          id={`${id}-look`}
          className="on-call-select"
          aria-describedby={`${id}-hint`}
          data-testid="on-call-look"
          value={looking ?? ""}
          onChange={(event) => investigation.look(event.target.value)}
        >
          <option value="" disabled>
            {t("challenge.onCall.choose")}
          </option>
          <optgroup label={t("challenge.onCall.components")}>
            {components.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("challenge.onCall.connections")}>
            {connections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </optgroup>
        </select>
        <p className="challenge-quiet on-call-hint" id={`${id}-hint`}>
          {t("challenge.onCall.lookHint")}
        </p>
        {looking && readings(looking)}
        {!open && (
          <fieldset className="on-call-trouble" data-testid="on-call-trouble">
            <legend>{t("challenge.onCall.trouble")}</legend>
            {TROUBLES.map((kind) => (
              <label key={kind}>
                <input
                  type="radio"
                  name={`${id}-trouble`}
                  value={kind}
                  checked={trouble === kind}
                  data-testid={`on-call-trouble-${kind}`}
                  onChange={() => investigation.say(kind)}
                />
                {TROUBLE[kind]()}
              </label>
            ))}
          </fieldset>
        )}
        {/* Always there: a screen reader only reads what's added to a region it already knows. */}
        <div className="challenge-result" role="status" ref={result} data-testid="on-call-result">
          {!open &&
            (missing === "place" ? (
              <p>{t("challenge.onCall.missingPlace")}</p>
            ) : missing ? (
              <p>{t("challenge.onCall.missingTrouble", { name: name! })}</p>
            ) : (
              finding &&
              !finding.found && (
                <div className="challenge-note">
                  {!finding.place && (
                    <p data-testid="on-call-wrong">{t("challenge.onCall.wrong", { name: finding.name })}</p>
                  )}
                  <p data-testid="on-call-clue">{finding.clue}</p>
                </div>
              )
            ))}
        </div>
        <div aria-live="polite" data-testid="on-call-hints">
          {hints > 0 && <h2>{t("challenge.hints")}</h2>}
          {hints > 0 && (
            <ol className="challenge-hints">
              {incident.hints.slice(0, hints).map((hint, i) => (
                <li key={i} data-testid={`on-call-hint-${i + 1}`}>
                  {hint()}
                </li>
              ))}
            </ol>
          )}
        </div>
        {!open && (
          <button
            className="link-btn"
            data-testid="on-call-hint"
            onClick={hints < incident.hints.length ? investigation.hint : () => answered(investigation.hint)}
          >
            {hints === 0
              ? t("challenge.hint")
              : hints < incident.hints.length
                ? t("challenge.nextHint")
                : t("challenge.onCall.show")}
          </button>
        )}
        <button className="link-btn" data-testid="on-call-copy-link" onClick={onCopyLink}>
          {t("challenge.copyLink")}
        </button>
        <p className="challenge-quiet on-call-kept" data-testid="on-call-sandbox">
          {t("challenge.onCall.sandbox")}
        </p>
      </div>
      {!open && (
        <div className="challenge-actions">
          <button
            className="btn btn-primary"
            data-testid="on-call-answer"
            onClick={() => answered(investigation.answer)}
          >
            {t("challenge.onCall.answer")}
          </button>
        </div>
      )}
    </section>
  );
}
