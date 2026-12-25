import { defineLazySurface } from "../lib/lazySurface";
import { t } from "../i18n";
import { CHALLENGE } from "../challenges/route";
import { tutorialRoute } from "./route";

/**
 * The tutorial view, downloaded when a tutorial opens (`?tutorial=<id>`): none of it is in the app's first view. Until
 * it arrives (or if the download fails: the shared toast offers Retry) a bar of the same shape stands in, with its
 * Exit, so there's always a way back.
 */
export const TutorialSurface = defineLazySurface<{ id: string; onExit(): void }>({
  id: "tutorial.app",
  load: () => import("./TutorialApp").then((m) => m.tutorialWhenReady()),
  placeholder: {
    render: ({ onExit }, status) => (
      <div className="app" data-testid="tutorial-app-loading" aria-busy={!status.failed}>
        <header className="topbar">
          <span role="status">{t("tutorials.loading")}</span>
          <div className="topbar-spacer" />
          <button className="btn" onClick={onExit} data-testid="tutorial-exit">
            {t("tutorials.exit")}
          </button>
        </header>
      </div>
    ),
  },
  focus: {},
  export: "skip",
  retryToast: true,
});

/** A challenge is at the same address (`?tutorial=challenge-<id>`), with an app of its own: neither downloads the other's. */
const ChallengeSurface = defineLazySurface<{ id: string }>({
  id: "challenge.app",
  load: () => import("../challenges/ChallengeApp").then((m) => m.challengeWhenReady()),
  placeholder: {
    render: (_props, status) => (
      <div className="app" data-testid="challenge-app-loading" aria-busy={!status.failed}>
        <header className="topbar">
          <span role="status">{t("common.loading")}</span>
          <div className="topbar-spacer" />
          <button className="btn" onClick={tutorialRoute.close} data-testid="tutorial-exit">
            {t("common.close")}
          </button>
        </header>
      </div>
    ),
  },
  focus: {},
  export: "skip",
  retryToast: true,
});

/** What `?tutorial=` opens. */
export const LessonSurface = (props: { id: string; onExit(): void }) =>
  props.id.startsWith(CHALLENGE) ? <ChallengeSurface id={props.id} /> : <TutorialSurface {...props} />;

/** The Tutorials view (the top bar's Diagram | Stencils | Tutorials): its page loads when it's first opened. */
export const TutorialsListSurface = defineLazySurface<object>({
  id: "tutorial.list",
  load: () => import("./TutorialsView").then((m) => m.tutorialsWhenReady()),
  placeholder: {
    render: (_props, status) => (
      <div className="view-loading" data-testid="tutorials-view-loading" aria-busy={!status.failed} role="status">
        {t("tutorials.loading")}
      </div>
    ),
  },
  focus: {},
  export: "skip",
  retryToast: true,
});
