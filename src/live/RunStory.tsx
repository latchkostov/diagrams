import { useEffect, useId, useState } from "react";
import "../styles/run-story.css";
import { useInteraction } from "../canvas/interaction";
import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import type { LiveController, LiveState } from "./controller";
import { findStory } from "./followCallsClient";
import { formatClock } from "./format";
import type { StoryMoment } from "./storyFacts";
import { endMark } from "./storyMark";
import { storyWords } from "./storyWords";
import { markerSeekTime } from "./timelineMath";

/** The story is a handful of lines; what came later is counted. */
export const STORY_LINES = 6;

/** What happened in a finished run, each line a way back to its moment. Nothing for a run with nothing to tell. */
export function RunStory({
  controller,
  state,
  onJump,
}: {
  controller: LiveController;
  state: LiveState;
  onJump(): void;
}) {
  const interaction = useInteraction();
  const untilMs = state.run!.time;
  const key = state.needsRestart || controller.busy ? "" : `${controller.verificationRevision}:${untilMs}`;
  const [told, setTold] = useState<{ key: string; moments?: StoryMoment[] }>();
  useEffect(() => {
    if (!key) return;
    return findStory(
      { context: controller.verificationContext(), untilMs, mark: endMark(controller.realSnapshot()) },
      (moments) => setTold({ key, moments }),
    );
  }, [key, controller, untilMs]);
  if (!key || told?.key !== key) return null;
  return (
    <StoryList
      moments={told.moments}
      diagram={controller.currentDiagram}
      onSeek={(atMs) => {
        onJump();
        controller.seek(markerSeekTime(atMs));
        // The list goes with the end of the run, and the keyboard goes on where the time is.
        const target = document.querySelector<HTMLElement>('input[name="live-timeline"]');
        if (target) interaction?.dispatch({ type: "dialog.tab", target });
      }}
    />
  );
}

/** `moments`: undefined when the run couldn't be played again. */
export function StoryList({
  moments,
  diagram,
  onSeek,
}: {
  moments?: readonly StoryMoment[];
  diagram: DiagramFile;
  onSeek(atMs: number): void;
}) {
  const heading = useId();
  if (!moments)
    return (
      <p className="lv-story lv-story-note" data-testid="live-run-story-failed">
        {t("runStory.failed")}
      </p>
    );
  if (!moments.length) return null;
  const more = moments.length - STORY_LINES;
  return (
    <section className="lv-story" aria-labelledby={heading} data-testid="live-run-story">
      <h3 className="lv-story-title" id={heading}>
        {t("runStory.title")}
      </h3>
      {/* An explicit role keeps list semantics in Safari once list-style is none. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ol className="lv-story-lines" role="list">
        {moments.slice(0, STORY_LINES).map((moment, i) => {
          const time = formatClock(moment.atMs);
          const label = storyWords(moment, diagram);
          return (
            <li key={i}>
              <button
                type="button"
                data-testid={`live-run-story-${i}`}
                data-at={moment.atMs}
                data-kind={moment.kind}
                aria-label={t("resilience.timelineJump", { time, label })}
                onClick={() => onSeek(moment.atMs)}
              >
                <span className="lv-story-time">{time}</span>
                <span>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {more > 0 && (
        <p className="lv-story-note" data-testid="live-run-story-more">
          {t("runStory.more", { count: more })}
        </p>
      )}
    </section>
  );
}
