import { useEffect, useId, useRef, useState } from "react";
import "../styles/run-story.css";
import { useInteraction } from "../canvas/interaction";
import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import type { LiveController, LiveState } from "./controller";
import { findStory } from "./followCallsClient";
import { formatClock } from "./format";
import type { StoryMoment } from "./storyFacts";
import { jumpable, jumpTo } from "./storyJump";
import { storyRequest } from "./storyRequest";
import { storyWords } from "./storyWords";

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
    return findStory(storyRequest(controller), (moments) => setTold({ key, moments }));
  }, [key, controller]);
  if (!key || told?.key !== key) return null;
  return (
    <StoryList
      moments={told.moments}
      diagram={controller.currentDiagram}
      jumpable={jumpable(controller.verificationContext(), state.run!)}
      onJump={(moment) => {
        onJump();
        jumpTo(controller, moment);
        // The list goes with the end of the run, and the keyboard goes on where the time is.
        const target = document.querySelector<HTMLElement>('input[name="live-timeline"]');
        if (target) interaction?.dispatch({ type: "dialog.tab", target });
      }}
    />
  );
}

/** `moments`: undefined when the run couldn't be played again. A line that isn't `jumpable` is words only. */
export function StoryList({
  moments,
  diagram,
  jumpable,
  onJump,
}: {
  moments?: readonly StoryMoment[];
  diagram: DiagramFile;
  jumpable(moment: StoryMoment): boolean;
  onJump(moment: StoryMoment): void;
}) {
  const heading = useId();
  const ref = useRef<HTMLElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const shown = !!moments?.length;
  // Longer than its place: the keyboard has to reach it to scroll it, also when no line is a button.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      // While it has the focus it stays a stop: the focus would be lost with it.
      setScrolls(el.scrollHeight > el.clientHeight + 1 || el.matches(":focus")),
    );
    for (const part of [el, ...el.children]) observer.observe(part);
    return () => observer.disconnect();
  }, [shown]);
  if (!moments)
    return (
      <p className="lv-story lv-story-note" data-testid="live-run-story-failed">
        {t("runStory.failed")}
      </p>
    );
  if (!moments.length) return null;
  const more = moments.length - STORY_LINES;
  return (
    <section
      ref={ref}
      className="lv-story"
      aria-labelledby={heading}
      data-testid="live-run-story"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={scrolls ? 0 : undefined}
    >
      <h3 className="lv-story-title" id={heading}>
        {t("runStory.title")}
      </h3>
      {/* An explicit role keeps list semantics in Safari once list-style is none. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ol className="lv-story-lines" role="list">
        {moments.slice(0, STORY_LINES).map((moment, i) => {
          const time = formatClock(moment.atMs);
          const label = storyWords(moment, diagram);
          const line = {
            "data-testid": `live-run-story-${i}`,
            "data-at": moment.atMs,
            "data-kind": moment.kind,
            children: (
              <>
                <span className="lv-story-time">{time}</span> <span>{label}</span>
              </>
            ),
          };
          return (
            <li key={i}>
              {jumpable(moment) ? (
                <button
                  type="button"
                  aria-label={t("resilience.timelineJump", { time, label })}
                  onClick={() => onJump(moment)}
                  {...line}
                />
              ) : (
                <span {...line} />
              )}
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
