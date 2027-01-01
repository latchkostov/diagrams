import "../../styles/try-traffic.css";
import type { Ref } from "react";
import { t, useLocale } from "../../i18n";
import { isolate } from "../bidi";
import { formatMultiplier } from "../capacityModel";
import type { TryView } from "./tryRuns";
import { aboutWords, levelWords, noAnswer, shown, tryWords, type NameOf } from "./words";

interface Props {
  view: TryView;
  /** The diagram or its inputs changed since. */
  stale: boolean;
  /** The saved simulation that was played; null for the diagram's own rates. */
  title: string | null;
  name: NameOf;
  isQueue: (id: string) => boolean;
  /** What Check traffic limits found: the first setting over a limit, null for none up to 10×. */
  calculated?: number | null;
  /** Why the run can't be changed here: Play is off. */
  disabledHint?: string;
  /** Live wouldn't take the run: there's no Play, and it says why. */
  refused?: boolean;
  /** Opens the run whose numbers are shown; omitted where nothing unsaved can be played. */
  onPlay?: () => void;
  playRef?: Ref<HTMLButtonElement>;
}

/** What Try it in the simulation shows: what's playing, then what was measured. */
export function TryResult(props: Props) {
  const { view, stale, title, name, isQueue, calculated, disabledHint, refused, onPlay, playRef } = props;
  useLocale();
  const words = view.status === "done" ? tryWords(view, name, isQueue, calculated) : undefined;
  const off = stale ? t("tryTraffic.playStale") : disabledHint;
  const play = view.status === "done" ? shown(view) : undefined;
  const traffic = view.status === "done" && play ? isolate(formatMultiplier(view.plan.levels[play.level])) : undefined;
  return (
    <div className="cap-try" data-testid="try-traffic" data-status={view.status} data-stale={stale}>
      {/* Read out as it starts and when there's an answer, not at every step. */}
      <div role="status" aria-atomic="true" data-testid="try-traffic-result">
        {words ? (
          <>
            {stale && <p data-testid="try-traffic-stale">{t("tryTraffic.stale")}</p>}
            <strong>{words.headline}</strong>
            {words.lines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </>
        ) : (
          <p>{statusOf(view)}</p>
        )}
      </div>
      {view.status === "running" && (
        <p data-testid="try-traffic-now">
          {view.plan && view.next ? nowPlaying(view.plan.levels[view.next.level], view.next.run) : " "}
        </p>
      )}
      {view.status === "done" && (
        <>
          <p data-testid="try-traffic-notes">{words!.notes.join(" ")}</p>
          {onPlay && refused && <p data-testid="try-traffic-refused">{t("tryTraffic.playTooMuch")}</p>}
          {onPlay && !refused && traffic && (
            <button
              ref={playRef}
              type="button"
              className="cap-preset"
              data-testid="try-traffic-play"
              // Not `disabled`: the keyboard stays on it, and the reason can be read.
              aria-disabled={!!off}
              title={off ?? t("tryTraffic.playHint")}
              onClick={() => off || onPlay()}
            >
              {t("tryTraffic.play", { traffic })}
            </button>
          )}
          {/* Some are told without playing anything. */}
          {[...view.played.values()].flat().some((r) => r?.playedMs) && (
            <details>
              <summary data-testid="try-traffic-about">{t("tryTraffic.about")}</summary>
              <ul data-testid="try-traffic-levels" aria-label={t("tryTraffic.levels")}>
                {levelWords(view).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {aboutWords(view, title).map((line) => (
                <p key={line}>{line}</p>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}

function nowPlaying(level: number, run: number): string {
  const traffic = isolate(formatMultiplier(level));
  return run ? t("tryTraffic.nowAgain", { traffic }) : t("tryTraffic.now", { traffic });
}

function statusOf(view: TryView): string {
  switch (view.status) {
    case "idle":
      return view.stopped === "edit" ? t("tryTraffic.edited") : view.stopped ? t("tryTraffic.stopped") : "";
    case "running":
      return t("tryTraffic.running");
    case "none":
      return noAnswer(view.why);
    case "done":
      return "";
  }
}
