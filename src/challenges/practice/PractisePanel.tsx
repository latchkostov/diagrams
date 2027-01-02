import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { t } from "../../i18n";
import { formatNumber } from "../../i18n/number";
import { StoryList } from "../../live/RunStory";
import type { StoryMoment } from "../../live/storyFacts";
import type { DiagramFile } from "../../model/types";
import { FAULT_AT, OPENS_AT, suspectName } from "../incident";
import { LookAt, TroubleChoice } from "../LookAt";
import { measureLabel, measureWords } from "../readings";
import { changesIn, type Change, type Offer } from "./offer";
import { causeOf } from "./run";
import type { Practice } from "./session";
import { ownMoment, watchStory } from "./story";
import { practiceSuspects } from "./suspects";

const TROUBLES = ["slow", "cut"] as const;
/** What changed is a list to read: what there's more of is counted. */
const MOST = 8;
const never = () => false;
const noop = () => {};

/** What there is to do, the numbers of what is looked at, and then what it was. The look of an incident's panel. */
export function PractisePanel({
  diagram,
  offer,
  practice,
  readings,
  watching,
  onWatch,
  onAnother,
}: {
  diagram: DiagramFile;
  offer: Offer;
  practice: Practice;
  readings(id: string): ReactNode;
  watching: boolean;
  onWatch(): void;
  /** Absent when this diagram has only this one. */
  onAnother?(): void;
}) {
  const id = useId();
  const { looking, trouble, missing, end } = useSyncExternalStore(practice.subscribe, practice.getSnapshot);
  const name = looking ? (suspectName(diagram, looking) ?? looking) : "";
  const ending = useRef<HTMLHeadingElement>(null);
  const words = useRef<HTMLDivElement>(null);
  // The button that was pressed goes: the keyboard's place moves to what it brought.
  useEffect(() => {
    if (!end) return;
    words.current?.scrollTo({ top: 0 });
    ending.current?.focus();
  }, [end]);
  return (
    <section className="challenge-panel" aria-labelledby={`${id}-problem`} data-testid="practise-panel">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Overflowing text needs a keyboard scroll target. */}
      <div ref={words} className="challenge-words" role="region" aria-labelledby={`${id}-problem`} tabIndex={0}>
        {end && (
          <div className="challenge-solved" data-testid="practise-end">
            <h2 ref={ending} tabIndex={-1} data-testid="practise-end-title">
              {end === "found" && <Icon name="check" size={16} />}
              {end === "found"
                ? t("challenge.onCall.found")
                : end === "place"
                  ? t("challenge.own.almost")
                  : end === "wrong"
                    ? t("challenge.onCall.wrong", { name })
                    : t("challenge.onCall.shown")}
            </h2>
            <p data-testid="practise-cause">
              {t("challenge.onCall.cause", { name: suspectName(diagram, causeOf(offer.fault).at)! })}
            </p>
            <Story diagram={diagram} offer={offer} />
            <Changes diagram={diagram} offer={offer} />
            <div role="status" data-testid="practise-watching">
              {watching && <p className="challenge-quiet">{t("challenge.onCall.watching")}</p>}
            </div>
          </div>
        )}
        <p id={`${id}-problem`} hidden={!!end} data-testid="practise-problem">
          {t("challenge.own.problem")}
        </p>
        <LookAt {...practiceSuspects(diagram)} looking={looking} onLook={practice.look}>
          {looking && readings(looking)}
        </LookAt>
        {!end && <TroubleChoice troubles={TROUBLES} trouble={trouble} onSay={practice.say} />}
        {/* Always there: a screen reader only reads what's added to a region it already knows. */}
        <div className="challenge-result" role="status" data-testid="practise-result">
          {missing && (
            <p>
              {missing === "place"
                ? t("challenge.onCall.missingPlace")
                : t("challenge.onCall.missingTrouble", { name })}
            </p>
          )}
        </div>
        {!end && (
          <button className="link-btn" data-testid="practise-show" onClick={practice.show}>
            {t("challenge.onCall.show")}
          </button>
        )}
        <p className="challenge-quiet on-call-kept" data-testid="practise-kept">
          {t("challenge.own.kept")}
        </p>
      </div>
      {/* The next step is where the last one was. */}
      <div className="challenge-actions">
        {!end && (
          <button className="btn btn-primary" data-testid="practise-answer" onClick={practice.answer}>
            {t("challenge.onCall.answer")}
          </button>
        )}
        {end && onAnother && (
          <button className="btn btn-primary" data-testid="practise-another" onClick={onAnother}>
            {t("challenge.own.another")}
          </button>
        )}
        {end && (
          <button className="btn" data-testid="practise-watch" onClick={onWatch}>
            {t("challenge.onCall.watch")}
          </button>
        )}
      </div>
    </section>
  );
}

/** What was done, and what Live's story of the run says came of it. What was done is always there. */
function Story({ diagram, offer: { fault } }: { diagram: DiagramFile; offer: Offer }) {
  const [moments, setMoments] = useState<readonly StoryMoment[]>(() => [ownMoment(fault)]);
  useEffect(() => watchStory(diagram, fault, setMoments), [diagram, fault]);
  return <StoryList moments={moments} diagram={diagram} jumpable={never} onJump={noop} />;
}

function Changes({ diagram, offer }: { diagram: DiagramFile; offer: Offer }) {
  const changes = changesIn(diagram, offer);
  if (!changes.length) return null;
  const words = (key: Change["key"], value: number) =>
    measureWords({ kind: key === "rate" ? "rate" : key === "time" ? "duration" : "count", value });
  return (
    <>
      <h2 className="practise-changed">{t("challenge.own.changed")}</h2>
      <p className="challenge-quiet">
        {t("challenge.own.changedNote", { seconds: formatNumber((OPENS_AT - FAULT_AT) / 1_000) })}
      </p>
      <ul className="practise-changes" data-testid="practise-changes">
        {changes.slice(0, MOST).map((change) => (
          <li key={change.id} data-testid={`practise-change-${change.id}`}>
            <b>
              <bdi>{suspectName(diagram, change.id)}</bdi>
            </b>
            <span>{measureLabel(diagram, change, change.source)}</span>
            <span dir="ltr">
              {words(change.key, change.before)} → {words(change.key, change.after)}
            </span>
          </li>
        ))}
        {changes.length > MOST && <li>{t("challenge.own.more", { count: changes.length - MOST })}</li>}
      </ul>
    </>
  );
}
