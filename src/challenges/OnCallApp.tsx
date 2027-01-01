import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LazyCanvasView as CanvasView } from "../canvas/loadCanvasView";
import { Icon } from "../components/Icon";
import { t, useLocale } from "../i18n";
import { surfaceCatalogs } from "../i18n/surfaces";
import { copyText } from "../interop/ui/copyText";
import { notify, toast } from "../interop/ui/toast";
import { TUTORIAL_SLUG } from "../lib/diagramIO";
import { CommandPalette } from "../palette/CommandPalette";
import { loadScaling } from "../sim/scalingBridge";
import { startFresh } from "../tutorials/liveKeys";
import { tutorialRoute } from "../tutorials/route";
import { LASTS } from "./incident";
import { incidents } from "./incidents";
import { createInvestigation, isOpen } from "./investigation";
import { OnCallLive } from "./OnCallLive";
import { OnCallPanel } from "./OnCallPanel";
import { OnCallReadings } from "./OnCallReadings";
import { lastOpened, readTrail, recordSolved, saveTrail, solvedChallenges } from "./progress";
import { CHALLENGE } from "./route";
import { playIncident, type Played } from "./sealed";
import type { IncidentId } from "./types";
import "./onCall.css";

const noop = () => {};
const NO_DIAGRAMS: never[] = [];
/** Lets the page paint and answer between two simulated seconds. A tab in the background has a second's wait per timer. */
const breathe = async () => {
  if (!document.hidden) await new Promise<void>((resolve) => setTimeout(resolve));
};

/**
 * An incident: the challenges' shell around a system that runs, with something wrong in it. It can be looked at and
 * not changed, so there's no editor, no Live switch and nothing to save (docs/research/on-call-practice.md).
 */
export function OnCallApp({ id }: { id: IncidentId }) {
  const incident = incidents.find((i) => i.id === id)!;
  useLocale();
  const panelId = useId();
  const [folded, setFolded] = useState(false);
  const [{ diagram, investigation }] = useState(() => {
    startFresh();
    const diagram = incident.start();
    return {
      diagram,
      investigation: createInvestigation(incident, diagram, {
        trail: readTrail(incident),
        save: (trail) => saveTrail(incident, trail),
        onFound: () => recordSolved(incident),
      }),
    };
  });
  useEffect(() => {
    lastOpened.id = incident.id;
  }, [incident]);
  // This page replaced the one with the keyboard's place: start at its title, also after Next incident.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const open = isOpen(useSyncExternalStore(investigation.subscribe, investigation.getSnapshot));
  const [watched, setWatched] = useState(0);
  // Only what's been found or shown is played with the fault on it.
  const reveal = open && watched > 0;
  const [round, setRound] = useState(0);
  const [played, setPlayed] = useState<Played>();
  useEffect(() => {
    let current = true;
    let running: Played | undefined;
    let unfollow = noop;
    void playIncident(incident, diagram, { reveal, pause: breathe }).then((next) => {
      if (!current) return next.controller.dispose();
      running = next;
      const ended = next.controller.subscribe(() => {
        if (next.controller.snapshot().time >= LASTS) setRound((n) => n + 1);
      });
      const stop = next.crossings.follow(next.controller);
      unfollow = () => {
        ended();
        stop();
      };
      setPlayed(next);
    });
    return () => {
      current = false;
      unfollow();
      running?.controller.dispose();
    };
  }, [incident, diagram, reveal, watched, round]);

  const [tools, setTools] = useState<HTMLElement | null>(null);
  const viewer = useMemo(
    () => ({
      wheel: true,
      controls: played && (
        <OnCallLive key={played.key} controller={played.controller} investigation={investigation} tools={tools} />
      ),
    }),
    [played, investigation, tools],
  );
  const reading = useCallback(
    (id: string) => played && <OnCallReadings played={played} diagram={diagram} id={id} />,
    [played, diagram],
  );

  /** The next one to find, or whether that was the last. Being shown the end of one isn't finding it. */
  const ahead = () => {
    const found = solvedChallenges();
    const at = incidents.indexOf(incident);
    return {
      following: [...incidents.slice(at + 1), ...incidents.slice(0, at)].find((i) => !found.has(i.id)),
      allFound: incidents.every((i) => found.has(i.id)),
    };
  };
  const { following, allFound = false } = open ? ahead() : {};
  const copyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?tutorial=${CHALLENGE}${incident.id}`;
    if (await copyText(url)) toast.success(t("challenge.linkCopied"));
    else toast.error(t("challenge.linkFailed"));
  };
  return (
    <div className="app tutorial-app" data-testid="tutorial-app" data-challenge={incident.id}>
      <header className="topbar tutorial-bar" data-testid="tutorial-bar">
        <span className="tutorial-chip">{t("challenge.onCall.chip")}</span>
        <h1 ref={heading} tabIndex={-1} className="tutorial-name" data-testid="challenge-title">
          {incident.title()}
        </h1>
        <span className="tutorial-count">{t("challenge.level", { level: incident.level })}</span>
        <div className="topbar-spacer" />
        <button
          className="btn"
          aria-label={t("challenge.startOver")}
          title={t("challenge.startOver")}
          data-testid="challenge-start-over"
          onClick={() => {
            const undo = investigation.startOver();
            setWatched(0);
            notify(t("challenge.startOverDone"), {
              action: { label: t("shortcuts.undo"), run: undo, testId: "challenge-start-over-undo" },
            });
          }}
        >
          <Icon name="reset" size={14} /> <span className="tutorial-action-label">{t("challenge.startOver")}</span>
        </button>
        <button
          className="btn"
          aria-label={t("challenge.exit")}
          title={t("challenge.exit")}
          data-testid="tutorial-exit"
          onClick={tutorialRoute.close}
        >
          <Icon name="close" size={14} /> <span className="tutorial-action-label">{t("challenge.exit")}</span>
        </button>
      </header>
      <div
        className="tutorial-tools"
        data-testid="tutorial-tools"
        role="group"
        aria-label={t("challenge.onCall.canvas")}
      >
        <button
          className="btn challenge-toggle"
          aria-expanded={!folded}
          aria-controls={panelId}
          aria-label={folded ? t("challenge.onCall.unfold") : t("challenge.onCall.fold")}
          data-testid="challenge-toggle"
          onClick={() => setFolded(!folded)}
        >
          <Icon name="checklist" size={15} />
          <b>{t("challenge.onCall.panel")}</b>
        </button>
        <div className="on-call-tools" ref={setTools} />
      </div>
      <div className="app-body">
        <OnCallPanel
          id={panelId}
          incident={incident}
          diagram={diagram}
          investigation={investigation}
          hidden={folded}
          readings={reading}
          watching={reveal}
          onWatch={() => setWatched(watched + 1)}
          onCopyLink={() => void copyLink()}
          allFound={allFound}
          onNext={following && (() => tutorialRoute.open(`${CHALLENGE}${following.id}`, true))}
        />
        <div className="app-main tutorial-practice" aria-busy={!played}>
          <Suspense fallback={<div className="view-loading" data-testid="view-loading" />}>
            <CanvasView
              bezel
              slug={TUTORIAL_SLUG}
              initial={diagram}
              readOnly
              presenting={false}
              onExitPresent={noop}
              viewer={viewer}
            />
          </Suspense>
        </div>
      </div>
      <CommandPalette
        view="canvas"
        diagrams={NO_DIAGRAMS}
        currentSlug={TUTORIAL_SLUG}
        onOpenDiagram={noop}
        onOpenTutorial={(id) => tutorialRoute.open(id, true)}
        onTutorials={() => tutorialRoute.openView("tutorials")}
      />
    </div>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- the run's own code comes with the component
export async function onCallWhenReady() {
  await Promise.all([loadScaling(), surfaceCatalogs(["simulation", "liveView"])]);
  return OnCallApp;
}
