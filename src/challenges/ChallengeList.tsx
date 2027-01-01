import { useEffect, useRef, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import { tutorialRoute } from "../tutorials/route";
import { challenges } from "./catalog";
import { incidentCards } from "./incidents/cards";
import { challengesSnapshot, lastOpened, solvedChallenges, subscribeChallenges } from "./progress";
import { CHALLENGE } from "./route";
import type { Challenge, IncidentCard } from "./types";

const ALL = [...challenges, ...incidentCards];

/**
 * The last section of Tutorials, in the look of a chapter (src/tutorials/tutorials.css): systems to fix, and then
 * running ones to find the cause in. Each group goes from easy to hard.
 */
export function ChallengeList({ open, onToggle }: { open: boolean; onToggle(): void }) {
  const raw = useSyncExternalStore(subscribeChallenges, challengesSnapshot, () => "{}");
  const solved = solvedChallenges(raw);
  const list = useRef<HTMLDivElement>(null);
  // Back from a challenge: its row is where you left it.
  useEffect(() => {
    const row = lastOpened.id && list.current?.querySelector(`[data-testid="challenge-card-${lastOpened.id}"]`);
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    // The keyboard's place went with the challenge, unless something else brought you here.
    if (!document.activeElement || document.activeElement === document.body)
      row.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="tutorials-chapter" aria-labelledby="challenges-title" data-testid="challenges">
      <h2 className="tutorials-chapter-heading">
        <button
          className="tutorials-disclosure"
          id="challenges-title"
          aria-expanded={open}
          aria-controls="challenges-list"
          data-testid="challenges-toggle"
          onClick={onToggle}
        >
          <Icon name="bolt" size={20} />
          <span className="tutorials-chapter-label">
            <b>{t("challenge.section")}</b>
            <span>{t("challenge.sectionIntro")}</span>
          </span>
          <span className="tutorials-glyph-strip" aria-hidden="true">
            {!open && ALL.map((c) => <Mark key={c.id} solved={solved.has(c.id)} />)}
          </span>
          <span className="tutorials-chapter-count">
            <b>
              {t("challenge.count", {
                solved: ALL.filter((c) => solved.has(c.id)).length,
                total: ALL.length,
              })}
            </b>
          </span>
          <span className={open ? "tutorials-chevron is-open" : "tutorials-chevron"}>
            <Icon name="chevron-down" size={16} />
          </span>
        </button>
      </h2>
      <div id="challenges-list" hidden={!open} ref={list}>
        <Rows items={challenges} solved={solved} />
        <p className="challenges-group" data-testid="challenges-on-call">
          <b id="challenges-on-call">{t("challenge.onCall.section")}</b>
          <span>{t("challenge.onCall.sectionIntro")}</span>
        </p>
        <Rows items={incidentCards} solved={solved} labelledBy="challenges-on-call" />
      </div>
    </section>
  );
}

function Rows({
  items,
  solved,
  labelledBy,
}: {
  items: readonly (Challenge | IncidentCard)[];
  solved: ReadonlySet<string>;
  labelledBy?: string;
}) {
  return (
    <ol className="tutorials-rows" aria-labelledby={labelledBy}>
      {items.map((challenge, i) => {
        const done = solved.has(challenge.id);
        const action = done ? t("challenge.openAgain") : t("challenge.open");
        const state = done ? t("challenge.solved") : t("challenge.level", { level: challenge.level });
        return (
          <li key={challenge.id} className="tutorials-row" data-testid={`challenge-card-${challenge.id}`}>
            <span className="tutorials-number">{i + 1}</span>
            <Mark solved={done} />
            <div className="tutorials-row-title">
              <h3>{challenge.title()}</h3>
              <p>{challenge.problem()}</p>
            </div>
            <span className="tutorials-row-meta">{state}</span>
            <button
              className="btn btn-ghost"
              data-testid={`challenge-open-${challenge.id}`}
              aria-label={t("challenge.openNamed", { action, title: challenge.title(), state })}
              onClick={() => {
                lastOpened.id = challenge.id;
                tutorialRoute.open(`${CHALLENGE}${challenge.id}`);
              }}
            >
              {action}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const Mark = ({ solved }: { solved: boolean }) => (
  <span aria-hidden="true" className={`tutorials-status${solved ? " is-done" : ""}`}>
    {solved && <Icon name="check" size={12} />}
  </span>
);
