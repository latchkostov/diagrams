import { useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import { formatList } from "../i18n/format";
import type { Attempt } from "./attempt";
import type { GoalResult } from "./judge";
import { replicasOf, type RuleProblem } from "./rules";
import type { Challenge } from "./types";

function ruleWords(problem: RuleProblem): string {
  switch (problem.kind) {
    case "missing":
      return t("challenge.missing", { part: problem.part });
    case "around":
      return problem.by
        ? t("challenge.otherKind", { other: problem.by, part: problem.part })
        : t("challenge.around", { part: problem.part });
    case "unreached":
      return t("challenge.unreached", { part: problem.part });
    case "unasked":
      return problem.why?.() ?? t("challenge.unasked", { from: problem.from, to: problem.to });
  }
}

/** The problem, its goals and the test: beside the canvas, never over it. On a phone, a sheet under it. */
export function ChallengePanel({
  id,
  challenge,
  attempt,
  hidden,
  onWatch,
  onShare,
  onCopyLink,
  onNext,
}: {
  id: string;
  challenge: Challenge;
  attempt: Attempt;
  hidden: boolean;
  /** Live is about to play a run. */
  onWatch(): void;
  onShare(): void;
  onCopyLink(): void;
  /** Absent once every challenge is solved. */
  onNext?(): void;
}) {
  const state = useSyncExternalStore(attempt.subscribe, attempt.getSnapshot);
  const [hints, setHints] = useState(0);
  const { verdict, testing, stale } = state;
  const played = verdict?.kind === "played" ? verdict : undefined;
  const solved = !!played?.solved;
  const result = (goal: string) => played?.goals.find((g) => g.id === goal);
  const watch = (seed?: number) => {
    onWatch();
    attempt.watch(seed);
  };
  const over = challenge.replicas !== undefined && state.replicas > challenge.replicas;
  // Seeing the problem comes first; once you've seen it or changed something, testing does.
  const watchFirst = !state.watched && !state.edited && !verdict;
  return (
    <section
      id={id}
      className="challenge-panel"
      aria-label={t("challenge.chip")}
      hidden={hidden}
      data-testid="challenge-panel"
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Native scroll keys must stay in the panel, away from canvas shortcuts. */}
      <div
        className="challenge-words"
        role="region"
        aria-label={challenge.title()}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Overflowing text needs a keyboard scroll target.
        tabIndex={0}
        data-testid="challenge-words"
        onKeyDown={(event) => {
          if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key))
            event.stopPropagation();
        }}
      >
        {solved && (
          <div className="challenge-solved" data-testid="challenge-solved">
            <h2>
              <Icon name="check" size={16} />
              {t("challenge.solvedTitle")}
            </h2>
            <p data-testid="challenge-lesson">{challenge.lesson()}</p>
            <p className="challenge-quiet" data-testid="challenge-cost">
              {t("challenge.solvedCost", { count: played.replicas, before: replicasOf(challenge.start()) })}
            </p>
            <div className="challenge-row">
              {onNext ? (
                <button className="btn btn-primary" data-testid="challenge-next" onClick={onNext}>
                  {t("challenge.next")}
                </button>
              ) : (
                <p data-testid="challenge-all-solved">{t("challenge.allSolved")}</p>
              )}
              <button className="btn" data-testid="challenge-share" onClick={onShare}>
                {t("challenge.shareSolution")}
              </button>
            </div>
          </div>
        )}
        <p data-testid="challenge-problem">{challenge.problem()}</p>
        <h2>{t("challenge.goals")}</h2>
        <ul className="challenge-goals">
          {challenge.goals.map((goal) => (
            <GoalRow key={goal.id} id={goal.id} label={goal.label()} result={result(goal.id)} onWatch={watch} />
          ))}
          {challenge.replicas !== undefined && (
            <GoalRow
              id="replicas"
              label={t("challenge.replicasGoal", { max: challenge.replicas, count: state.replicas })}
              // Counted as you go: this goal doesn't need a test to say it's broken.
              result={over ? { id: "replicas", held: false } : result("replicas")}
              onWatch={watch}
            />
          )}
        </ul>
        <div className="challenge-result" role="status" data-testid="challenge-result">
          {testing ? (
            t("challenge.testing")
          ) : (
            <>
              {verdict?.kind === "rule" && <p>{ruleWords(verdict.problem)}</p>}
              {verdict?.kind === "unfinished" && <p>{t("challenge.unfinished")}</p>}
              {played && !solved && (
                <p>
                  {t("challenge.some", { held: played.goals.filter((g) => g.held).length, total: played.goals.length })}
                </p>
              )}
              {/* The words stay at the top of the panel; this is what a screen reader hears. */}
              {solved && !stale && <p className="sr-only">{t("challenge.solvedTitle")}</p>}
              {stale && (
                <p className="challenge-quiet" data-testid="challenge-stale">
                  {t("challenge.stale")}
                </p>
              )}
            </>
          )}
        </div>
        <div className="challenge-notes" role="status">
          {state.locked.length > 0 && (
            <div className="challenge-note" data-testid="challenge-locked">
              <p>{t("challenge.locked", { names: formatList(state.locked) })}</p>
              <button className="btn" data-testid="challenge-put-back" onClick={attempt.putBack}>
                {t("challenge.putBack")}
              </button>
            </div>
          )}
          {state.putBack.length > 0 && (
            <p className="challenge-note" data-testid="challenge-put-back-done">
              {t("challenge.putBackDone", { names: formatList(state.putBack) })}
            </p>
          )}
          {state.matched.length > 0 && (
            <p className="challenge-note" data-testid="challenge-matched">
              {t("challenge.matched", { names: formatList(state.matched) })}
            </p>
          )}
        </div>
        {hints > 0 && (
          <>
            <h2>{t("challenge.hints")}</h2>
            <ol className="challenge-hints" aria-live="polite">
              {challenge.hints.slice(0, hints).map((hint, i) => (
                <li key={i} data-testid={`challenge-hint-${i + 1}`}>
                  {hint()}
                </li>
              ))}
            </ol>
          </>
        )}
        {/* It stays, disabled, after the last hint: focus isn't lost to the page. */}
        <button
          className="link-btn"
          data-testid="challenge-hint"
          aria-disabled={hints === challenge.hints.length}
          onClick={() => setHints(Math.min(hints + 1, challenge.hints.length))}
        >
          {hints === 0 ? t("challenge.hint") : t("challenge.nextHint")}
        </button>
        <details className="challenge-rules">
          <summary data-testid="challenge-rules">{t("challenge.rules")}</summary>
          <p>{t("challenge.rulesText")}</p>
        </details>
        <button className="link-btn" data-testid="challenge-copy-link" onClick={onCopyLink}>
          {t("challenge.copyLink")}
        </button>
        <p className="challenge-quiet">{t("challenge.sandbox")}</p>
      </div>
      <div className="challenge-actions">
        <button
          className={`btn${watchFirst ? " btn-primary" : ""}`}
          data-testid="challenge-watch"
          disabled={!state.ready}
          onClick={() => watch()}
        >
          {state.edited ? t("challenge.watch") : t("challenge.watchFail")}
        </button>
        <button
          className={`btn${watchFirst || (solved && !stale) ? "" : " btn-primary"}`}
          data-testid="challenge-test"
          disabled={!state.ready}
          aria-busy={testing}
          onClick={testing ? attempt.stop : attempt.test}
        >
          {testing ? t("challenge.stop") : t("challenge.test")}
        </button>
      </div>
    </section>
  );
}

function GoalRow({
  id,
  label,
  result,
  onWatch,
}: {
  id: string;
  label: string;
  result?: GoalResult;
  onWatch(seed?: number): void;
}) {
  const held = result?.held;
  return (
    <li
      className={held === undefined ? undefined : held ? "is-held" : "is-failed"}
      data-testid={`challenge-goal-${id}`}
      data-held={held ?? "untested"}
    >
      <span className="challenge-mark" aria-hidden="true">
        {held !== undefined && <Icon name={held ? "check" : "close"} size={11} />}
      </span>
      <div>
        <span id={`challenge-label-${id}`}>{label}</span>
        <span className="sr-only">
          {" "}
          {held === undefined ? t("challenge.notTested") : held ? t("challenge.held") : t("challenge.failed")}
        </span>
        {result?.why && <p data-testid={`challenge-why-${id}`}>{result.why()}</p>}
        {result?.seed !== undefined && (
          <button
            className="link-btn"
            data-testid={`challenge-watch-${id}`}
            // The same words on every goal: a screen reader hears which one.
            aria-describedby={`challenge-label-${id}`}
            onClick={() => onWatch(result.seed)}
          >
            {t("challenge.watchGoal")}
          </button>
        )}
      </div>
    </li>
  );
}
